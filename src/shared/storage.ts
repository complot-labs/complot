/**
 * What main and the window say to each other when the host cannot open the app's database: the
 * host then runs nothing else, and the person chooses what to do (`src/host/storage/`).
 */

/** A copy of the database, made by the app. */
export interface DatabaseCopy {
  /** Its file name inside the copies folder; also how a restore names it. */
  readonly name: string;
  /** When it was made. */
  readonly at: number;
}

export interface StorageFault {
  /**
   * `damaged`: the file cannot be read. `update`: this version's changes to it failed.
   * `full`: the disk has no room. `stopped`: the host itself stopped again and again.
   */
  readonly kind: 'damaged' | 'update' | 'full' | 'stopped';
  /** The copies that can be put back, newest first. */
  readonly copies: readonly DatabaseCopy[];
  /** Why the last restore did not happen: that copy cannot be read either, or it had no room. */
  readonly refused: 'damaged' | 'full' | 'failed' | null;
}

/** What the person chose. `open`: the folder with the database, in the file manager. */
export type StorageAction =
  | { readonly type: 'again' }
  | { readonly type: 'folder' }
  | { readonly type: 'restore'; readonly copy: string };

/** An action as the window sent it, or null: nothing else is passed on. */
export function parseStorageAction(value: unknown): StorageAction | null {
  if (typeof value !== 'object' || value === null) return null;
  const { type, copy } = value as { type?: unknown; copy?: unknown };
  if (type === 'again' || type === 'folder') return { type };
  if (type === 'restore' && typeof copy === 'string' && copy.length <= 100) return { type, copy };
  return null;
}
