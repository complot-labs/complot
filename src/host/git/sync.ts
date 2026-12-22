import { existsSync } from 'node:fs';
import { RpcError } from '../../shared/rpc/errors';
import { parseRemoteUrl } from '../hosting/remotes';
import { hookFailed } from './commit';
import { TailBuffer } from './process';
import { configValue } from './repo';
import type { GitRunner } from './runner';

/**
 * Push, pull and fetch. Never interactive: when the remote wants credentials
 * Git does not already hold, the result is `git.auth_failed`, which the
 * interface turns into "Connect GitHub". A push to GitHub that fails for auth
 * is retried once with the GitHub connection's token, handed to git through
 * environment config (never on the command line, never logged).
 */

export interface HostingCredential {
  /** A token for `https://github.com`, or `null` when not connected. */
  token(): Promise<string | null>;
}

export function tokenHeaderEnv(
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const count = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10) || 0;
  const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  return {
    GIT_CONFIG_COUNT: String(count + 1),
    [`GIT_CONFIG_KEY_${count}`]: 'http.https://github.com/.extraheader',
    [`GIT_CONFIG_VALUE_${count}`]: `AUTHORIZATION: basic ${basic}`,
  };
}

export interface PushOptions {
  readonly remote: string;
  readonly remoteUrl: string;
  readonly branch: string;
  readonly upstream: string | null;
  readonly signal?: AbortSignal;
  readonly onOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  readonly credential?: HostingCredential;
}

export interface PushRun {
  readonly upstreamSet: boolean;
  readonly usedHostingCredential: boolean;
  readonly output: string;
}

export async function push(git: GitRunner, root: string, options: PushOptions): Promise<PushRun> {
  const sameName = options.upstream === `${options.remote}/${options.branch}`;
  const args = [
    'push',
    ...(sameName ? [] : ['--set-upstream']),
    '--',
    options.remote,
    `HEAD:refs/heads/${options.branch}`,
  ];
  const tail = new TailBuffer(16_000);
  const run = async (env?: Record<string, string>): Promise<void> => {
    try {
      await git.run({
        cwd: root,
        args,
        env,
        signal: options.signal,
        timeoutMs: 5 * 60_000,
        onOutput: (stream, text) => {
          tail.push(text);
          options.onOutput?.(stream, text);
        },
      });
    } catch (error) {
      if (await refusedByHook(git, root, error)) throw await hookFailed(root, 'push', tail.text);
      throw error;
    }
  };
  try {
    await run();
    return { upstreamSet: !sameName, usedHostingCredential: false, output: tail.text };
  } catch (error) {
    const github = isHttpsGitHub(options.remoteUrl);
    if (
      !(error instanceof RpcError) ||
      error.code !== 'git.auth_failed' ||
      !github ||
      !options.credential
    ) {
      throw error;
    }
    const token = await options.credential.token();
    if (token === null) throw error;
    await run(tokenHeaderEnv(token));
    return { upstreamSet: !sameName, usedHostingCredential: true, output: tail.text };
  }
}

/**
 * Whether the repository's own `pre-push` hook stopped a push. Git says nothing of it but that
 * refs were not pushed; when the remote refused them it names each one with a `!`.
 */
async function refusedByHook(git: GitRunner, root: string, error: unknown): Promise<boolean> {
  if (!(error instanceof RpcError) || error.code !== 'git.failed') return false;
  const said = String((error.data as { stderr?: string } | undefined)?.stderr ?? '');
  if (!/failed to push some refs/.test(said) || /^\s*! \[/m.test(said)) return false;
  const hook = await git
    .text(root, ['rev-parse', '--path-format=absolute', '--git-path', 'hooks/pre-push'])
    .catch(() => '');
  return hook.trim() !== '' && existsSync(hook.trim());
}

function isHttpsGitHub(url: string): boolean {
  return /^https:\/\//i.test(url.trim()) && parseRemoteUrl(url, {}) !== null;
}

export async function fetchRemote(
  git: GitRunner,
  root: string,
  remote: string,
  options: {
    signal?: AbortSignal;
    interactive?: false;
    refspec?: string;
    /**
     * Fetched by the app on its own, not on a press: what the remote no longer has stays known
     * here (nothing is deleted behind the person), submodules are left alone, and ssh gives up
     * where it would ask.
     */
    background?: { readonly env: Readonly<Record<string, string>> };
  } = {},
): Promise<void> {
  await git.run({
    cwd: root,
    args: [
      'fetch',
      ...(options.background ? ['--no-prune', '--no-recurse-submodules'] : ['--prune']),
      '--quiet',
      '--',
      remote,
      ...(options.refspec ? [options.refspec] : []),
    ],
    env: options.background?.env,
    signal: options.signal,
    timeoutMs: 2 * 60_000,
  });
}

/** Whether git reaches this address through ssh (`git@host:path`, `ssh://…`; not `C:\path`). */
export function overSsh(url: string): boolean {
  return /^ssh:\/\//i.test(url) || /^(?![a-z]:[\\/])[^/\\:]+:(?!\/\/)/i.test(url);
}

/**
 * The environment of a fetch nobody asked for. `GitRunner` already keeps git and its credential
 * helper from asking; ssh would still ask for a key's passphrase or about an unknown host, on a
 * console nobody sees, and wait. A person's own ssh command is theirs and stays as it is.
 */
export async function quietFetchEnv(
  git: GitRunner,
  root: string,
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Record<string, string>> {
  if (!overSsh(url) || env.GIT_SSH_COMMAND || env.GIT_SSH) return {};
  if ((await configValue(git, root, 'core.sshCommand')) !== null) return {};
  return { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=15' };
}

export async function aheadBehind(
  git: GitRunner,
  root: string,
  left: string,
  right: string,
): Promise<{ ahead: number; behind: number }> {
  const text = await git.text(root, ['rev-list', '--left-right', '--count', `${left}...${right}`]);
  const [ahead = '0', behind = '0'] = text.trim().split(/\s+/);
  return { ahead: Number(ahead) || 0, behind: Number(behind) || 0 };
}

export interface PullRun {
  readonly updated: boolean;
  readonly from: string | null;
  readonly to: string | null;
}

/** Fetches, then fast-forwards only. Divergence is reported, never merged. */
export async function pull(
  git: GitRunner,
  root: string,
  remote: string,
  upstream: string,
  signal?: AbortSignal,
): Promise<PullRun> {
  await fetchRemote(git, root, remote, { signal });
  const from = (await git.text(root, ['rev-parse', 'HEAD'])).trim();
  const { ahead, behind } = await aheadBehind(git, root, 'HEAD', upstream);
  if (behind === 0) return { updated: false, from, to: from };
  if (ahead > 0) {
    throw new RpcError(
      'git.diverged',
      'The branch and its upstream have both moved; nothing was merged',
      {
        ahead,
        behind,
      },
    );
  }
  await git.run({
    cwd: root,
    args: ['merge', '--ff-only', '--quiet', upstream],
    signal,
    timeoutMs: 5 * 60_000,
  });
  const to = (await git.text(root, ['rev-parse', 'HEAD'])).trim();
  return { updated: true, from, to };
}
