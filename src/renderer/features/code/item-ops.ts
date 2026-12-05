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
