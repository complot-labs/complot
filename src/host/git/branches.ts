import { resolve } from 'node:path';
import type { BranchInfo } from '../../shared/git';
import { RpcError } from '../../shared/rpc/errors';
import { parseWorktreeList } from './parse';
import type { GitRunner } from './runner';

const SEP = '\x1f';

/** Every local and remote branch, most recent commit first. */
export async function listBranches(git: GitRunner, root: string): Promise<BranchInfo[]> {
  const [refsText, worktreesText] = await Promise.all([
    git.text(root, [
      'for-each-ref',
      '--sort=-committerdate',
      `--format=%(refname)${SEP}%(objectname)${SEP}%(upstream:short)${SEP}%(HEAD)${SEP}%(committerdate:unix)${SEP}%(contents:subject)`,
      'refs/heads',
      'refs/remotes',
    ]),
    git.text(root, ['worktree', 'list', '--porcelain', '-z']),
  ]);
  const checkedOut = new Map<string, string>();
  for (const worktree of parseWorktreeList(worktreesText)) {
    if (worktree.branch) checkedOut.set(worktree.branch, resolve(worktree.path));
  }
  const branches: BranchInfo[] = [];
  for (const line of refsText.split(/\r?\n/)) {
    if (line === '') continue;
    const [refname = '', head = '', upstream = '', current = '', date = '0', subject = ''] =
      line.split(SEP);
    if (refname.endsWith('/HEAD')) continue;
    if (refname.startsWith('refs/heads/')) {
      const name = refname.slice('refs/heads/'.length);
      branches.push({
        name,
        kind: 'local',
        remote: null,
        upstream: upstream === '' ? null : upstream,
        head,
        current: current === '*',
        worktree: checkedOut.get(name) ?? null,
        committedAt: Number(date) * 1000,
        subject,
      });
    } else if (refname.startsWith('refs/remotes/')) {
      const name = refname.slice('refs/remotes/'.length);
      branches.push({
        name,
        kind: 'remote',
        remote: name.split('/')[0] ?? null,
        upstream: null,
        head,
        current: false,
        worktree: null,
        committedAt: Number(date) * 1000,
        subject,
      });
    }
  }
  return branches;
}

/** Validates a branch name the way git does. */
export async function checkBranchName(git: GitRunner, root: string, name: string): Promise<string> {
  if (name.startsWith('-'))
    throw new RpcError('git.invalid_argument', 'A branch name cannot start with "-"', { name });
  const output = await git.run({
    cwd: root,
    args: ['check-ref-format', '--branch', name],
    okCodes: [0, 1, 128],
  });
  if (output.code !== 0) {
    throw new RpcError('git.invalid_argument', `"${name}" is not a valid branch name`, { name });
  }
  return output.stdout.toString('utf8').trim();
}

export async function branchExists(git: GitRunner, root: string, name: string): Promise<boolean> {
  return git.ok(root, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
}

/** `name`, or `name-2`, `name-3`… whichever is free locally and on the remote. */
export async function freeBranchName(
  git: GitRunner,
  root: string,
  name: string,
  remote: string | null,
): Promise<string> {
  const taken = new Set(
    (
      await git.text(root, [
        'for-each-ref',
        '--format=%(refname)',
        `refs/heads/${name}`,
        `refs/heads/${name}-*`,
        ...(remote ? [`refs/remotes/${remote}/${name}`, `refs/remotes/${remote}/${name}-*`] : []),
      ])
    )
      .split(/\r?\n/)
      .filter((line) => line !== '')
      .map((ref) =>
        ref
          .replace(/^refs\/heads\//, '')
          .replace(new RegExp(`^refs/remotes/${escapeRegExp(remote ?? '')}/`), ''),
      ),
  );
  // A branch named `a` blocks `a/b` and the reverse (ref directory conflicts).
  const blocked = async (candidate: string): Promise<boolean> => {
    if (taken.has(candidate)) return true;
    const parts = candidate.split('/');
    for (let i = 1; i < parts.length; i++) {
      if (await branchExists(git, root, parts.slice(0, i).join('/'))) return true;
    }
    const nested = await git.text(root, [
      'for-each-ref',
      '--count=1',
      '--format=%(refname)',
      `refs/heads/${candidate}/`,
    ]);
    return nested.trim() !== '';
  };
  if (!(await blocked(name))) return name;
  for (let n = 2; n < 100; n++) {
    const candidate = `${name}-${n}`;
    if (!(await blocked(candidate))) return candidate;
  }
  return `${name}-${Date.now().toString(36)}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Turns free text into a branch-name part: lowercase words joined by `-`, at most `max` characters. */
export function slugify(text: string, max = 48): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9/._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/\/{2,}/g, '/')
    .replace(/-{2,}/g, '-')
    .split('/')
    .map((part) => part.replace(/^[-.]+|[-.]+$/g, '').replace(/\.lock$/, ''))
    .filter((part) => part !== '')
    .join('/');
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > max / 2 ? cut.slice(0, lastDash) : cut).replace(/[-./]+$/, '');
}
