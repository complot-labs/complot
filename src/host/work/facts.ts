import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GitRunner } from '../git/runner';
import { readOperation } from '../git/status';

/**
 * What git knows of many worktrees of one repository, in two calls of git however many they are:
 * where each branch stands, and how many commits it has that its base lacks.
 */

export interface BranchAsked {
  readonly threadId: string;
  readonly branch: string;
  /** Branch names its work may go home to, best first (`main`; `origin/main` counts as `main`). */
  readonly bases: readonly string[];
}

export interface BranchFacts {
  readonly threadId: string;
  /** The branch of this computer it goes home to; null when none of them is here. */
  readonly base: string | null;
  readonly head: string | null;
  readonly ahead: number | null;
  /** Commits its own branch on the remote lacks; null when it follows none by its name. */
  readonly unpushed: number | null;
}

interface Ref {
  readonly commit: string;
  readonly unpushed: number | null;
}

/** From `%(upstream)` and `%(upstream:track)`: a branch that follows another name says nothing. */
function unpushedOf(ref: string, upstream: string, track: string): number | null {
  const name = ref.slice('refs/heads/'.length);
  if (!ref.startsWith('refs/heads/') || !upstream.endsWith(`/${name}`)) return null;
  if (track === 'gone') return null;
  return Number(/ahead (\d+)/.exec(track)?.[1] ?? 0);
}

async function refsNamed(
  git: GitRunner,
  root: string,
  names: readonly string[],
): Promise<Map<string, Ref>> {
  const found = new Map<string, Ref>();
  if (names.length === 0) return found;
  const text = await git.text(
    root,
    [
      'for-each-ref',
      '--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track,nobracket)',
      ...names,
    ],
    {
      noOptionalLocks: true,
    },
  );
  for (const line of text.split(/\r?\n/)) {
    const [ref = '', commit = '', upstream = '', track = ''] = line.split('\0');
    if (ref !== '') found.set(ref, { commit, unpushed: unpushedOf(ref, upstream, track) });
  }
  return found;
}

/** Commits each of these branches has and `base` lacks, by branch. */
async function aheadOf(
  git: GitRunner,
  root: string,
  base: string,
  branches: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const refs = branches.map((branch) => `refs/heads/${branch}`);
  const all = await git.run({
    cwd: root,
    args: ['for-each-ref', `--format=%(refname)%00%(ahead-behind:${base})`, ...refs],
    okCodes: [0, 1, 128, 129],
    noOptionalLocks: true,
  });
  if (all.code === 0) {
    for (const line of all.stdout.toString('utf8').split(/\r?\n/)) {
      const [ref = '', pair = ''] = line.split('\0');
      if (ref !== '') counts.set(ref.slice('refs/heads/'.length), Number(pair.split(' ')[0]) || 0);
    }
    return counts;
  }
  // A git older than 2.41 does not know that field: one count per branch.
  for (const branch of branches) {
    const text = await git
      .text(root, ['rev-list', '--count', `${base}..refs/heads/${branch}`], {
        noOptionalLocks: true,
      })
      .catch(() => null);
    if (text !== null) counts.set(branch, Number(text.trim()) || 0);
  }
  return counts;
}

export async function readBranches(
  git: GitRunner,
  root: string,
  asked: readonly BranchAsked[],
): Promise<BranchFacts[]> {
  if (asked.length === 0) return [];
  const names = new Set<string>();
  for (const { branch, bases } of asked) {
    names.add(`refs/heads/${branch}`);
    for (const base of bases) {
      names.add(`refs/heads/${base}`);
      names.add(`refs/remotes/${base}`);
    }
  }
  const refs = await refsNamed(git, root, [...names]);
  const plans = asked.map(({ threadId, branch, bases }) => {
    const here = bases.find((base) => base !== branch && refs.has(`refs/heads/${base}`)) ?? null;
    const remote = bases.find((base) => refs.has(`refs/remotes/${base}`)) ?? null;
    return {
      threadId,
      branch,
      base: here,
      against:
        here !== null ? `refs/heads/${here}` : remote !== null ? `refs/remotes/${remote}` : null,
      head: refs.get(`refs/heads/${branch}`)?.commit ?? null,
      unpushed: refs.get(`refs/heads/${branch}`)?.unpushed ?? null,
    };
  });
  const byBase = new Map<string, string[]>();
  for (const plan of plans) {
    if (plan.against === null || plan.head === null) continue;
    byBase.set(plan.against, [...(byBase.get(plan.against) ?? []), plan.branch]);
  }
  const counts = new Map<string, Map<string, number>>();
  for (const [base, branches] of byBase) {
    counts.set(base, await aheadOf(git, root, base, branches));
  }
  return plans.map(({ threadId, branch, base, against, head, unpushed }) => ({
    threadId,
    base,
    head,
    ahead: against === null ? null : (counts.get(against)?.get(branch) ?? null),
    unpushed,
  }));
}

/** Whether a merge, a rebase or the like was left half done in a worktree. No call of git. */
export function leftUnfinished(folder: string): boolean {
  try {
    const pointer = join(folder, '.git');
    if (!existsSync(pointer)) return false;
    const gitDir = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(pointer, 'utf8'))?.[1];
    return gitDir !== undefined && readOperation(resolve(folder, gitDir)) !== null;
  } catch {
    // The project's own folder: its `.git` is a folder and not a pointer.
    return readOperation(join(folder, '.git')) !== null;
  }
}

/** The names a thread's work may go home to: what it started from, then the project's base. */
export function homeNames(
  baseRef: string | null,
  projectBase: string | null,
  defaultBranch: string | null,
): string[] {
  const names: string[] = [];
  const add = (name: string | null): void => {
    // A commit (one request on several tools starts at one) is no branch to go home to.
    if (name === null || name === '' || /^[0-9a-f]{40,64}$/i.test(name)) return;
    if (!names.includes(name)) names.push(name);
  };
  const local = (ref: string | null): string | null =>
    ref?.startsWith('origin/') === true ? ref.slice('origin/'.length) : ref;
  add(local(baseRef));
  add(local(projectBase));
  add(defaultBranch);
  // The remote's copies last: they say how far the work is, though nothing merges into them here.
  add(baseRef);
  if (defaultBranch !== null) add(`origin/${defaultBranch}`);
  return names;
}
