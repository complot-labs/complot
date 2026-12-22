import { existsSync } from 'node:fs';
import { lstat, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ChangeTotals } from '../../shared/git';
import { RpcError } from '../../shared/rpc/errors';
import type { MergeBlock } from '../../shared/work';
import { freeBranchName } from '../git/branches';
import { parsePorcelainV2 } from '../git/parse';
import type { GitRunner } from '../git/runner';
import { readOperation } from '../git/status';

/**
 * A branch goes home without a pull request: the git steps, on an explicit pair of commits.
 *
 * What these functions may change: the base branch's ref, and in the folder that shows it (the
 * project's own, as a rule) the files that differ between the two commits. Before anything is
 * written, the merge is worked out by git without a folder (`merge-tree`), so a conflict is known
 * while nothing has moved; then the folder is looked at. Nothing is written when
 *   - one of those files has uncommitted changes there, or anything is staged for a real merge;
 *   - a file git does not follow, ignored ones included, stands where the merge would write
 *     (git itself would write over an ignored one and say nothing);
 *   - a merge, a rebase or conflicts were left there.
 * Nothing here deletes a branch, a worktree or a commit, and nothing is pushed.
 */

export class Blocked extends RpcError {
  constructor(block: MergeBlock, base: string | null = null) {
    super('work.blocked', `Not merged: ${block.kind}`, { block, base });
  }
}

/** Names said of a block's files; the rest are counted by their absence. */
const NAMED = 20;
const fold = (path: string): string => (process.platform === 'win32' ? path.toLowerCase() : path);

/** The base branch: its commit, and the folder it is checked out in, when it is in one. */
export interface Base {
  readonly name: string;
  readonly commit: string;
  readonly folder: string | null;
}

/** The first of these branches that exists on this computer and is not the thread's own. */
export async function findBase(
  git: GitRunner,
  cwd: string,
  names: readonly string[],
  own: string | null,
): Promise<Base | null> {
  const wanted = [...new Set(names)].filter((name) => name !== '' && name !== own);
  if (wanted.length === 0) return null;
  const text = await git.text(
    cwd,
    [
      'for-each-ref',
      '--format=%(refname)%00%(objectname)%00%(worktreepath)',
      ...wanted.map((name) => `refs/heads/${name}`),
    ],
    { noOptionalLocks: true },
  );
  const found = new Map<string, Base>();
  for (const line of text.split(/\r?\n/)) {
    const [ref = '', commit = '', path = ''] = line.split('\0');
    if (!ref.startsWith('refs/heads/')) continue;
    const name = ref.slice('refs/heads/'.length);
    // A worktree whose folder is gone shows nothing: the branch is free to move.
    const folder = path !== '' && existsSync(path) ? resolve(path) : null;
    found.set(name, { name, commit, folder });
  }
  for (const name of wanted) {
    const base = found.get(name);
    if (base !== undefined) return base;
  }
  return null;
}

export interface Touched {
  readonly status: string;
  readonly path: string;
}

/** The files that differ from one commit (or tree) to another. No renames: a path is a path. */
export async function touchedBetween(
  git: GitRunner,
  cwd: string,
  from: string,
  to: string,
): Promise<Touched[]> {
  const fields = await git.nulFields(
    cwd,
    ['diff-tree', '-r', '-z', '--name-status', '--no-renames', from, to],
    { noOptionalLocks: true },
  );
  const touched: Touched[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    touched.push({ status: (fields[at] ?? 'M')[0] ?? 'M', path: fields[at + 1] ?? '' });
  }
  return touched;
}

async function totalsBetween(
  git: GitRunner,
  cwd: string,
  from: string,
  to: string,
): Promise<ChangeTotals> {
  const text = await git.text(cwd, ['diff', '--shortstat', '--no-ext-diff', from, to], {
    noOptionalLocks: true,
  });
  const count = (pattern: RegExp): number => Number(pattern.exec(text)?.[1] ?? 0);
  return {
    files: count(/(\d+) files? changed/),
    added: count(/(\d+) insertions?/),
    removed: count(/(\d+) deletions?/),
  };
}

/** What stands in a folder that a write of `touched` must not run over. Null: nothing. */
export async function folderBlock(
  git: GitRunner,
  folder: string,
  touched: readonly Touched[],
  staged: 'refuse' | 'allow',
): Promise<MergeBlock | null> {
  const gitDir = (
    await git.text(folder, ['rev-parse', '--path-format=absolute', '--git-dir'])
  ).trim();
  if (readOperation(gitDir) !== null) return { kind: 'unfinished', where: 'folder' };
  const status = parsePorcelainV2(
    await git.text(
      folder,
      [
        'status',
        '--porcelain=v2',
        '-z',
        '--no-renames',
        '--untracked-files=no',
        '--ignore-submodules=all',
      ],
      { noOptionalLocks: true },
    ),
  );
  if (status.entries.some((entry) => entry.kind === 'unmerged')) {
    return { kind: 'unfinished', where: 'folder' };
  }
  const writes = new Set(touched.map((file) => fold(file.path)));
  const changed = status.entries
    .filter((entry) => writes.has(fold(entry.path)))
    .map((entry) => entry.path);
  if (changed.length > 0) return { kind: 'changes', files: changed.slice(0, NAMED) };
  if (staged === 'refuse') {
    const files = status.entries.filter((entry) => entry.x !== '.').map((entry) => entry.path);
    if (files.length > 0) return { kind: 'staged', files: files.slice(0, NAMED) };
  }
  const standing = await inTheWay(folder, touched);
  return standing.length > 0 ? { kind: 'inTheWay', files: standing.slice(0, NAMED) } : null;
}

/**
 * Files on disk where the write would put a new one. The base's commit does not hold them (a path
 * it holds is not "added"), so git follows none of them: they are the person's, ignored or not.
 */
async function inTheWay(folder: string, touched: readonly Touched[]): Promise<string[]> {
  // What the write itself takes away makes room: `Name.ts` for `name.ts`, a folder for a file.
  const leaving = new Set(
    touched.filter((file) => file.status === 'D').map((file) => fold(file.path)),
  );
  const found: string[] = [];
  /** Folders on the way to a new file, by whether something that is no folder stands there. */
  const parents = new Map<string, boolean>();
  const blockedBy = async (path: string): Promise<string | null> => {
    const parts = path.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const parent = parts.slice(0, depth).join('/');
      let blocks = parents.get(fold(parent));
      if (blocks === undefined) {
        const info = await lstat(join(folder, parent)).catch(() => null);
        blocks = info !== null && !info.isDirectory() && !leaving.has(fold(parent));
        parents.set(fold(parent), blocks);
      }
      if (blocks) return parent;
    }
    return null;
  };
  for (const file of touched) {
    if (file.status !== 'A') continue;
    if (found.length >= NAMED) break;
    const parent = await blockedBy(file.path);
    if (parent !== null) {
      if (!found.includes(parent)) found.push(parent);
      continue;
    }
    const info = await lstat(join(folder, file.path)).catch(() => null);
    if (info === null || leaving.has(fold(file.path))) continue;
    if (!info.isDirectory()) found.push(file.path);
    else {
      const kept = await staysIn(folder, file.path, leaving);
      if (kept !== null) found.push(kept);
    }
  }
  return found;
}

/** The first file under a folder that the write does not take away itself. */
async function staysIn(
  folder: string,
  path: string,
  leaving: ReadonlySet<string>,
): Promise<string | null> {
  const entries = await readdir(join(folder, path), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const inner = `${path}/${entry.name}`;
    if (entry.isDirectory()) {
      const kept = await staysIn(folder, inner, leaving);
      if (kept !== null) return kept;
    } else if (!leaving.has(fold(inner))) return inner;
  }
  return null;
}

export interface Prepared {
  readonly base: Base;
  readonly head: string;
  readonly commits: number;
  /** The base has nothing the branch lacks: it only moves forward. */
  readonly forward: boolean;
  /** The merged content, as a tree. */
  readonly tree: string;
  readonly touched: readonly Touched[];
  readonly totals: ChangeTotals;
  readonly block: MergeBlock | null;
}

const NOTHING: ChangeTotals = { files: 0, added: 0, removed: 0 };

/** Works a merge of `head` into the base out, with everything that would stop it. Changes nothing. */
export async function prepareMerge(
  git: GitRunner,
  cwd: string,
  base: Base,
  head: string,
): Promise<Prepared> {
  const counted = await git.text(
    cwd,
    ['rev-list', '--left-right', '--count', `${base.commit}...${head}`],
    { noOptionalLocks: true },
  );
  const [behind = 0, commits = 0] = counted.trim().split(/\s+/).map(Number);
  const forward = behind === 0;
  const plan = (rest: Partial<Prepared>): Prepared => ({
    base,
    head,
    commits,
    forward,
    tree: head,
    touched: [],
    totals: NOTHING,
    block: null,
    ...rest,
  });
  if (commits === 0) return plan({ block: { kind: 'nothing' } });
  let tree = head;
  if (!forward) {
    // Works the merge out into the object store: no folder, no index and no ref is written.
    const merged = await git.run({
      cwd,
      args: ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', base.commit, head],
      okCodes: [0, 1, 128, 129],
      timeoutMs: 2 * 60_000,
    });
    if (merged.code > 1) {
      if (/usage: git merge-tree|unknown option|unknown rev --write-tree/i.test(merged.stderr)) {
        return plan({ block: { kind: 'oldGit' } });
      }
      throw new RpcError('git.failed', 'git could not work the merge out', {
        stderr: merged.stderr.slice(-2000),
      });
    }
    const [oid = '', ...conflicts] = merged.stdout
      .toString('utf8')
      .split('\0')
      .filter((field) => field !== '');
    if (merged.code === 1) {
      const files = [...new Set(conflicts)].slice(0, NAMED);
      return plan({ block: { kind: 'conflicts', files } });
    }
    tree = oid;
  }
  const touched = await touchedBetween(git, cwd, base.commit, tree);
  const totals = await totalsBetween(git, cwd, base.commit, tree);
  const block =
    base.folder === null
      ? null
      : await folderBlock(git, base.folder, touched, forward ? 'allow' : 'refuse');
  return plan({ tree, touched, totals, block });
}

/**
 * Merges what `prepareMerge` worked out, and returns the base's new commit. The base only moves
 * from the commit that was looked at.
 */
export async function applyMerge(
  git: GitRunner,
  cwd: string,
  plan: Prepared,
  message: string,
): Promise<string> {
  const { base, head } = plan;
  if (plan.block !== null) throw new Blocked(plan.block, base.name);
  if (base.folder === null) {
    // Nothing shows the base: only its ref moves, and only from the commit that was read.
    const after = plan.forward
      ? head
      : (
          await git.text(cwd, [
            'commit-tree',
            plan.tree,
            '-p',
            base.commit,
            '-p',
            head,
            '-m',
            message,
          ])
        ).trim();
    await git.run({
      cwd,
      args: ['update-ref', '-m', message, `refs/heads/${base.name}`, after, base.commit],
    });
    return after;
  }
  const folder = base.folder;
  await requireShown(git, folder, base);
  try {
    await git.run({
      cwd: folder,
      args: [
        'merge',
        ...(plan.forward ? ['--ff-only'] : ['--no-ff', '-m', message]),
        '--no-edit',
        '--no-stat',
        '--no-autostash',
        '--quiet',
        head,
      ],
      timeoutMs: 10 * 60_000,
    });
  } catch (error) {
    await putBack(git, folder, plan);
    throw error;
  }
  return (await git.text(folder, ['rev-parse', 'HEAD'])).trim();
}

/** The folder still shows the base at the commit that was looked at. */
async function requireShown(git: GitRunner, folder: string, base: Base): Promise<void> {
  const text = await git.text(folder, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD']);
  const [commit = '', ref = ''] = text.split(/\r?\n/);
  if (commit !== base.commit || ref !== `refs/heads/${base.name}`) {
    throw new Blocked({ kind: 'moved' });
  }
}

/** Which of these files hold exactly what the merge would have written there. */
async function writtenByIt(git: GitRunner, folder: string, plan: Prepared): Promise<Set<string>> {
  const fields = await git.nulFields(
    folder,
    ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', plan.base.commit, plan.tree],
    { noOptionalLocks: true },
  );
  const files: { path: string; blob: string }[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const blob = (fields[at] ?? '').split(' ')[3] ?? '';
    const path = fields[at + 1] ?? '';
    const there = await lstat(join(folder, path)).catch(() => null);
    // One path a line is how the question is put; a name with a line break stays untouched.
    if (there?.isFile() === true && !/[\r\n]/.test(path)) files.push({ path, blob });
  }
  if (files.length === 0) return new Set();
  const { stdout } = await git.run({
    cwd: folder,
    args: ['hash-object', '--stdin-paths'],
    input: `${files.map((file) => file.path).join('\n')}\n`,
  });
  const now = stdout.toString('utf8').trim().split(/\r?\n/);
  return new Set(files.filter((file, at) => file.blob === now[at]).map((file) => file.path));
}

/**
 * A merge that git refused at the last moment, or began and could not finish (a hook refused it,
 * a file was held open): the folder goes back to how it stood. On disk it touches only the
 * merge's own files, and of those only one that is missing or holds exactly what this merge
 * writes. A file with anything else in it was saved by someone since it was looked at: it stays.
 */
async function putBack(git: GitRunner, folder: string, plan: Prepared): Promise<void> {
  const gitDir = (
    await git.text(folder, ['rev-parse', '--path-format=absolute', '--git-dir'])
  ).trim();
  if (existsSync(join(gitDir, 'MERGE_HEAD'))) {
    await git.run({ cwd: folder, args: ['merge', '--abort'], okCodes: [0, 1, 128] });
  }
  const now = (await git.text(folder, ['rev-parse', 'HEAD'])).trim();
  // It did go through (a hook that runs after the merge failed): it stands.
  if (now !== plan.base.commit) return;
  const ours = await writtenByIt(git, folder, plan);
  const about = (paths: readonly string[]) => ({
    input: paths.map((path) => `:(literal)${path}`).join('\0'),
    okCodes: [0, 1, 128],
  });
  const named = ['--pathspec-from-file=-', '--pathspec-file-nul'];
  // The index forgets the merge's files. This one writes nothing on disk, whatever is there.
  if (plan.touched.length > 0) {
    await git.run({
      cwd: folder,
      args: ['reset', '--quiet', plan.base.commit, ...named],
      ...about(plan.touched.map((file) => file.path)),
    });
  }
  const held = plan.touched.filter((file) => file.status !== 'A').map((file) => file.path);
  const back = held.filter((path) => ours.has(path) || !existsSync(join(folder, path)));
  if (back.length > 0) {
    await git.run({
      cwd: folder,
      args: ['restore', `--source=${plan.base.commit}`, '--worktree', ...named],
      ...about(back),
    });
  }
  for (const file of plan.touched) {
    if (file.status !== 'A' || !ours.has(file.path)) continue;
    // A name that only changed its case is the base's own file, restored above.
    if (held.some((path) => fold(path) === fold(file.path))) continue;
    await rm(join(folder, file.path), { force: true }).catch(() => undefined);
  }
  // Git takes nothing back over a file someone saved meanwhile: the merge is then only forgotten.
  if (existsSync(join(gitDir, 'MERGE_HEAD'))) {
    await git.run({ cwd: folder, args: ['merge', '--quit'], okCodes: [0, 1, 128] });
  }
}

/** Why a merge cannot be taken back; null when it can. Changes nothing. */
export async function undoBlock(
  git: GitRunner,
  cwd: string,
  base: Base,
  merge: { readonly before: string; readonly after: string },
): Promise<MergeBlock | null> {
  if (base.commit !== merge.after) return { kind: 'moved' };
  const remote = await git.text(
    cwd,
    ['branch', '--remotes', '--contains', merge.after, '--format=%(refname)'],
    { noOptionalLocks: true },
  );
  if (remote.trim() !== '') return { kind: 'pushed' };
  if (base.folder === null) return null;
  const touched = await touchedBetween(git, cwd, merge.after, merge.before);
  return folderBlock(git, base.folder, touched, 'refuse');
}

/**
 * Makes sure a branch holds the merged work before the base lets go of it. The thread's own does,
 * as a rule; once its thread was archived that branch is gone, because the base had it all: it is
 * made again at the commit that was merged. Returns the branch that holds the work.
 */
export async function holdWork(
  git: GitRunner,
  cwd: string,
  branch: string | null,
  head: string,
): Promise<string> {
  const name = branch ?? `work-${head.slice(0, 8)}`;
  const held = await git.ok(cwd, ['merge-base', '--is-ancestor', head, `refs/heads/${name}`]);
  if (held) return name;
  // Gone, or another branch by that name that is no longer this work: that one is left alone.
  const free = await freeBranchName(git, cwd, name, null);
  await git.run({ cwd, args: ['branch', '--no-track', '--', free, head] });
  return free;
}

export interface Merged {
  readonly before: string;
  readonly after: string;
  /** What was merged: the thread's branch and the commit it stood at. */
  readonly branch: string | null;
  readonly head: string;
}

/**
 * Takes a merge back: the base goes to the commit before it, and the folder that shows it has
 * that commit's files again. Only while the base stands at the merge itself and it is on no
 * remote. `reset --keep` leaves every other changed file as it is and refuses one it would have
 * to write. The work itself stays on a branch, made again first when it is gone (`holdWork`).
 */
export async function undoMerge(
  git: GitRunner,
  cwd: string,
  base: Base,
  merge: Merged,
): Promise<void> {
  const block = await undoBlock(git, cwd, base, merge);
  if (block !== null) throw new Blocked(block, base.name);
  const holder = await holdWork(git, cwd, merge.branch, merge.head);
  if (base.folder === null) {
    await git.run({
      cwd,
      args: [
        'update-ref',
        '-m',
        'Undo the merge',
        `refs/heads/${base.name}`,
        merge.before,
        merge.after,
      ],
    });
  } else {
    await requireShown(git, base.folder, base);
    await git.run({
      cwd: base.folder,
      args: ['reset', '--keep', '--quiet', merge.before],
      timeoutMs: 5 * 60_000,
    });
  }
  // Its worktree may have been put away in between, and the branch with it while the base still
  // had it all: from here on the base has not, so the branch stays.
  await holdWork(git, cwd, holder, merge.head);
}
