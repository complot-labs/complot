import { RpcError } from '../../shared/rpc/errors';
import { parseRemoteUrl } from '../hosting/remotes';
import { TailBuffer } from './process';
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
  const run = (env?: Record<string, string>) =>
    git.run({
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

function isHttpsGitHub(url: string): boolean {
  return /^https:\/\//i.test(url.trim()) && parseRemoteUrl(url, {}) !== null;
}

export async function fetchRemote(
  git: GitRunner,
  root: string,
  remote: string,
  options: { signal?: AbortSignal; interactive?: false; refspec?: string } = {},
): Promise<void> {
  await git.run({
    cwd: root,
    args: [
      'fetch',
      '--prune',
      '--quiet',
      '--',
      remote,
      ...(options.refspec ? [options.refspec] : []),
    ],
    signal: options.signal,
    timeoutMs: 2 * 60_000,
  });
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
