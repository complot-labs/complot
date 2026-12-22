/**
 * The host's item changes applied to a loaded list: plainly (`applyItemOps`), or the way a
 * conversation draws them (`mergeItemOps`), with the text that only grows kept beside the list.
 * One way for a Code thread and an agent's conversation alike. Pure.
 */
import type { Item, ItemOp } from '../../../shared/sessions';
import type { LiveTextStore } from './live';

export type WrittenItem = Extract<Item, { kind: 'text' | 'reasoning' }>;

/**
 * Whether an item keeps the row it has when its text grows to `grown`. Its first words give
 * it a row, whatever this says; a reader that sorts items by their words (an agent's room
 * tells words said between steps from an answer) says no when the words cross its line, and
 * the list changes once there. `items` is the list, `at` the item's place in it.
 */
export type KeepsRow = (
  item: WrittenItem,
  grown: string,
  items: readonly Item[],
  at: number,
) => boolean;

/** Where an item of `seq` goes: after every item that is not newer. */
function placeFor(list: readonly Item[], seq: number): number {
  let at = list.length;
  while (at > 0 && (list[at - 1] as Item).seq > seq) at--;
  return at;
}

/**
 * Puts an item in the place of the one with its id. A message the window drew as it was sent has
 * a guessed place in the order: where the host put something before it, it moves behind that.
 */
function put(list: Item[], at: number, item: Item): boolean {
  if ((list[at] as Item).seq === item.seq) {
    list[at] = item;
    return false;
  }
  list.splice(at, 1);
  const place = placeFor(list, item.seq);
  list.splice(place, 0, item);
  return place !== at;
}

/**
 * A list of items with the host's changes applied, as a new list. An append
 * grows a text or a reasoning item; a put adds in the order of sequence or
 * replaces; a replacement of an item older than what is loaded is left out.
 */
export function applyItemOps(items: readonly Item[], ops: readonly ItemOp[]): readonly Item[] {
  if (ops.length === 0) return items;
  const next = [...items];
  for (const op of ops) {
    if (op.op === 'append') {
      const at = next.findLastIndex((item) => item.id === op.id);
      const item = next[at];
      if (item === undefined) continue;
      if (item.kind === 'text' || item.kind === 'reasoning') {
        next[at] = { ...item, text: item.text + op.text };
      }
      continue;
    }
    const at = next.findLastIndex((item) => item.id === op.item.id);
    if (at >= 0) {
      put(next, at, op.item);
      continue;
    }
    // A replacement of an item older than what is loaded is not ours to show.
    const first = next[0];
    if (op.op === 'replace' && first !== undefined && op.item.seq < first.seq) continue;
    next.splice(placeFor(next, op.item.seq), 0, op.item);
  }
  return next;
}

const hasInk = (text: string): boolean => /\S/.test(text);
/** An item being written is among the last ones: this many are looked at before the list is indexed. */
const NEAR_END = 8;

/**
 * The host's changes applied the way a conversation draws them: text that only grows is kept
 * beside the list (`live`), by item, and the list keeps its identity, so a growing answer
 * draws one row and nothing that reads the list. The list changes when an item comes or is
 * replaced, when an item with nothing to show gets its first words (they give it a row), and
 * when `keeps` says the grown words read as another row; a list that changes takes every text
 * kept beside it, so a new list is always exact.
 */
export function mergeItemOps(
  items: readonly Item[],
  ops: readonly ItemOp[],
  live: LiveTextStore,
  keeps?: KeepsRow,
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
      const list = next ?? items;
      const item = at === undefined ? undefined : list[at];
      if (at === undefined || item === undefined) continue;
      if (item.kind !== 'text' && item.kind !== 'reasoning') continue;
      const text = (live.read(op.id) ?? item.text) + op.text;
      const kept = hasInk(item.text) || !hasInk(text);
      if (kept && (keeps === undefined || keeps(item, text, list, at))) {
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
      if (put(next, at, op.item)) index = null;
      continue;
    }
    // A replacement of an item older than what is loaded is not ours to show.
    const first = (next ?? items)[0];
    if (op.op === 'replace' && first !== undefined && op.item.seq < first.seq) continue;
    next ??= [...items];
    const place = placeFor(next, op.item.seq);
    next.splice(place, 0, op.item);
    // An item placed before others moves them: the index is made again when next asked.
    if (place === next.length - 1) (index as Map<string, number> | null)?.set(op.item.id, place);
    else index = null;
  }
  if (next === null) return items;
  const list = next;
  for (const id of live.ids()) {
    const at = placeOf(id);
    const item = at === undefined ? undefined : list[at];
    const text = live.read(id);
    if (at === undefined || item === undefined || text === undefined) continue;
    if (item.kind === 'text' || item.kind === 'reasoning') list[at] = { ...item, text };
  }
  live.clear();
  return list;
}
