/**
 * A unified diff, read for display: hunks, lines with their numbers on both
 * sides, and word-level emphasis where a removed line was rewritten into an
 * added one.
 */

export interface DiffLine {
  readonly type: 'add' | 'del' | 'ctx';
  readonly oldNo: number | null;
  readonly newNo: number | null;
  readonly text: string;
  /** Character ranges that changed inside the line: [start, end). */
  readonly marks: readonly (readonly [number, number])[];
}

export interface DiffHunk {
  /** The text after the second `@@`: usually the enclosing function. */
  readonly context: string;
  readonly lines: readonly DiffLine[];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

interface Draft {
  type: DiffLine['type'];
  oldNo: number | null;
  newNo: number | null;
  text: string;
  marks: (readonly [number, number])[];
}

export function parsePatch(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let lines: Draft[] | null = null;
  let oldNo = 0;
  let newNo = 0;
  // Lines the hunk header still promises on each side.
  let oldLeft = 0;
  let newLeft = 0;
  let placed = true;
  const close = (): void => {
    if (lines !== null) markWords(lines);
  };
  for (const raw of patch.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const head = HUNK.exec(line);
    if (head !== null) {
      close();
      oldNo = Number(head[1]);
      newNo = Number(head[3]);
      oldLeft = head[2] === undefined ? 1 : Number(head[2]);
      newLeft = head[4] === undefined ? 1 : Number(head[4]);
      // A change whose place in the file is not known (`-0,3 +0,4`): it has no numbers.
      placed = !(oldNo === 0 && newNo === 0 && oldLeft + newLeft > 0);
      lines = [];
      hunks.push({ context: head[5] ?? '', lines });
      continue;
    }
    if (lines === null) continue; // file headers before the first hunk
    const sign = line.charAt(0);
    const text = line.slice(1);
    if (sign === '+') {
      lines.push({ type: 'add', oldNo: null, newNo: placed ? newNo++ : null, text, marks: [] });
      newLeft--;
    } else if (sign === '-') {
      lines.push({ type: 'del', oldNo: placed ? oldNo++ : null, newNo: null, text, marks: [] });
      oldLeft--;
    } else if (sign === ' ' || (line === '' && oldLeft > 0 && newLeft > 0)) {
      // An unchanged empty line may have lost its leading space on the way.
      lines.push({
        type: 'ctx',
        oldNo: placed ? oldNo++ : null,
        newNo: placed ? newNo++ : null,
        text,
        marks: [],
      });
      oldLeft--;
      newLeft--;
    }
    // "\ No newline at end of file" and anything else is not a line of the file.
  }
  close();
  return hunks;
}

/** Words, runs of spaces, and single punctuation marks. */
function tokens(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}

const MAX_TOKENS = 240;

/** Ranges of `a` and `b` that are not part of their longest common token sequence. */
export function wordDiff(
  a: string,
  b: string,
): { a: (readonly [number, number])[]; b: (readonly [number, number])[] } | null {
  const left = tokens(a);
  const right = tokens(b);
  if (left.length > MAX_TOKENS || right.length > MAX_TOKENS) return null;
  const rows = left.length + 1;
  const cols = right.length + 1;
  const table = new Uint16Array(rows * cols);
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      table[i * cols + j] =
        left[i] === right[j]
          ? (table[(i + 1) * cols + j + 1] as number) + 1
          : Math.max(table[(i + 1) * cols + j] as number, table[i * cols + j + 1] as number);
    }
  }
  const common = table[0] as number;
  // Two lines with almost nothing in common are a replacement, not an edit: emphasis would only add noise.
  const meaningful = (list: string[]): number => list.filter((token) => token.trim() !== '').length;
  let shared = 0;
  const aMarks: [number, number][] = [];
  const bMarks: [number, number][] = [];
  const add = (marks: [number, number][], start: number, end: number): void => {
    const last = marks.at(-1);
    if (last !== undefined && last[1] === start) last[1] = end;
    else marks.push([start, end]);
  };
  let i = 0;
  let j = 0;
  let aAt = 0;
  let bAt = 0;
  while (i < left.length || j < right.length) {
    const l = left[i];
    const r = right[j];
    if (l !== undefined && r !== undefined && l === r) {
      if (l.trim() !== '') shared++;
      aAt += l.length;
      bAt += r.length;
      i++;
      j++;
    } else if (
      r === undefined ||
      (l !== undefined &&
        (table[(i + 1) * cols + j] as number) >= (table[i * cols + j + 1] as number))
    ) {
      const length = (l as string).length;
      add(aMarks, aAt, aAt + length);
      aAt += length;
      i++;
    } else {
      add(bMarks, bAt, bAt + r.length);
      bAt += r.length;
      j++;
    }
  }
  if (common === 0) return null;
  const size = Math.max(meaningful(left), meaningful(right));
  if (size > 0 && shared / size < 0.34) return null;
  return { a: aMarks, b: bMarks };
}

/** Pairs each run of removed lines with the added lines that follow it. */
function markWords(lines: Draft[]): void {
  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.type !== 'del') {
      index++;
      continue;
    }
    const delStart = index;
    while (lines[index]?.type === 'del') index++;
    const addStart = index;
    while (lines[index]?.type === 'add') index++;
    const pairs = Math.min(addStart - delStart, index - addStart);
    for (let pair = 0; pair < pairs; pair++) {
      const removed = lines[delStart + pair] as Draft;
      const added = lines[addStart + pair] as Draft;
      const marks = wordDiff(removed.text, added.text);
      if (marks === null) continue;
      removed.marks = marks.a;
      added.marks = marks.b;
    }
  }
}

/** The digits the widest line number needs. */
export function numberWidth(hunks: readonly DiffHunk[]): number {
  let max = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) max = Math.max(max, line.oldNo ?? 0, line.newNo ?? 0);
  }
  return String(max).length;
}
