import { existsSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileChange, GitOperation, GitStatus, LineCounts } from '../../shared/git';
import { isOpaqueFile } from '../../shared/media';
import { letterToKind, type NumstatEntry, parseNumstat, parsePorcelainV2 } from './parse';
import type { RepoPaths } from './repo';
import type { GitRunner } from './runner';

/** Above this many entries the list is cut (the totals still count what was listed). */
export const MAX_STATUS_FILES = 5000;
/** Untracked files larger than this are not read to count lines. */
const COUNT_LIMIT_BYTES = 1024 * 1024;
/** At most this many untracked files are read to count lines. */
const COUNT_LIMIT_FILES = 400;

export async function readStatus(
  git: GitRunner,
  folder: string,
  paths: RepoPaths,
): Promise<GitStatus> {
  const { root } = paths;
  // When the read began: a change after it may be missing, so a newer read always wins.
  const startedAt = Date.now();
  const [porcelainText, unstagedText, stagedText] = await Promise.all([
    git.text(
      root,
      [
        'status',
        '--porcelain=v2',
        '-z',
        '--branch',
        '--show-stash',
        '--untracked-files=all',
        '--find-renames',
      ],
      { noOptionalLocks: true },
    ),
    git.text(root, ['diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--no-renames'], {
      noOptionalLocks: true,
    }),
    git.text(
      root,
      ['diff', '--cached', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--find-renames'],
      {
        noOptionalLocks: true,
      },
    ),
  ]);
  const porcelain = parsePorcelainV2(porcelainText);
  const unstaged = byPath(parseNumstat(unstagedText));
  const staged = byPath(parseNumstat(stagedText));

  const entries = porcelain.entries.filter((entry) => entry.kind !== 'ignored');
  const truncated = entries.length > MAX_STATUS_FILES;
  const listed = truncated ? entries.slice(0, MAX_STATUS_FILES) : entries;

  const untrackedCounts = await countUntracked(
    root,
    listed.filter((entry) => entry.kind === 'untracked').map((entry) => entry.path),
  );

  const entriesAsFiles: FileChange[] = listed.map((entry) => {
    if (entry.kind === 'untracked') {
      const counted = untrackedCounts.get(entry.path) ?? {
        added: null,
        removed: null,
        binary: false,
      };
      return {
        path: entry.path,
        oldPath: null,
        staged: null,
        unstaged: 'untracked',
        stagedLines: null,
        unstagedLines: { added: counted.added, removed: 0 },
        binary: counted.binary,
      };
    }
    if (entry.kind === 'unmerged') {
      const lines = unstaged.get(entry.path);
      return {
        path: entry.path,
        oldPath: null,
        staged: 'conflicted',
        unstaged: 'conflicted',
        stagedLines: null,
        unstagedLines: lines ? counts(lines) : null,
        binary: lines?.binary ?? false,
      };
    }
    const stagedKind = letterToKind(entry.x);
    const unstagedKind = letterToKind(entry.y);
    const stagedLines = staged.get(entry.path);
    const unstagedLines = unstaged.get(entry.path);
    return {
      path: entry.path,
      oldPath: entry.oldPath,
      staged: stagedKind,
      unstaged: unstagedKind,
      stagedLines: stagedKind && stagedLines ? counts(stagedLines) : null,
      unstagedLines: unstagedKind && unstagedLines ? counts(unstagedLines) : null,
      binary: Boolean(stagedLines?.binary || unstagedLines?.binary),
    };
  });

  const files = mergeSamePath(entriesAsFiles);
  let added = 0;
  let removed = 0;
  for (const file of files) {
    added += (file.stagedLines?.added ?? 0) + (file.unstagedLines?.added ?? 0);
    removed += (file.stagedLines?.removed ?? 0) + (file.unstagedLines?.removed ?? 0);
  }

  const conflicts = files.filter((file) => file.staged === 'conflicted').length;
  const hasUpstream = porcelain.upstream !== null;
  return {
    folder,
    root,
    branch: porcelain.head,
    head: porcelain.oid,
    detached: porcelain.head === null,
    unborn: porcelain.oid === null,
    upstream: porcelain.upstream,
    upstreamGone: hasUpstream && porcelain.ahead === null,
    ahead: porcelain.ahead ?? 0,
    behind: porcelain.behind ?? 0,
    files,
    totals: { files: files.length, added, removed },
    conflicts,
    operation: readOperation(paths.gitDir),
    stashes: porcelain.stashes,
    updatedAt: startedAt,
    truncated,
  };
}

/**
 * A path can appear twice: removed from the index but still on disk shows as a
 * staged deletion and as untracked. One entry carries both sides.
 */
function mergeSamePath(files: readonly FileChange[]): FileChange[] {
  const at = new Map<string, number>();
  const merged: FileChange[] = [];
  for (const file of files) {
    const index = at.get(file.path);
    const first = index === undefined ? undefined : merged[index];
    if (index === undefined || first === undefined) {
      at.set(file.path, merged.length);
      merged.push(file);
      continue;
    }
    merged[index] = {
      ...first,
      oldPath: first.oldPath ?? file.oldPath,
      staged: first.staged ?? file.staged,
      unstaged: first.unstaged ?? file.unstaged,
      stagedLines: first.stagedLines ?? file.stagedLines,
      unstagedLines: first.unstagedLines ?? file.unstagedLines,
      binary: first.binary || file.binary,
    };
  }
  return merged;
}

function byPath(entries: readonly NumstatEntry[]): Map<string, NumstatEntry> {
  return new Map(entries.map((entry) => [entry.path, entry]));
}

function counts(entry: NumstatEntry): LineCounts {
  return { added: entry.added, removed: entry.removed };
}

export function readOperation(gitDir: string): GitOperation | null {
  if (existsSync(join(gitDir, 'rebase-merge')) || existsSync(join(gitDir, 'rebase-apply')))
    return 'rebase';
  if (existsSync(join(gitDir, 'MERGE_HEAD'))) return 'merge';
  if (existsSync(join(gitDir, 'CHERRY_PICK_HEAD'))) return 'cherryPick';
  if (existsSync(join(gitDir, 'REVERT_HEAD'))) return 'revert';
  if (existsSync(join(gitDir, 'BISECT_LOG'))) return 'bisect';
  return null;
}

interface Counted {
  readonly added: number | null;
  readonly removed: number | null;
  readonly binary: boolean;
}

/** Counts lines of untracked files: small text files only, a bounded number, a few at a time. */
export async function countUntracked(
  root: string,
  paths: readonly string[],
): Promise<Map<string, Counted>> {
  const result = new Map<string, Counted>();
  const queue = paths.slice(0, COUNT_LIMIT_FILES);
  const workers = Array.from({ length: Math.min(8, queue.length) }, async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      result.set(path, await countFile(join(root, path)));
    }
  });
  await Promise.all(workers);
  return result;
}

async function countFile(file: string): Promise<Counted> {
  if (isOpaqueFile(file)) return { added: null, removed: null, binary: true };
  try {
    const info = await stat(file);
    if (!info.isFile()) return { added: null, removed: null, binary: false };
    if (info.size === 0) return { added: 0, removed: 0, binary: false };
    if (info.size > COUNT_LIMIT_BYTES) return { added: null, removed: null, binary: false };
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(info.size);
      await handle.read(buffer, 0, info.size, 0);
      if (buffer.subarray(0, 8000).includes(0)) return { added: null, removed: null, binary: true };
      let lines = 0;
      for (const byte of buffer) if (byte === 10) lines++;
      if (buffer[buffer.length - 1] !== 10) lines++;
      return { added: lines, removed: 0, binary: false };
    } finally {
      await handle.close();
    }
  } catch {
    return { added: null, removed: null, binary: false };
  }
}
