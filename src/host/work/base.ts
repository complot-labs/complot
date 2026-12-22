import type { BaseState } from '../../shared/work';
import type { GitRunner } from '../git/runner';
import { fetchRemote } from '../git/sync';
import { applyMerge, Blocked, findBase, prepareMerge } from './merge';

/**
 * The branch the next thread of a project starts from, against its copy on the remote. It is read
 * from what was fetched last; bringing it up to date fetches first, and only ever moves it forward.
 */

interface Read {
  readonly branch: string;
  readonly upstream: string;
  readonly ahead: number;
  readonly behind: number;
}

/**
 * Where a branch of this computer stands against the remote. Null when it is not a branch here
 * (a new thread fetches a remote's branch by itself) or when it follows none that exists.
 */
export async function readBase(git: GitRunner, root: string, branch: string): Promise<Read | null> {
  const text = await git.text(
    root,
    [
      'for-each-ref',
      '--format=%(upstream:short)%00%(upstream:track,nobracket)',
      `refs/heads/${branch}`,
    ],
    { noOptionalLocks: true },
  );
  const [upstream = '', track = ''] = (text.split(/\r?\n/)[0] ?? '').split('\0');
  if (upstream === '' || track === 'gone') return null;
  const count = (word: string): number =>
    Number(new RegExp(`${word} (\\d+)`).exec(track)?.[1] ?? 0);
  return { branch, upstream, ahead: count('ahead'), behind: count('behind') };
}

/**
 * Fetches the remote and moves the branch forward to its copy there. The folder that shows it is
 * written the way a merge home writes it: never over a file with uncommitted changes or one git
 * does not follow (`merge.ts`). A branch with commits of its own does not move: `ahead` says so.
 */
export async function forwardBase(
  git: GitRunner,
  root: string,
  branch: string,
  signal: AbortSignal,
): Promise<Read | null> {
  const before = await readBase(git, root, branch);
  if (before === null) return null;
  const remote = before.upstream.split('/')[0] ?? 'origin';
  await fetchRemote(git, root, remote, { signal });
  const now = await readBase(git, root, branch);
  if (now === null || now.behind === 0 || now.ahead > 0) return now;
  const base = await findBase(git, root, [branch], null);
  if (base === null) return now;
  const target = (
    await git.text(root, ['rev-parse', '--verify', `refs/remotes/${now.upstream}`])
  ).trim();
  const plan = await prepareMerge(git, root, base, target);
  if (plan.block !== null) throw new Blocked(plan.block);
  await applyMerge(git, root, plan, `Update ${branch}`);
  return readBase(git, root, branch);
}

export const asState = (projectId: string, read: Read | null): BaseState | null =>
  read === null ? null : { projectId, ...read };
