/**
 * The small pictures of what was attached in this window, by where each file is. The message box
 * makes one to draw its tile; the sent message draws the same tile, and asks here first, so the
 * picture is there in the same moment the message is, not after the file has been read again.
 */
export interface KeptTile {
  /** A small `data:` picture. */
  readonly src: string;
  /** A clip's length, as a player writes it. */
  readonly length: string | null;
}

const kept = new Map<string, KeptTile>();
const KEPT_MAX = 60;

export function keepTile(path: string, tile: KeptTile): void {
  kept.delete(path);
  kept.set(path, tile);
  const oldest = kept.keys().next();
  if (kept.size > KEPT_MAX && oldest.done !== true) kept.delete(oldest.value);
}

export function keptTile(path: string): KeptTile | null {
  return kept.get(path) ?? null;
}
