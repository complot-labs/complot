import type { ChangeKind, DiffHunk, DiffLine, FileStatus } from '../../shared/git';
import { isOpaqueFile } from '../../shared/media';

/**
 * Pure parsers for git's machine-readable output. No I/O here, so every shape
 * is covered by unit tests.
 */

// ------------------------------------------------------- status --porcelain=v2

export interface PorcelainEntry {
  readonly path: string;
  readonly oldPath: string | null;
  /** Index (staged) status letter, `.` for none. */
  readonly x: string;
  /** Worktree status letter, `.` for none. */
  readonly y: string;
  readonly kind: 'ordinary' | 'renamed' | 'unmerged' | 'untracked' | 'ignored';
}

export interface PorcelainStatus {
  readonly oid: string | null;
  readonly head: string | null;
  readonly upstream: string | null;
  /** `null` when no `branch.ab` line (no upstream, or the upstream is gone). */
  readonly ahead: number | null;
  readonly behind: number | null;
  readonly stashes: number;
  readonly entries: readonly PorcelainEntry[];
}

/** Parses `git status --porcelain=v2 -z --branch --show-stash`. */
export function parsePorcelainV2(output: string): PorcelainStatus {
  const fields = output.split('\0');
  let oid: string | null = null;
  let head: string | null = null;
  let upstream: string | null = null;
  let ahead: number | null = null;
  let behind: number | null = null;
  let stashes = 0;
  const entries: PorcelainEntry[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i] ?? '';
    if (field === '') continue;
    if (field.startsWith('# ')) {
      const [key = '', ...rest] = field.slice(2).split(' ');
      const value = rest.join(' ');
      if (key === 'branch.oid') oid = value === '(initial)' ? null : value;
      else if (key === 'branch.head') head = value === '(detached)' ? null : value;
      else if (key === 'branch.upstream') upstream = value;
      else if (key === 'branch.ab') {
        const match = /^\+(\d+) -(\d+)$/.exec(value);
        if (match) {
          ahead = Number(match[1]);
          behind = Number(match[2]);
        }
      } else if (key === 'stash') stashes = Number(value) || 0;
      continue;
    }
    const type = field[0];
    if (type === '1') {
      // 1 XY sub mH mI mW hH hI path
      const parts = splitFields(field, 9);
      const xy = parts[1] ?? '..';
      entries.push({
        path: parts[8] ?? '',
        oldPath: null,
        x: xy[0] ?? '.',
        y: xy[1] ?? '.',
        kind: 'ordinary',
      });
    } else if (type === '2') {
      // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
      const parts = splitFields(field, 10);
      const xy = parts[1] ?? '..';
      const oldPath = fields[i + 1] ?? null;
      i++;
      entries.push({
        path: parts[9] ?? '',
        oldPath,
        x: xy[0] ?? '.',
        y: xy[1] ?? '.',
        kind: 'renamed',
      });
    } else if (type === 'u') {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const parts = splitFields(field, 11);
      const xy = parts[1] ?? 'UU';
      entries.push({
        path: parts[10] ?? '',
        oldPath: null,
        x: xy[0] ?? 'U',
        y: xy[1] ?? 'U',
        kind: 'unmerged',
      });
    } else if (type === '?') {
      entries.push({ path: field.slice(2), oldPath: null, x: '?', y: '?', kind: 'untracked' });
    } else if (type === '!') {
      entries.push({ path: field.slice(2), oldPath: null, x: '!', y: '!', kind: 'ignored' });
    }
  }
  return { oid, head, upstream, ahead, behind, stashes, entries };
}

/** Splits on the first `count - 1` spaces; the last field keeps its spaces (paths). */
function splitFields(line: string, count: number): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let n = 0; n < count - 1; n++) {
    const space = line.indexOf(' ', start);
    if (space < 0) break;
    parts.push(line.slice(start, space));
    start = space + 1;
  }
  parts.push(line.slice(start));
  return parts;
}

export function letterToKind(letter: string): ChangeKind | null {
  switch (letter) {
    case 'M':
      return 'modified';
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case 'T':
      return 'typeChanged';
    case 'U':
      return 'conflicted';
    case '?':
      return 'untracked';
    default:
      return null;
  }
}

/** True for the unmerged XY pairs git documents (DD AU UD UA DU AA UU). */
export function isConflict(entry: PorcelainEntry): boolean {
  return entry.kind === 'unmerged';
}

// ---------------------------------------------------------------- numstat -z

export interface NumstatEntry {
  readonly path: string;
  readonly oldPath: string | null;
  readonly added: number | null;
  readonly removed: number | null;
  readonly binary: boolean;
}

/** Parses `git diff --numstat -z` (renames as `a\tb\t\0old\0new\0`). */
export function parseNumstat(output: string): NumstatEntry[] {
  const fields = output.split('\0');
  const entries: NumstatEntry[] = [];
  const push = (entry: NumstatEntry): void => {
    // The lines git counts in a document are not lines of anything.
    entries.push(
      isOpaqueFile(entry.path) ? { ...entry, added: null, removed: null, binary: true } : entry,
    );
  };
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i] ?? '';
    if (field === '') continue;
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(field);
    if (!match) continue;
    const binary = match[1] === '-' && match[2] === '-';
    const added = match[1] === '-' ? null : Number(match[1]);
    const removed = match[2] === '-' ? null : Number(match[2]);
    if (match[3] === '') {
      const oldPath = fields[i + 1] ?? '';
      const path = fields[i + 2] ?? '';
      i += 2;
      push({ path, oldPath, added, removed, binary });
    } else {
      push({ path: match[3] ?? '', oldPath: null, added, removed, binary });
    }
  }
  return entries;
}

// ------------------------------------------------------- diff --raw --numstat -z

export interface RawEntry {
  readonly path: string;
  readonly oldPath: string | null;
  readonly status: FileStatus;
}

/** Parses the combined output of `git diff --raw --numstat -z`. */
export function parseRawNumstat(output: string): { raw: RawEntry[]; numstat: NumstatEntry[] } {
  const fields = output.split('\0');
  const raw: RawEntry[] = [];
  const numstatFields: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i] ?? '';
    if (field === '') continue;
    if (field.startsWith(':')) {
      const letter = (field.split(' ')[4] ?? 'M')[0] ?? 'M';
      if (letter === 'R' || letter === 'C') {
        const oldPath = fields[i + 1] ?? '';
        const path = fields[i + 2] ?? '';
        i += 2;
        raw.push({ path, oldPath, status: letter === 'R' ? 'renamed' : 'copied' });
      } else {
        const path = fields[i + 1] ?? '';
        i += 1;
        raw.push({ path, oldPath: null, status: rawStatus(letter) });
      }
      continue;
    }
    numstatFields.push(field);
    if (/^(-|\d+)\t(-|\d+)\t$/.test(field)) {
      numstatFields.push(fields[i + 1] ?? '', fields[i + 2] ?? '');
      i += 2;
    }
  }
  return { raw, numstat: parseNumstat(numstatFields.join('\0')) };
}

function rawStatus(letter: string): FileStatus {
  switch (letter) {
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'T':
      return 'typeChanged';
    default:
      return 'modified';
  }
}

// ---------------------------------------------------------- unified patches

export interface ParsedPatch {
  readonly binary: boolean;
  readonly hunks: DiffHunk[];
  readonly added: number;
  readonly removed: number;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** Parses one file's unified diff (`git diff -- <path>`) into hunks with line numbers. */
export function parsePatch(text: string): ParsedPatch {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const hunks: DiffHunk[] = [];
  let binary = false;
  let added = 0;
  let removed = 0;
  let current: { hunk: Omit<DiffHunk, 'lines'>; lines: DiffLine[] } | null = null;
  let oldLine = 0;
  let newLine = 0;
  const close = (): void => {
    if (current) hunks.push({ ...current.hunk, lines: current.lines });
    current = null;
  };
  for (const line of lines) {
    const header = HUNK.exec(line);
    if (header) {
      close();
      oldLine = Number(header[1]);
      newLine = Number(header[3]);
      current = {
        hunk: {
          header: line,
          oldStart: oldLine,
          oldLines: header[2] === undefined ? 1 : Number(header[2]),
          newStart: newLine,
          newLines: header[4] === undefined ? 1 : Number(header[4]),
          section: header[5] ? header[5] : null,
        },
        lines: [],
      };
      continue;
    }
    if (current === null) {
      if (/^Binary files .* differ$/.test(line) || line === 'GIT binary patch') binary = true;
      continue;
    }
    const hunk: { hunk: Omit<DiffHunk, 'lines'>; lines: DiffLine[] } = current;
    const sign = line[0];
    const body = line.slice(1);
    if (sign === '+') {
      hunk.lines.push({
        kind: 'add',
        oldLine: null,
        newLine: newLine++,
        text: body,
        noNewline: false,
      });
      added++;
    } else if (sign === '-') {
      hunk.lines.push({
        kind: 'del',
        oldLine: oldLine++,
        newLine: null,
        text: body,
        noNewline: false,
      });
      removed++;
    } else if (sign === ' ' || line === '') {
      hunk.lines.push({
        kind: 'context',
        oldLine: oldLine++,
        newLine: newLine++,
        text: body,
        noNewline: false,
      });
    } else if (sign === '\\') {
      const last = hunk.lines.at(-1);
      if (last) hunk.lines[hunk.lines.length - 1] = { ...last, noNewline: true };
    } else if (line.startsWith('diff --git ')) {
      close();
    }
  }
  close();
  return { binary, hunks, added, removed };
}

/**
 * Extracts the file header and one hunk from a patch, ready for `git apply`.
 * Returns `null` when the hunk is not in the patch any more.
 */
export function extractHunkPatch(patch: string, header: string): string | null {
  const lines = patch.split('\n');
  const firstHunk = lines.findIndex((line) => line.startsWith('@@ '));
  if (firstHunk < 0) return null;
  const fileHeader = lines.slice(0, firstHunk);
  const start = lines.indexOf(header);
  if (start < 0) return null;
  let end = start + 1;
  while (
    end < lines.length &&
    !lines[end]?.startsWith('@@ ') &&
    !lines[end]?.startsWith('diff --git ')
  ) {
    end++;
  }
  const body = lines.slice(start, end);
  if (body.at(-1) === '') body.pop();
  return `${[...fileHeader, ...body].join('\n')}\n`;
}

// --------------------------------------------------------------- worktrees

export interface PorcelainWorktree {
  readonly path: string;
  readonly head: string | null;
  readonly branch: string | null;
  readonly bare: boolean;
  readonly detached: boolean;
  readonly locked: boolean;
  readonly prunable: boolean;
}

/** Parses `git worktree list --porcelain -z`. */
export function parseWorktreeList(output: string): PorcelainWorktree[] {
  const result: PorcelainWorktree[] = [];
  let current: {
    path: string;
    head: string | null;
    branch: string | null;
    bare: boolean;
    detached: boolean;
    locked: boolean;
    prunable: boolean;
  } | null = null;
  for (const field of output.split('\0')) {
    if (field === '') {
      if (current) result.push(current);
      current = null;
      continue;
    }
    const space = field.indexOf(' ');
    const key = space < 0 ? field : field.slice(0, space);
    const value = space < 0 ? '' : field.slice(space + 1);
    if (key === 'worktree') {
      if (current) result.push(current);
      current = {
        path: value,
        head: null,
        branch: null,
        bare: false,
        detached: false,
        locked: false,
        prunable: false,
      };
    } else if (current) {
      if (key === 'HEAD') current.head = value;
      else if (key === 'branch') current.branch = value.replace(/^refs\/heads\//, '');
      else if (key === 'bare') current.bare = true;
      else if (key === 'detached') current.detached = true;
      else if (key === 'locked') current.locked = true;
      else if (key === 'prunable') current.prunable = true;
    }
  }
  if (current) result.push(current);
  return result;
}
