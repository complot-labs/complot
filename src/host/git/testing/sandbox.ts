import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Logger } from '../../../node/log';
import type { GitDomain } from '../../../shared/git';
import { type Database, openDatabase } from '../../kernel/database';
import { runMigrations } from '../../kernel/migrations';
import { GitService, type GitServiceOptions } from '../service';
import { worktreeMigrations } from '../worktrees';

/**
 * Throwaway git repositories for tests. Every repository lives in a fresh
 * temp folder and git runs with a config file of its own (the person's global
 * and system git config are never read or written).
 */

export const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

type Events = GitDomain['events'];
export type Emitted = {
  [E in keyof Events & string]: { event: E; payload: Events[E] };
}[keyof Events & string];

export interface Sandbox {
  readonly dir: string;
  readonly env: NodeJS.ProcessEnv;
  /** Runs git in `cwd` and returns stdout (trimmed of the final newline). */
  git(cwd: string, ...args: string[]): string;
  /** Creates a repository with one commit on `main`. */
  repo(name?: string, options?: { commit?: boolean }): string;
  /** Creates a bare repository at `<dir>/remotes/<owner>/<name>.git`. */
  bare(owner?: string, name?: string): string;
  write(root: string, path: string, text: string | Buffer): void;
  cleanup(): void;
}

export function sandbox(options: { identity?: boolean } = {}): Sandbox {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'complot-git-')));
  const configFile = join(dir, 'gitconfig');
  const identity = options.identity ?? true;
  writeFileSync(
    configFile,
    [
      identity
        ? '[user]\n\tname = Test Person\n\temail = person@example.invalid'
        : '[user]\n\tuseConfigOnly = true',
      '[init]\n\tdefaultBranch = main',
      '[core]\n\tautocrlf = false\n\tfsmonitor = false',
      '[commit]\n\tgpgsign = false',
      '[tag]\n\tgpgsign = false',
      '[protocol "file"]\n\tallow = always',
      '[gc]\n\tauto = 0',
      '',
    ].join('\n'),
  );
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(GIT_|EMAIL$)/i.test(key)) continue;
    env[key] = value;
  }
  env.GIT_CONFIG_GLOBAL = configFile;
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GCM_INTERACTIVE = 'never';

  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\n$/, '');

  const write = (root: string, path: string, text: string | Buffer): void => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };

  return {
    dir,
    env,
    git,
    write,
    repo(name = 'repo', repoOptions = {}) {
      const root = join(dir, name);
      mkdirSync(root, { recursive: true });
      git(root, 'init', '--quiet', '--initial-branch=main');
      if (repoOptions.commit ?? true) {
        write(root, 'README.md', '# Test\n\nfirst line\n');
        write(root, 'src/app.ts', 'export const answer = 42;\n');
        git(root, 'add', '--all');
        git(root, 'commit', '--quiet', '-m', 'Initial commit');
      }
      return root;
    },
    bare(owner = 'acme', name = 'widgets') {
      const path = join(dir, 'remotes', owner, `${name}.git`);
      mkdirSync(path, { recursive: true });
      git(path, 'init', '--quiet', '--bare', '--initial-branch=main');
      return path;
    },
    cleanup() {
      try {
        // Windows lets go of a stopped host's files a moment later, and on a busy machine later still.
        rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
      } catch (error) {
        // Still held: a folder left in Temp says nothing of what was tested.
        console.warn('a sandbox stayed in Temp', dir, (error as NodeJS.ErrnoException).code);
      }
    },
  };
}

export interface TestService {
  readonly service: GitService;
  readonly db: Database;
  readonly events: Emitted[];
  readonly busy: string[];
  close(): void;
}

export function gitService(box: Sandbox, overrides: Partial<GitServiceOptions> = {}): TestService {
  const db = openDatabase(join(box.dir, `app-${Math.random().toString(36).slice(2)}.db`));
  runMigrations(db, [{ domain: 'git', migrations: worktreeMigrations }], silent);
  const events: Emitted[] = [];
  const busy: string[] = [];
  const service = new GitService({
    dataDir: join(box.dir, 'data'),
    db,
    log: silent,
    emit: (event, payload) => events.push({ event, payload } as Emitted),
    busy: (label) => {
      busy.push(label);
      return () => {
        const index = busy.indexOf(label);
        if (index >= 0) busy.splice(index, 1);
      };
    },
    settings: {
      branchPrefix: () => '',
      fetchMinutes: () => 0,
      worktreeCleanup: () => 'whenSafe',
    },
    writer: () => null,
    hosting: () => null,
    projects: () => null,
    os: null,
    env: box.env,
    ...overrides,
  });
  return {
    service,
    db,
    events,
    busy,
    close() {
      service.shutdown();
      db.close();
    },
  };
}
