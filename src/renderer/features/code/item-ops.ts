import type { Item, ItemOp } from '../../../shared/sessions';

/**
 * A list of items with the host's changes applied, as a new list. An append
 * grows a text or a reasoning item; a put adds or replaces; a replacement of
 * an item older than what is loaded is left out.
 */
export function applyItemOps(items: readonly Item[], ops: readonly ItemOp[]): readonly Item[] {
  if (ops.length === 0) return items;
  const next = [...items];
  const index = new Map<string, number>();
  next.forEach((item, at) => {
    index.set(item.id, at);
  });
  for (const op of ops) {
    if (op.op === 'append') {
      const at = index.get(op.id);
      const item = at === undefined ? undefined : next[at];
      if (at === undefined || item === undefined) continue;
      if (item.kind === 'text' || item.kind === 'reasoning') {
        next[at] = { ...item, text: item.text + op.text };
      }
      continue;
    }
    const at = index.get(op.item.id);
    if (at !== undefined) {
      next[at] = op.item;
      continue;
    }
    // A replacement of an item older than what is loaded is not ours to show.
    const first = next[0];
    if (op.op === 'replace' && first !== undefined && op.item.seq < first.seq) continue;
    index.set(op.item.id, next.length);
    next.push(op.item);
  }
  return next;
}

/** What a turn changed, as measured between its two snapshots. */
export interface MeasuredChanges {
  readonly files: number;
  readonly added: number;
  readonly removed: number;
}

const measuredCache = new WeakMap<
  Item,
  { readonly totals: MeasuredChanges; readonly item: Item }
>();

/**
 * The same items, where the line that closes a turn counts what really changed
 * on disk during it (measured between the turn's two snapshots) instead of what
 * the tool reported editing: a file written by a command counts, an edit that
 * was undone does not. Turns with no measure keep the tool's count. Items that
 * do not change keep their identity.
 */
export function withMeasuredChanges(
  items: readonly Item[],
  measured: ReadonlyMap<string, MeasuredChanges>,
): readonly Item[] {
  if (measured.size === 0) return items;
  let changed = false;
  const next = items.map((item) => {
    if (item.kind !== 'turnEnd' || item.turnId === null) return item;
    const totals = measured.get(item.turnId);
    if (totals === undefined) return item;
    const { summary } = item;
    if (
      summary.filesChanged === totals.files &&
      summary.added === totals.added &&
      summary.removed === totals.removed
    ) {
      return item;
    }
    changed = true;
    const kept = measuredCache.get(item);
    if (
      kept !== undefined &&
      kept.totals.files === totals.files &&
      kept.totals.added === totals.added &&
      kept.totals.removed === totals.removed
    ) {
      return kept.item;
    }
    const replaced: Item = {
      ...item,
      summary: {
        ...summary,
        filesChanged: totals.files,
        added: totals.added,
        removed: totals.removed,
      },
    };
    measuredCache.set(item, { totals, item: replaced });
    return replaced;
  });
  return changed ? next : items;
}
