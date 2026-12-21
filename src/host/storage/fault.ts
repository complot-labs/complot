import type { DatabaseCopy, StorageFault } from '../../shared/storage';
import { MigrationError } from '../kernel/migrations';
import { isFull } from './restore';

/** The database could not be opened or brought up to date: the host cannot run on it. */
export class StorageError extends Error {
  override readonly name = 'StorageError';
  readonly kind: Exclude<StorageFault['kind'], 'stopped'>;

  constructor(kind: StorageError['kind'], cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.kind = kind;
  }
}

/** SQLite's codes for a file that is not, or no longer, a database it can read. */
const UNREADABLE = new Set([
  10, // the disk gives an error
  11, // malformed
  14, // cannot be opened
  26, // not a database
]);

/** The storage error in what a start threw, or null when the database is not to blame. */
export function storageErrorOf(error: unknown, during: 'open' | 'migrate' | 'setup') {
  if (error instanceof StorageError) return error;
  if (isFull(error)) return new StorageError('full', error);
  const code = (error as { errcode?: unknown } | null)?.errcode;
  if (typeof code === 'number' && UNREADABLE.has(code & 0xff)) {
    return new StorageError('damaged', error);
  }
  if (during === 'open') return new StorageError('damaged', error);
  if (during === 'migrate' || error instanceof MigrationError) {
    return new StorageError('update', error);
  }
  return null;
}

/** Another program (a scanner, a copy of the app that is leaving) may hold the file a moment. */
export function mayPass(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode;
  return typeof code === 'number' && [5, 6, 10, 14].includes(code & 0xff);
}

export function faultOf(
  error: unknown,
  copies: readonly DatabaseCopy[],
  refused: StorageFault['refused'] = null,
): StorageFault {
  const kind = error instanceof StorageError ? error.kind : 'stopped';
  // On a full disk the database is as it was: there is nothing to put back.
  return { kind, copies: kind === 'full' ? [] : copies, refused };
}
