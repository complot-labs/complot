import type { Item, ItemOp } from '../../../shared/sessions';
import type { LiveTextStore } from '../thread/live';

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

const hasInk = (text: string): boolean => /\S/.test(text);
/** An item being written is among the last ones: this many are looked at before the list is indexed. */
const NEAR_END = 8;

/**
 * The host's changes applied the way the thread draws them: text that only grows is kept
 * beside the list (`live`), by item, and the list keeps its identity, so a growing answer
 * draws one row and nothing that reads the list. The list changes when an item comes or is
 * replaced, and when an item with nothing to show gets its first words (they give it a row);
 * a list that changes takes every text kept beside it, so a new list is always exact.
 */
export function mergeItemOps(
  items: readonly Item[],
  ops: readonly ItemOp[],
  live: LiveTextStore,
): readonly Item[] {
  if (ops.length === 0) return items;
  let next: Item[] | null = null;
  let index: Map<string, number> | null = null;
  const placeOf = (id: string): number | undefined => {
    const list = next ?? items;
    if (index === null) {
      const from = Math.max(0, list.length - NEAR_END);
      for (let at = list.length - 1; at >= from; at--) if (list[at]?.id === id) return at;
      index = new Map();
      for (let at = 0; at < list.length; at++) index.set((list[at] as Item).id, at);
    }
    return index.get(id);
  };
  for (const op of ops) {
    if (op.op === 'append') {
      const at = placeOf(op.id);
      const item = at === undefined ? undefined : (next ?? items)[at];
      if (at === undefined || item === undefined) continue;
      if (item.kind !== 'text' && item.kind !== 'reasoning') continue;
      const text = (live.read(op.id) ?? item.text) + op.text;
      if (hasInk(item.text) || !hasInk(text)) {
        live.set(op.id, text);
        continue;
      }
      next ??= [...items];
      next[at] = { ...item, text };
      live.drop(op.id);
      continue;
    }
    live.drop(op.item.id);
    const at = placeOf(op.item.id);
    if (at !== undefined) {
      next ??= [...items];
      next[at] = op.item;
      continue;
    }
    // A replacement of an item older than what is loaded is not ours to show.
    const first = (next ?? items)[0];
    if (op.op === 'replace' && first !== undefined && op.item.seq < first.seq) continue;
    next ??= [...items];
    (index as Map<string, number> | null)?.set(op.item.id, next.length);
    next.push(op.item);
  }
  if (next === null) return items;
  for (const id of live.ids()) {
    const at = placeOf(id);
    const item = at === undefined ? undefined : next[at];
    const text = live.read(id);
    if (at === undefined || item === undefined || text === undefined) continue;
    if (item.kind === 'text' || item.kind === 'reasoning') next[at] = { ...item, text };
  }
  live.clear();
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
