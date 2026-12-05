/**
 * A bounded line diff for showing an edit: counts of added and removed lines
 * and a unified patch. Large inputs fall back to counting without a patch, so
 * one huge file can never stall the host.
 */

export interface LineDiff {
  readonly added: number;
  readonly removed: number;
  /** Unified diff, or `null` when the input was too large to diff in full. */
  readonly patch: string | null;
}

const MAX_CELLS = 4_000_000;
const MAX_PATCH = 64 * 1024;
const CONTEXT = 3;

function lines(text: string): string[] {
  if (text === '') return [];
  const out = text.replace(/\r\n/g, '\n').split('\n');
  if (out.at(-1) === '') out.pop();
  return out;
}

/** Counts lines present on one side and not the other, as a multiset. */
function roughCounts(before: readonly string[], after: readonly string[]): LineDiff {
  const counts = new Map<string, number>();
  for (const line of before) counts.set(line, (counts.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of after) {
    const left = counts.get(line) ?? 0;
    if (left > 0) counts.set(line, left - 1);
    else added++;
  }
  let removed = 0;
  for (const left of counts.values()) removed += left;
  return { added, removed, patch: null };
}

type Op = { readonly kind: ' ' | '-' | '+'; readonly text: string };

function operations(before: readonly string[], after: readonly string[]): Op[] | null {
  // Trim the common head and tail; diff only the middle.
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  const a = before.slice(head, before.length - tail);
  const b = after.slice(head, after.length - tail);
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS) return null;
  // Longest common subsequence table, one row per line of `a`.
  const table: Uint32Array[] = [];
  for (let i = 0; i <= n; i++) table.push(new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = table[i] as Uint32Array;
    const below = table[i + 1] as Uint32Array;
    for (let j = m - 1; j >= 0; j--) {
      row[j] =
        a[i] === b[j]
          ? (below[j + 1] as number) + 1
          : Math.max(below[j] as number, row[j + 1] as number);
    }
  }
  const ops: Op[] = before.slice(0, head).map((text) => ({ kind: ' ', text }));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push({ kind: ' ', text: a[i] as string });
      i++;
      j++;
    } else if (
      i < n &&
      (j >= m ||
        ((table[i + 1] as Uint32Array)[j] as number) >=
          ((table[i] as Uint32Array)[j + 1] as number))
    ) {
      // Removed lines come before the lines that replace them.
      ops.push({ kind: '-', text: a[i] as string });
      i++;
    } else {
      ops.push({ kind: '+', text: b[j] as string });
      j++;
    }
  }
  for (const text of before.slice(before.length - tail)) ops.push({ kind: ' ', text });
  return ops;
}

function unified(path: string, ops: readonly Op[], isNew: boolean): string {
  const out: string[] = [`--- ${isNew ? '/dev/null' : `a/${path}`}`, `+++ b/${path}`];
  const changed = ops.map((op, index) => (op.kind === ' ' ? -1 : index)).filter((at) => at >= 0);
  let at = 0;
  while (at < changed.length) {
    const first = changed[at] as number;
    let last = first;
    while (at + 1 < changed.length && (changed[at + 1] as number) - last <= CONTEXT * 2) {
      at++;
      last = changed[at] as number;
    }
    at++;
    const start = Math.max(0, first - CONTEXT);
    const end = Math.min(ops.length, last + CONTEXT + 1);
    let oldStart = 1;
    let newStart = 1;
    for (const op of ops.slice(0, start)) {
      if (op.kind !== '+') oldStart++;
      if (op.kind !== '-') newStart++;
    }
    const hunk = ops.slice(start, end);
    const oldCount = hunk.filter((op) => op.kind !== '+').length;
    const newCount = hunk.filter((op) => op.kind !== '-').length;
    out.push(
      `@@ -${oldCount === 0 ? oldStart - 1 : oldStart},${oldCount} +${newCount === 0 ? newStart - 1 : newStart},${newCount} @@`,
    );
    for (const op of hunk) out.push(`${op.kind}${op.text}`);
  }
  return out.join('\n');
}

export function lineDiff(path: string, oldText: string | null, newText: string): LineDiff {
  const before = lines(oldText ?? '');
  const after = lines(newText);
  const ops = operations(before, after);
  if (ops === null) return roughCounts(before, after);
  const added = ops.filter((op) => op.kind === '+').length;
  const removed = ops.filter((op) => op.kind === '-').length;
  if (added === 0 && removed === 0) return { added, removed, patch: null };
  const patch = unified(path, ops, oldText === null || oldText === undefined);
  return { added, removed, patch: patch.length > MAX_PATCH ? null : patch };
}
