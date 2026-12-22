import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, lstat, mkdir, opendir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type {
  CleanupResult,
  RemoveWorktreeResult,
  RepoInfo,
  WorktreeInfo,
  WorktreeUsage,
} from '../../shared/git';
import { RpcError } from '../../shared/rpc/errors';
import type { Database } from '../kernel/database';
import { slugify } from './branches';
import type { BroughtWork, FileMark } from './brought';
import { globToRegExp, literalPrefix, matchesAny } from './glob';
import { parseWorktreeList } from './parse';
import { killTree } from './process';
import { currentBranch, type RepoPaths } from './repo';
import type { GitRunner } from './runner';
import { samePath } from './validate';

/** A worktree the app created, as stored in `git_worktrees`. */
export interface WorktreeRecord {
  readonly path: string;
  readonly repoRoot: string;
  readonly branch: string;
  readonly baseRef: string | null;
  readonly threadId: string | null;
  readonly createdAt: number;
}

export class WorktreeStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  all(): WorktreeRecord[] {
    const rows = this.#db
      .prepare('SELECT path, repo_root, branch, base_ref, thread_id, created_at FROM git_worktrees')
      .all() as {
      path: string;
      repo_root: string;
      branch: string;
      base_ref: string | null;
      thread_id: string | null;
      created_at: number;
    }[];
    return rows.map((row) => ({
      path: row.path,
      repoRoot: row.repo_root,
      branch: row.branch,
      baseRef: row.base_ref,
      threadId: row.thread_id,
      createdAt: row.created_at,
    }));
  }

  find(path: string): WorktreeRecord | null {
    return this.all().find((record) => samePath(record.path, path)) ?? null;
  }

  add(record: WorktreeRecord): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO git_worktrees (path, repo_root, branch, base_ref, thread_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.path,
        record.repoRoot,
        record.branch,
        record.baseRef,
        record.threadId,
        record.createdAt,
      );
  }

  remove(path: string): void {
    const record = this.find(path);
    if (!record) return;
    this.#db.prepare('DELETE FROM git_worktrees WHERE path = ?').run(record.path);
    this.#db.prepare('DELETE FROM git_brought WHERE path = ?').run(record.path);
  }

  /** The uncommitted work a worktree was given when it was made (`brought.ts`). */
  setBrought(path: string, brought: BroughtWork): void {
    const record = this.find(path);
    if (!record) return;
    this.#db
      .prepare('INSERT OR REPLACE INTO git_brought (path, root, files) VALUES (?, ?, ?)')
      .run(record.path, brought.root, JSON.stringify([...brought.files]));
  }

  brought(path: string): BroughtWork | null {
    const record = this.find(path);
    if (!record) return null;
    const row = this.#db
      .prepare('SELECT root, files FROM git_brought WHERE path = ?')
      .get(record.path) as { root: string; files: string } | undefined;
    if (row === undefined) return null;
    return { root: row.root, files: new Map(JSON.parse(row.files) as [string, FileMark | null][]) };
  }
}

export const worktreeMigrations = [
  {
    name: 'create-git-worktrees',
    up: `
      CREATE TABLE git_worktrees (
        path TEXT PRIMARY KEY,
        repo_root TEXT NOT NULL,
        branch TEXT NOT NULL,
        base_ref TEXT,
        thread_id TEXT,
        created_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    // The uncommitted work of the project folder each worktree was given when it was made: that
    // folder, and every file as it stood when it was brought.
    name: 'create-git-brought',
    up: `
      CREATE TABLE git_brought (
        path TEXT PRIMARY KEY,
        root TEXT NOT NULL,
        files TEXT NOT NULL
      ) STRICT;
    `,
  },
] as const;

/**
 * A worktree made ahead of a thread (see `GitService.createSpare`): detached at
 * its base, checked out, no thread's yet. In `git_worktrees` its branch is
 * `SPARE_BRANCH` and its thread is null until a thread takes it.
 */
export interface SpareWorktree {
  readonly path: string;
  readonly mainRoot: string;
  /** The ref it was made from (`origin/main`) and the commit that ref named then. */
  readonly baseRef: string;
  readonly head: string;
  /** `refs/remotes/origin/main`; null when the base is not a branch (a commit, `HEAD`). */
  readonly baseFull: string | null;
  readonly remote: string | null;
  /** The branch prefix found to make valid, unblocked names; null when it does not. */
  readonly prefix: string | null;
  /** What the folder is, read once it was checked out; a branch of its own changes none of it. */
  readonly info: RepoInfo;
  readonly paths: RepoPaths;
  readonly fetched: boolean;
  /** Files the app copied in from the project (its configured patterns). */
  readonly copied: readonly string[];
}

/** No branch yet: what marks a spare worktree in the store. */
export const SPARE_BRANCH = '';
/** The folder name of a spare, before it is anyone's: `work-<hash>`. */
export const SPARE_LEAF = 'work';

/**
 * A branch-name part from a first message, for the moment a thread starts:
 * its first line, with no `/`, so that no folder of refs can block it.
 */
export function branchSlug(text: string): string {
  const line = text.split(/\r?\n/).find((part) => part.trim() !== '') ?? '';
  return slugify(line.replace(/[\\/]+/g, ' ')) || SPARE_LEAF;
}

/** `for-each-ref` patterns that list every ref a new branch `name` (or `name-2`…) would meet. */
export function nameRefPatterns(name: string, remote: string | null): string[] {
  return [
    `refs/heads/${name}`,
    `refs/heads/${name}-*`,
    ...(remote === null
      ? []
      : [`refs/remotes/${remote}/${name}`, `refs/remotes/${remote}/${name}-*`]),
  ];
}

/**
 * `name`, or `name-2`, `name-3`…: the first that no listed branch (local, or
 * on `remote`) takes, and that no branch under it (`name/x`) blocks. `refs`
 * as `nameRefPatterns` lists them.
 */
export function freeNameAmong(
  name: string,
  refs: readonly string[],
  remote: string | null,
): string {
  const remotePrefix = remote === null ? null : `refs/remotes/${remote}/`;
  const names = refs.flatMap((ref) => {
    if (ref.startsWith('refs/heads/')) return [ref.slice('refs/heads/'.length)];
    if (remotePrefix !== null && ref.startsWith(remotePrefix))
      return [ref.slice(remotePrefix.length)];
    return [];
  });
  const blocked = (candidate: string): boolean =>
    names.some((taken) => taken === candidate || taken.startsWith(`${candidate}/`));
  if (!blocked(name)) return name;
  for (let n = 2; n < 100; n++) {
    const candidate = `${name}-${n}`;
    if (!blocked(candidate)) return candidate;
  }
  return `${name}-${Date.now().toString(36)}`;
}

/** `<dataDir>/worktrees/<project>/<name>-<hash>`: short, to stay clear of Windows path limits. */
export function worktreePath(dataDir: string, repoRoot: string, branch: string): string {
  const project = slugify(basename(repoRoot), 24) || 'project';
  const leaf = slugify(branch.split('/').at(-1) ?? branch, 24) || 'work';
  const hash = createHash('sha1')
    .update(`${repoRoot}\0${branch}\0${Date.now()}`)
    .digest('hex')
    .slice(0, 6);
  return join(dataDir, 'worktrees', project, `${leaf}-${hash}`);
}

export async function listWorktrees(
  git: GitRunner,
  root: string,
  store: WorktreeStore,
): Promise<WorktreeInfo[]> {
  const parsed = parseWorktreeList(await git.text(root, ['worktree', 'list', '--porcelain', '-z']));
  return parsed
    .filter((worktree) => !worktree.bare)
    .map((worktree, index) => {
      const path = resolve(worktree.path);
      const record = store.find(path);
      return {
        path,
        branch: worktree.branch,
        head: worktree.head,
        main: index === 0,
        locked: worktree.locked,
        prunable: worktree.prunable,
        managed: record !== null,
        threadId: record?.threadId ?? null,
        baseRef: record?.baseRef ?? null,
        createdAt: record?.createdAt ?? null,
      };
    });
}

// ------------------------------------------------------------- copy files

const COPY_MAX_FILES = 500;
const COPY_MAX_BYTES = 200 * 1024 * 1024;

/** Copies untracked / ignored files matching the patterns from the project into a new worktree. */
export async function copyConfiguredFiles(
  git: GitRunner,
  fromRoot: string,
  toRoot: string,
  patterns: readonly string[],
): Promise<string[]> {
  const clean = patterns
    .map((pattern) => pattern.trim())
    .filter((pattern) => pattern !== '' && !pattern.includes('..'));
  if (clean.length === 0) return [];
  const regexes = clean.map(globToRegExp);
  const entries = await git.nulFields(
    fromRoot,
    ['ls-files', '--others', '--directory', '--no-empty-directory', '-z'],
    {
      noOptionalLocks: true,
    },
  );
  const candidates: string[] = entries.filter((entry) => !entry.endsWith('/'));
  // Patterns that point inside a wholly untracked folder (collapsed to `dir/`) walk that folder.
  const folders = entries.filter((entry) => entry.endsWith('/'));
  for (const pattern of clean) {
    const prefix = literalPrefix(pattern);
    if (prefix === null) continue;
    for (const folder of folders) {
      if (prefix.toLowerCase().startsWith(folder.toLowerCase())) {
        candidates.push(...(await walkFiles(fromRoot, folder.slice(0, -1), 2000)));
      }
    }
  }
  const copied: string[] = [];
  let bytes = 0;
  for (const path of [...new Set(candidates)]) {
    if (copied.length >= COPY_MAX_FILES) break;
    if (!matchesAny(path, regexes)) continue;
    const source = join(fromRoot, path);
    const target = join(toRoot, path);
    try {
      const info = await stat(source);
      if (!info.isFile() || bytes + info.size > COPY_MAX_BYTES) continue;
      if (existsSync(target)) continue;
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
      bytes += info.size;
      copied.push(path);
    } catch {
      // A file that cannot be read is left out; the rest still copy.
    }
  }
  return copied;
}

async function walkFiles(root: string, folder: string, limit: number): Promise<string[]> {
  const found: string[] = [];
  const stack = [folder];
  while (stack.length > 0 && found.length < limit) {
    const current = stack.pop() ?? '';
    let dir: Awaited<ReturnType<typeof opendir>>;
    try {
      dir = await opendir(join(root, current));
    } catch {
      continue;
    }
    for await (const entry of dir) {
      const relative = `${current}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== '.git') stack.push(relative);
      } else if (entry.isFile()) {
        found.push(relative);
        if (found.length >= limit) break;
      }
    }
  }
  return found;
}

// ----------------------------------------------------------- setup scripts

export interface SetupRun {
  readonly path: string;
  readonly child: ChildProcess;
}

export interface SetupCallbacks {
  readonly output: (text: string) => void;
  readonly finished: (exitCode: number | null) => void;
}

/** Runs the project's setup script in the new worktree, in a shell (it is the person's command). */
export function startSetupScript(
  script: string,
  worktree: string,
  projectRoot: string,
  callbacks: SetupCallbacks,
): ChildProcess {
  const child = spawn(script, {
    cwd: worktree,
    shell: true,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, COMPLOT_WORKTREE: worktree, COMPLOT_PROJECT_ROOT: projectRoot },
  });
  const forward = (chunk: Buffer): void => {
    const text = chunk.toString('utf8');
    callbacks.output(text.length > 16_384 ? text.slice(-16_384) : text);
  };
  child.stdout?.on('data', forward);
  child.stderr?.on('data', forward);
  let done = false;
  const finish = (code: number | null): void => {
    if (done) return;
    done = true;
    callbacks.finished(code);
  };
  child.on('error', (error) => {
    callbacks.output(`${error.message}\n`);
    finish(null);
  });
  child.on('close', (code) => finish(code));
  return child;
}

export function stopSetup(child: ChildProcess): void {
  killTree(child);
}

// ------------------------------------------------------------------ safety

export interface WorktreeRisk {
  readonly uncommitted: number;
  readonly unpushed: number;
  /** The commit the folder was on when it was read; empty before its first. */
  readonly head: string;
}

/**
 * What removing this worktree would lose: changed files, and commits no remote
 * has. `ignore`: files the app put there itself, not counted.
 */
export async function worktreeRisk(
  git: GitRunner,
  path: string,
  mergedHead: string | null,
  ignore: ReadonlySet<string> = new Set(),
): Promise<WorktreeRisk> {
  const status = await git.nulFields(
    path,
    ['status', '--porcelain', '-z', '--untracked-files=normal'],
    {
      noOptionalLocks: true,
    },
  );
  const uncommitted = status.filter(
    (entry) =>
      /^[ MADRCUT?!]{2} /.test(entry) && !entry.startsWith('!!') && !ignore.has(entry.slice(3)),
  ).length;
  const head = await git.run({
    cwd: path,
    args: ['rev-parse', '--verify', '--quiet', 'HEAD'],
    okCodes: [0, 1, 128],
  });
  const headSha = head.stdout.toString('utf8').trim();
  if (head.code !== 0 || headSha === '') return { uncommitted, unpushed: 0, head: '' };
  if (mergedHead !== null) {
    if (headSha === mergedHead) return { uncommitted, unpushed: 0, head: headSha };
    const ancestor = await git.run({
      cwd: path,
      args: ['merge-base', '--is-ancestor', headSha, mergedHead],
      okCodes: [0, 1, 128],
    });
    if (ancestor.code === 0) return { uncommitted, unpushed: 0, head: headSha };
  }
  // Commits no remote and no other local branch holds would be lost with this branch.
  const own = await git.run({
    cwd: path,
    args: ['symbolic-ref', '--quiet', '--short', 'HEAD'],
    okCodes: [0, 1, 128],
  });
  const branch = own.code === 0 ? own.stdout.toString('utf8').trim() : '';
  const count = await git.text(path, [
    'rev-list',
    '--count',
    'HEAD',
    '--not',
    ...(branch === '' ? [] : [`--exclude=${branch}`]),
    '--branches',
    '--remotes',
  ]);
  return { uncommitted, unpushed: Number(count.trim()) || 0, head: headSha };
}

/** Whether a folder is a worktree to work in: git's pointer to its repository is there. */
export function isWorktree(path: string): boolean {
  return existsSync(join(path, '.git'));
}

/**
 * Makes git forget a worktree whose folder is not there any more. Deletes only git's own notes
 * on that one worktree (`.git/worktrees/<name>`): no folder, no branch, and no other worktree's
 * notes, as a `prune` would (one on a drive that is not plugged in now stays known). Asked
 * without force: were the folder there and changed, git itself refuses.
 */
export async function forgetWorktree(
  git: GitRunner,
  mainRoot: string,
  path: string,
): Promise<boolean> {
  if (existsSync(path)) return false;
  const done = await git.run({
    cwd: mainRoot,
    args: ['worktree', 'remove', '--', path],
    okCodes: [0, 128],
  });
  return done.code === 0;
}

/**
 * Whether a worktree's checkout ever finished: git writes its index at the
 * end. A spare stopped before that was never anyone's to work in.
 */
export function checkedOut(path: string): boolean {
  try {
    const pointer = readFileSync(join(path, '.git'), 'utf8');
    const gitDir = /^gitdir:\s*(.+?)\s*$/m.exec(pointer)?.[1];
    if (gitDir === undefined) return existsSync(join(path, '.git', 'index'));
    return existsSync(join(resolve(path, gitDir), 'index'));
  } catch {
    return false;
  }
}

/** The main checkout a worktree belongs to. */
export async function mainRootOf(git: GitRunner, path: string): Promise<string | null> {
  const output = await git.run({
    cwd: path,
    args: ['worktree', 'list', '--porcelain', '-z'],
    okCodes: [0, 128],
  });
  if (output.code !== 0) return null;
  const first = parseWorktreeList(output.stdout.toString('utf8'))[0];
  return first ? resolve(first.path) : null;
}

export async function removeWorktree(
  git: GitRunner,
  store: WorktreeStore,
  path: string,
  options: {
    force: boolean;
    deleteBranch: 'ifMerged' | 'always' | 'never';
    mergedHead: string | null;
  },
): Promise<RemoveWorktreeResult> {
  const record = store.find(path);
  const exists = existsSync(path);
  const mainRoot = record?.repoRoot ?? (exists ? await mainRootOf(git, path) : null);
  if (mainRoot === null) {
    throw new RpcError('git.not_repository', 'This folder is not a worktree the app knows', {
      path,
    });
  }
  if (samePath(mainRoot, path)) {
    throw new RpcError(
      'git.invalid_argument',
      'The main checkout cannot be removed as a worktree',
      { path },
    );
  }
  let branch = record?.branch ?? null;
  if (exists) {
    const listed = parseWorktreeList(
      await git.text(mainRoot, ['worktree', 'list', '--porcelain', '-z']),
    ).find((worktree) => samePath(worktree.path, path));
    if (listed === undefined && record === null) {
      throw new RpcError('git.not_repository', 'This folder is not a worktree of the repository', {
        path,
      });
    }
    branch = listed?.branch ?? branch;
    if (!options.force) {
      const risk = await worktreeRisk(git, path, options.mergedHead);
      if (risk.uncommitted > 0 || risk.unpushed > 0) {
        const { uncommitted, unpushed } = risk;
        throw new RpcError('git.worktree_unsafe', 'Removing this worktree would lose work', {
          uncommitted,
          unpushed,
        });
      }
    }
    const removal = await git.run({
      cwd: mainRoot,
      args: ['worktree', 'remove', ...(options.force ? ['--force'] : []), '--', path],
      okCodes: [0, 128],
      timeoutMs: 120_000,
    });
    if (removal.code !== 0) {
      if (!options.force && /contains modified or untracked files|is dirty/i.test(removal.stderr)) {
        throw new RpcError('git.worktree_unsafe', 'Removing this worktree would lose work', {
          uncommitted: 1,
          unpushed: 0,
        });
      }
      // Paths too long or files held open: delete the folder ourselves, then let git forget it.
      await rm(path, { recursive: true, force: true, maxRetries: 3 });
      await git.run({ cwd: mainRoot, args: ['worktree', 'prune'] });
      if (existsSync(path)) {
        throw new RpcError(
          'git.failed',
          'The worktree folder could not be removed (a file may be in use)',
          {
            path,
            stderr: removal.stderr.slice(-2000),
          },
        );
      }
    }
  } else {
    await git.run({ cwd: mainRoot, args: ['worktree', 'prune'] });
  }
  store.remove(path);

  let branchDeleted = false;
  let branchKept: RemoveWorktreeResult['branchKept'] = null;
  if (branch !== null) {
    if (options.deleteBranch === 'never') branchKept = 'notAsked';
    else {
      const flag = options.deleteBranch === 'always' ? '-D' : '-d';
      const output = await git.run({
        cwd: mainRoot,
        args: ['branch', flag, '--', branch],
        okCodes: [0, 1],
      });
      if (output.code === 0) branchDeleted = true;
      else
        branchKept = /checked out|used by worktree/i.test(output.stderr)
          ? 'checkedOut'
          : 'unmerged';
    }
  }
  return { removed: true, branchDeleted, branchKept };
}

/**
 * Removes a thread's worktree when nothing would be lost with it. The folder leaves whole or
 * stays whole: `setAside` moves it out of the way in one step (null when something works in it),
 * and only then git forgets it. Deleted at the end, by the caller: the folder that was moved
 * (`aside`). Deleted here: git's notes on this worktree, and its branch, only when the branch is
 * still the one looked at, at the commit looked at; after a merge (`mergedHead`) whatever its
 * commits are called there, otherwise as `git branch -d` does, which keeps one that is not merged.
 */
export async function cleanupWorktree(
  git: GitRunner,
  store: WorktreeStore,
  path: string,
  policy: 'whenSafe' | 'never',
  mergedHead: string | null,
  folders: {
    readonly setAside: (path: string) => string | null;
    readonly putBack: (aside: string, path: string) => boolean;
    readonly drop: (aside: string) => void;
  },
  /** Every uncommitted file is one the project folder has too, as it is here (`brought.ts`). */
  onlyBrought = false,
): Promise<CleanupResult> {
  if (policy === 'never') return { removed: false, reason: 'policyOff', branchDeleted: false };
  const record = store.find(path);
  if (record === null) return { removed: false, reason: 'notManaged', branchDeleted: false };
  if (!existsSync(path)) {
    await forgetWorktree(git, record.repoRoot, path);
    store.remove(path);
    return { removed: false, reason: 'missing', branchDeleted: false };
  }
  const branch = await currentBranch(git, path);
  const risk = await worktreeRisk(git, path, mergedHead);
  if ((risk.uncommitted > 0 && !onlyBrought) || risk.unpushed > 0)
    return { removed: false, reason: 'unsafe', branchDeleted: false };
  const aside = folders.setAside(path);
  if (aside === null) return { removed: false, reason: 'inUse', branchDeleted: false };
  if (!(await forgetWorktree(git, record.repoRoot, path))) {
    // Git keeps it (the person locked it): the folder goes back to its place, as it was.
    if (folders.putBack(aside, path))
      return { removed: false, reason: 'unsafe', branchDeleted: false };
  }
  folders.drop(aside);
  store.remove(path);
  if (branch === null) return { removed: true, reason: null, branchDeleted: false };
  const tip = await git.run({
    cwd: record.repoRoot,
    args: ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`],
    okCodes: [0, 1, 128],
  });
  if (tip.stdout.toString('utf8').trim() !== risk.head)
    return { removed: true, reason: null, branchDeleted: false, branch };
  const deleted = await git.run({
    cwd: record.repoRoot,
    args: ['branch', mergedHead !== null ? '-D' : '-d', '--', branch],
    okCodes: [0, 1],
  });
  return { removed: true, reason: null, branchDeleted: deleted.code === 0, branch };
}

// --------------------------------------------------------------- disk use

export async function folderBytes(path: string): Promise<number> {
  let total = 0;
  const stack = [path];
  while (stack.length > 0) {
    const current = stack.pop() ?? '';
    let dir: Awaited<ReturnType<typeof opendir>>;
    try {
      dir = await opendir(current);
    } catch {
      continue;
    }
    for await (const entry of dir) {
      const full = join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += (await lstat(full)).size;
        } catch {
          // Gone meanwhile.
        }
      }
    }
  }
  return total;
}

export async function worktreeUsage(
  store: WorktreeStore,
  mainRoot: string,
): Promise<WorktreeUsage> {
  const worktrees: { path: string; bytes: number }[] = [];
  for (const record of store.all()) {
    if (!samePath(record.repoRoot, mainRoot) || !existsSync(record.path)) continue;
    worktrees.push({ path: record.path, bytes: await folderBytes(record.path) });
  }
  return { totalBytes: worktrees.reduce((sum, item) => sum + item.bytes, 0), worktrees };
}
