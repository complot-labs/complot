import { lstat, open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  DiffFile,
  DiffScope,
  DiffSummary,
  FileContent,
  FileDiff,
  FileStatus,
} from '../../shared/git';
import { mediaKindOf, mediaMime } from '../../shared/media';
import { RpcError } from '../../shared/rpc/errors';
import { parsePatch, parseRawNumstat } from './parse';
import type { RepoPaths } from './repo';
import type { GitRunner } from './runner';
import { captureWorkingTree, snapshotTree } from './snapshots';
import { countUntracked } from './status';

/** Patches above this size are not parsed unless asked (`force`). */
export const PATCH_SOFT_CAP = 1024 * 1024;
const PATCH_HARD_CAP = 32 * 1024 * 1024;
const CONTENT_SOFT_CAP = 2 * 1024 * 1024;
const CONTENT_HARD_CAP = 32 * 1024 * 1024;
/** A picture larger than this is not drawn among the changes: it is a line. */
const PICTURE_CAP = 10 * 1024 * 1024;

const DIFF_FLAGS = [
  '--no-ext-diff',
  '--no-color',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--no-relative',
];

/** How a scope maps onto `git diff` arguments. */
export interface ResolvedScope {
  /** Revisions / flags placed before `--`. */
  readonly revs: readonly string[];
  readonly from: string | null;
  readonly to: string | null;
  /** Untracked files are part of this scope and listed separately. */
  readonly untracked: boolean;
}

export interface DiffContext {
  readonly git: GitRunner;
  readonly paths: RepoPaths;
  readonly tempDir: string;
  /** The ref a branch is compared with when the scope does not name one. */
  readonly branchBase: () => Promise<string | null>;
}

const emptyTrees = new Map<string, string>();

export async function emptyTree(git: GitRunner, root: string): Promise<string> {
  const cached = emptyTrees.get(root);
  if (cached) return cached;
  const tree = (
    await git.text(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })
  ).trim();
  emptyTrees.set(root, tree);
  return tree;
}

async function revParse(git: GitRunner, root: string, rev: string): Promise<string | null> {
  const output = await git.run({
    cwd: root,
    args: ['rev-parse', '--verify', '--quiet', '--end-of-options', rev],
    okCodes: [0, 1, 128],
  });
  const value = output.stdout.toString('utf8').trim();
  return output.code === 0 && value !== '' ? value : null;
}

async function requireRev(git: GitRunner, root: string, rev: string): Promise<string> {
  const value = await revParse(git, root, `${rev}^{commit}`);
  if (value === null)
    throw new RpcError('git.branch_not_found', 'The revision does not exist', { ref: rev });
  return value;
}

export async function resolveScope(context: DiffContext, scope: DiffScope): Promise<ResolvedScope> {
  const { git, paths } = context;
  const root = paths.root;
  const head = await revParse(git, root, 'HEAD^{commit}');
  switch (scope.kind) {
    case 'uncommitted': {
      const base = head ?? (await emptyTree(git, root));
      return { revs: [base], from: base, to: null, untracked: true };
    }
    case 'staged':
      return {
        revs: ['--cached', ...(head ? [head] : [])],
        from: head,
        to: null,
        untracked: false,
      };
    case 'unstaged':
      return { revs: [], from: null, to: null, untracked: true };
    case 'branch': {
      if (head === null)
        return {
          revs: [await emptyTree(git, root), await emptyTree(git, root)],
          from: null,
          to: null,
          untracked: false,
        };
      const baseName = scope.base ?? (await context.branchBase());
      if (baseName === null) {
        throw new RpcError(
          'git.branch_not_found',
          'This branch has no base branch to compare with',
        );
      }
      const base = await requireRev(git, root, baseName);
      const mergeBase = (await git.text(root, ['merge-base', base, head])).trim();
      return { revs: [mergeBase, head], from: mergeBase, to: head, untracked: false };
    }
    case 'commit': {
      const commit = await requireRev(git, root, scope.ref);
      const parent = (await revParse(git, root, `${commit}^1`)) ?? (await emptyTree(git, root));
      return { revs: [parent, commit], from: parent, to: commit, untracked: false };
    }
    case 'range': {
      const from = await requireRev(git, root, scope.from);
      const to = await requireRev(git, root, scope.to);
      return { revs: [from, to], from, to, untracked: false };
    }
    case 'snapshots': {
      const from = await snapshotTree(git, root, scope.from);
      const to =
        scope.to === null
          ? (await captureWorkingTree(git, paths, context.tempDir)).tree
          : await snapshotTree(git, root, scope.to);
      return { revs: [from, to], from, to, untracked: false };
    }
  }
}

export async function diffSummary(context: DiffContext, scope: DiffScope): Promise<DiffSummary> {
  const { git, paths } = context;
  const resolved = await resolveScope(context, scope);
  const [text, untracked] = await Promise.all([
    git.text(
      paths.root,
      ['diff', '--raw', '--numstat', '-z', '--find-renames', ...DIFF_FLAGS, ...resolved.revs, '--'],
      {
        noOptionalLocks: true,
        timeoutMs: 120_000,
      },
    ),
    resolved.untracked
      ? git.nulFields(paths.root, ['ls-files', '--others', '--exclude-standard', '-z'], {
          noOptionalLocks: true,
        })
      : Promise.resolve([] as string[]),
  ]);
  const { raw, numstat } = parseRawNumstat(text);
  const counts = new Map(numstat.map((entry) => [entry.path, entry]));
  const files: DiffFile[] = raw.map((entry) => {
    const count = counts.get(entry.path);
    return {
      path: entry.path,
      oldPath: entry.oldPath,
      status: entry.status,
      added: count?.added ?? null,
      removed: count?.removed ?? null,
      binary: count?.binary ?? false,
    };
  });
  if (untracked.length > 0) {
    const counted = await countUntracked(paths.root, untracked);
    for (const path of untracked) {
      const count = counted.get(path);
      files.push({
        path,
        oldPath: null,
        status: 'added',
        added: count?.added ?? null,
        removed: 0,
        binary: count?.binary ?? false,
      });
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  let added = 0;
  let removed = 0;
  for (const file of files) {
    added += file.added ?? 0;
    removed += file.removed ?? 0;
  }
  return {
    root: paths.root,
    scope,
    from: resolved.from,
    to: resolved.to,
    files,
    totals: { files: files.length, added, removed },
  };
}

export interface FileDiffOptions {
  readonly force: boolean;
  readonly context: number;
  readonly ignoreWhitespace: boolean;
}

export async function fileDiff(
  context: DiffContext,
  scope: DiffScope,
  path: string,
  options: FileDiffOptions,
): Promise<FileDiff> {
  const { git, paths } = context;
  const resolved = await resolveScope(context, scope);
  const flags = [
    ...DIFF_FLAGS,
    `-U${options.context}`,
    '--find-renames',
    ...(options.ignoreWhitespace ? ['--ignore-all-space'] : []),
  ];
  // Rename detection needs both sides in the pathspec: find the old path first.
  const summary = await git.text(
    paths.root,
    ['diff', '--raw', '-z', '--find-renames', ...DIFF_FLAGS, ...resolved.revs, '--'],
    { noOptionalLocks: true, timeoutMs: 120_000 },
  );
  const entry = parseRawNumstat(summary).raw.find((item) => item.path === path);
  let status: FileStatus = entry?.status ?? 'modified';
  let oldPath = entry?.oldPath ?? null;
  let args: string[];
  let okCodes: number[] = [0];
  if (entry === undefined && resolved.untracked && (await isUntracked(git, paths.root, path))) {
    status = 'added';
    oldPath = null;
    args = ['diff', '--no-index', ...flags, '--', nullDevice(), path];
    okCodes = [0, 1];
  } else {
    args = [
      'diff',
      ...flags,
      ...resolved.revs,
      '--',
      `:(literal)${path}`,
      ...(oldPath ? [`:(literal)${oldPath}`] : []),
    ];
  }
  const output = await git.run({
    cwd: paths.root,
    args,
    okCodes,
    maxBytes: options.force ? PATCH_HARD_CAP : PATCH_SOFT_CAP + 1,
    noOptionalLocks: true,
    timeoutMs: 120_000,
  });
  const bytes = output.stdout.length;
  if (output.truncated) {
    return {
      path,
      oldPath,
      status,
      binary: false,
      tooLarge: true,
      bytes,
      added: 0,
      removed: 0,
      hunks: [],
    };
  }
  const parsed = parsePatch(output.stdout.toString('utf8'));
  return {
    path,
    oldPath,
    status,
    binary: parsed.binary,
    tooLarge: false,
    bytes,
    added: parsed.added,
    removed: parsed.removed,
    hunks: parsed.hunks,
  };
}

function nullDevice(): string {
  // Git for Windows understands /dev/null in `diff --no-index` as the empty side.
  return '/dev/null';
}

async function isUntracked(git: GitRunner, root: string, path: string): Promise<boolean> {
  const fields = await git.nulFields(
    root,
    ['ls-files', '--others', '--exclude-standard', '-z', '--', `:(literal)${path}`],
    {
      noOptionalLocks: true,
    },
  );
  return fields.includes(path);
}

/** The raw text of a file at a ref (`null`: the working tree). */
export async function fileContent(
  git: GitRunner,
  root: string,
  ref: string | null,
  path: string,
  force: boolean,
): Promise<FileContent> {
  const cap = force ? CONTENT_HARD_CAP : CONTENT_SOFT_CAP;
  if (ref === null) {
    const file = join(root, path);
    let size: number;
    try {
      const info = await stat(file);
      if (!info.isFile()) return missing(path, ref);
      size = info.size;
    } catch {
      return missing(path, ref);
    }
    if (size > cap)
      return { path, ref, exists: true, binary: false, tooLarge: true, bytes: size, text: null };
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(size);
      await handle.read(buffer, 0, size, 0);
      return decoded(path, ref, buffer);
    } finally {
      await handle.close();
    }
  }
  const spec = `${ref}:${path}`;
  const sizeOutput = await git.run({
    cwd: root,
    args: ['cat-file', '-s', spec],
    okCodes: [0, 128],
  });
  if (sizeOutput.code !== 0) return missing(path, ref);
  const size = Number(sizeOutput.stdout.toString('utf8').trim());
  if (size > cap)
    return { path, ref, exists: true, binary: false, tooLarge: true, bytes: size, text: null };
  const output = await git.run({ cwd: root, args: ['cat-file', 'blob', spec], maxBytes: cap + 1 });
  return decoded(path, ref, output.stdout);
}

/** A picture at a ref (`null`: the working tree) as a `data:` URL; `null` when it cannot be drawn. */
export async function pictureAt(
  git: GitRunner,
  root: string,
  ref: string | null,
  path: string,
): Promise<{ dataUrl: string } | null> {
  const mime = mediaKindOf(path) === 'image' ? mediaMime(path) : null;
  if (mime === null) return null;
  const drawn = (bytes: Buffer) => ({ dataUrl: `data:${mime};base64,${bytes.toString('base64')}` });
  if (ref === null) {
    const file = join(root, path);
    // A link is not followed: it may lead out of the folder.
    const info = await lstat(file).catch(() => null);
    if (info === null || !info.isFile() || info.size > PICTURE_CAP) return null;
    const bytes = await readFile(file).catch(() => null);
    return bytes === null ? null : drawn(bytes);
  }
  const output = await git.run({
    cwd: root,
    args: ['cat-file', 'blob', `${ref}:${path}`],
    okCodes: [0, 128],
    maxBytes: PICTURE_CAP + 1,
  });
  return output.code !== 0 || output.truncated || output.stdout.length > PICTURE_CAP
    ? null
    : drawn(output.stdout);
}

function missing(path: string, ref: string | null): FileContent {
  return { path, ref, exists: false, binary: false, tooLarge: false, bytes: 0, text: null };
}

function decoded(path: string, ref: string | null, buffer: Buffer): FileContent {
  const binary = buffer.subarray(0, 8000).includes(0);
  return {
    path,
    ref,
    exists: true,
    binary,
    tooLarge: false,
    bytes: buffer.length,
    text: binary ? null : buffer.toString('utf8'),
  };
}
