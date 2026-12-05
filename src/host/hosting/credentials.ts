import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { CredentialSource, CredentialSourceInfo } from '../../shared/hosting';
import { findExecutable, killTree } from '../git/process';

/**
 * Where a GitHub credential can come from, each used only when the person
 * chose it: the `gh` CLI's sign-in (`gh auth token`), the sign-in Git itself
 * already holds (`git credential fill`, the documented way for a tool to ask
 * Git — no credential store is ever read directly), or a pasted token. What
 * comes back is kept in memory only and never logged.
 */

export interface CredentialSources {
  sources(): Promise<CredentialSourceInfo[]>;
  /** Asks the source for a token; `null` when it has none (signed out, nothing saved). */
  read(source: Exclude<CredentialSource, 'token'>): Promise<string | null>;
}

export interface CredentialSourceOptions {
  /** The git executable, when found. */
  readonly gitPath: () => Promise<string | null>;
  /** Overrides how `gh` is found (tests run a stand-in). */
  readonly gh?: { readonly file: string; readonly args: readonly string[] } | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly host?: string;
}

function ghFolders(env: NodeJS.ProcessEnv): string[] {
  const folders: string[] = [];
  for (const base of [env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)']]) {
    if (base) folders.push(join(base, 'GitHub CLI'));
  }
  if (env.LOCALAPPDATA) folders.push(join(env.LOCALAPPDATA, 'Programs', 'GitHub CLI'));
  return folders;
}

export function createCredentialSources(options: CredentialSourceOptions): CredentialSources {
  const env = options.env ?? process.env;
  const host = options.host ?? 'github.com';
  const locateGh = (): { file: string; args: readonly string[] } | null => {
    if (options.gh !== undefined) return options.gh;
    const names = process.platform === 'win32' ? ['gh.exe'] : ['gh'];
    const found = findExecutable(names, ghFolders(env), env).path;
    return found === null ? null : { file: found, args: [] };
  };

  return {
    async sources() {
      const gh = locateGh();
      const git = await options.gitPath();
      return [
        {
          source: 'gh',
          available: gh !== null,
          reason: gh === null ? 'The GitHub CLI (gh) is not installed' : null,
        },
        {
          source: 'git',
          available: git !== null,
          reason: git === null ? 'Git is not installed' : null,
        },
        { source: 'token', available: true, reason: null },
      ];
    },
    async read(source) {
      if (source === 'gh') {
        const gh = locateGh();
        if (gh === null) return null;
        const output = await runQuiet(
          gh.file,
          [...gh.args, 'auth', 'token', '--hostname', host],
          null,
          {
            ...env,
            GH_PROMPT_DISABLED: '1',
            GH_NO_UPDATE_NOTIFIER: '1',
            NO_COLOR: '1',
          },
        );
        const token = output?.trim() ?? '';
        return token === '' ? null : token;
      }
      const git = await options.gitPath();
      if (git === null) return null;
      const output = await runQuiet(
        git,
        ['credential', 'fill'],
        `protocol=https\nhost=${host}\n\n`,
        {
          ...env,
          GIT_TERMINAL_PROMPT: '0',
          GCM_INTERACTIVE: 'never',
          GIT_ASKPASS: '',
          SSH_ASKPASS: '',
        },
      );
      if (output === null) return null;
      for (const line of output.split(/\r?\n/)) {
        if (line.startsWith('password=')) {
          const token = line.slice('password='.length).trim();
          return token === '' ? null : token;
        }
      }
      return null;
    },
  };
}

/** Runs a process hidden and returns its stdout, or `null` when it fails or takes too long. */
function runQuiet(
  file: string,
  args: readonly string[],
  input: string | null,
  env: NodeJS.ProcessEnv,
  timeoutMs = 20_000,
): Promise<string | null> {
  return new Promise((resolve) => {
    let stdout = '';
    let done = false;
    const child = spawn(file, args, {
      env,
      windowsHide: true,
      stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'ignore'],
    });
    const finish = (value: string | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      killTree(child);
      finish(null);
    }, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 64 * 1024) stdout += chunk.toString('utf8');
    });
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code === 0 ? stdout : null));
    if (input !== null && child.stdin) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
    }
  });
}
