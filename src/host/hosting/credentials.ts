import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { CredentialSource, CredentialSourceInfo } from '../../shared/hosting';
import { findExecutable, killTree } from '../git/process';

/**
 * Where a GitHub credential can come from, each used only when the person
 * chose it: the `gh` CLI's sign-in (`gh auth token`), the sign-in Git itself
 * already holds (`git credential fill`, the documented way for a tool to ask
 * Git — no credential store is ever read directly), or a pasted token. Where
 * Git's credential manager is set up it also signs in in the browser. What
 * comes back is kept in memory only and never logged.
 */

export interface CredentialSources {
  sources(): Promise<CredentialSourceInfo[]>;
  /** Asks the source for a token; `null` when it has none (signed out, nothing saved). */
  read(source: Exclude<CredentialSource, 'token'>): Promise<string | null>;
  /**
   * Has the person sign in in the browser, through the credential manager Git is
   * set up with. `null` when it cannot, or when they did not finish. Nothing is
   * kept until `keep` is called, once the service accepted it.
   * `refused`: the token Git holds that the service has just refused, if that is
   * why: it would come back instead of the sign-in page, so Git forgets it first.
   */
  signIn(signal: AbortSignal, refused: string | null): Promise<SignedIn | null>;
}

export interface SignedIn {
  readonly token: string;
  /** Hands it to Git's own store, as `git push` does after a sign-in that worked. */
  keep(): Promise<void>;
}

export interface CredentialSourceOptions {
  /** The git executable, when found. */
  readonly gitPath: () => Promise<string | null>;
  /** Overrides how `gh` is found (tests run a stand-in). */
  readonly gh?: { readonly file: string; readonly args: readonly string[] } | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly host?: string;
}

/** How long a person has to finish in the browser. */
const SIGN_IN_MS = 5 * 60_000;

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

  /**
   * The program Git asks for credentials of the host, by its name in Git's own
   * settings (never what it holds). Without one Git keeps no sign-in at all.
   */
  const helperOf = async (git: string): Promise<string | null> => {
    const said = await runQuiet(
      git,
      ['config', '--get-urlmatch', 'credential.helper', `https://${host}`],
      null,
      env,
    );
    const helper = said?.trim() ?? '';
    return helper === '' ? null : helper;
  };
  const isManager = (helper: string | null): boolean =>
    helper !== null && /(^|[\\/\s-])manager(-core)?(\.exe)?["']?(\s|$)/i.test(helper);

  /** `git credential <verb>` for the host; the answer's fields, or null. */
  const credential = async (
    git: string,
    verb: 'fill' | 'approve' | 'reject',
    fields: Readonly<Record<string, string>>,
    extra: NodeJS.ProcessEnv,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<Record<string, string> | null> => {
    const lines = Object.entries({ protocol: 'https', host, ...fields });
    const output = await runQuiet(
      git,
      ['credential', verb],
      `${lines.map(([key, value]) => `${key}=${value}`).join('\n')}\n\n`,
      { ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', ...extra },
      timeoutMs,
      signal,
    );
    if (output === null) return null;
    const answer: Record<string, string> = {};
    for (const line of output.split(/\r?\n/)) {
      const at = line.indexOf('=');
      if (at > 0) answer[line.slice(0, at)] = line.slice(at + 1).trim();
    }
    return answer;
  };

  return {
    async sources() {
      const gh = locateGh();
      const git = await options.gitPath();
      const helper = git === null ? null : await helperOf(git);
      return [
        {
          source: 'gh',
          available: gh !== null,
          browser: false,
          reason: gh === null ? 'The GitHub CLI (gh) is not installed' : null,
        },
        {
          source: 'git',
          available: helper !== null,
          browser: isManager(helper),
          reason:
            git === null
              ? 'Git is not installed'
              : helper === null
                ? 'Git keeps no sign-ins on this computer'
                : null,
        },
        { source: 'token', available: true, browser: false, reason: null },
      ];
    },
    async signIn(signal, refused) {
      const git = await options.gitPath();
      if (git === null || !isManager(await helperOf(git))) return null;
      if (refused !== null) {
        // Telling the helper that a credential was refused is what Git itself does after a push
        // that failed for it: the helper forgets that one sign-in of this host. Only the very
        // token GitHub has just answered 401 to; anything else Git holds is left alone.
        const held = await credential(git, 'fill', {}, { GCM_INTERACTIVE: 'never' });
        if (held?.password === refused) {
          await credential(
            git,
            'reject',
            { username: held.username ?? '', password: refused },
            { GCM_INTERACTIVE: 'never' },
          );
        }
      }
      if (signal.aborted) return null;
      const answer = await credential(
        git,
        'fill',
        {},
        // Straight to the browser: the manager's own window with the other ways is not needed.
        { GCM_INTERACTIVE: 'auto', GCM_GITHUB_AUTHMODES: 'browser' },
        SIGN_IN_MS,
        signal,
      );
      const token = answer?.password ?? '';
      if (token === '') return null;
      const username = answer?.username ?? '';
      return {
        token,
        keep: async () => {
          await credential(
            git,
            'approve',
            { username, password: token },
            { GCM_INTERACTIVE: 'never' },
          );
        },
      };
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
      const answer = await credential(git, 'fill', {}, { GCM_INTERACTIVE: 'never' });
      const token = answer?.password ?? '';
      return token === '' ? null : token;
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
  signal?: AbortSignal,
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
      signal?.removeEventListener('abort', stop);
      resolve(value);
    };
    const stop = (): void => {
      killTree(child);
      finish(null);
    };
    const timer = setTimeout(stop, timeoutMs);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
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
