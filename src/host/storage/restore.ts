import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../../node/log';
import { type Copies, DATABASE_FILE } from './copies';
import { checkDatabase, toDisk } from './snapshot';

/**
 * Putting a copy back in the place of a database that cannot be opened. Runs only while no
 * connection to it is open (the host is then doing nothing else).
 *
 * WHAT THIS MOVES AND OVERWRITES: the database that failed is never deleted nor written over. It
 * is MOVED, with its `-wal` and `-shm`, to `<data folder>/set-aside/complot-<time>.db`, a name
 * that does not exist yet. The one file written over is `complot.db.restoring`, this module's
 * own. The copy itself is only read. The order holds for a stop at any point:
 *
 *   1. the copy is checked, then copied whole to `complot.db.restoring`, on the disk;
 *   2. the failed database is moved away, its log first and the database last;
 *   3. `complot.db.restoring` takes the name `complot.db`.
 *
 * Stopped before 2 ends, the failed database is still there and fails again: the person chooses
 * again. Stopped between 2 and 3 there is no `complot.db`, and the next start does step 3
 * (`finishRestore`) instead of beginning an empty one.
 */

const RESTORING = `${DATABASE_FILE}.restoring`;

export type RestoreRefusal = 'damaged' | 'full' | 'failed';

export interface RestoreOptions {
  readonly dataDir: string;
  readonly copies: Copies;
  readonly log: Logger;
  readonly now?: () => number;
  /** Replaceable in tests. */
  readonly copyFile?: (from: string, to: string) => void;
}

/** Puts the copy of that name in place. Null when it is done, else why nothing changed. */
export async function restoreCopy(
  name: string,
  options: RestoreOptions,
): Promise<RestoreRefusal | null> {
  const { dataDir, copies, log } = options;
  const copy = copies.pathOf(name);
  if (copy === null) return 'failed';
  try {
    await checkDatabase(copy);
  } catch (error) {
    log.warn('that copy of the database cannot be read', { name, error });
    return 'damaged';
  }
  const restoring = join(dataDir, RESTORING);
  try {
    // A copy is a closed file nobody writes: copying the file is enough for it.
    (options.copyFile ?? copyFileSync)(copy, restoring);
    toDisk(restoring);
  } catch (error) {
    log.warn('the copy could not be written in place', { name, error });
    // Only this module's own unfinished file.
    rmSync(restoring, { force: true });
    return isFull(error) ? 'full' : 'failed';
  }
  try {
    const aside = setAside(dataDir, options.now?.() ?? Date.now());
    renameSync(restoring, join(dataDir, DATABASE_FILE));
    log.info('database restored', { from: name, setAside: aside });
    return null;
  } catch (error) {
    log.error('the failed database could not be set aside', { error });
    return 'failed';
  }
}

/** A restore that stopped at its last step is finished: the database was already set aside. */
export function finishRestore(dataDir: string, log: Logger): void {
  const restoring = join(dataDir, RESTORING);
  const database = join(dataDir, DATABASE_FILE);
  if (existsSync(database) || !existsSync(restoring)) return;
  renameSync(restoring, database);
  log.info('a restore that had stopped was finished');
}

/** Moves the failed database and its log out of the way, both or neither. Returns the new name. */
function setAside(dataDir: string, now: number): string | null {
  const folder = join(dataDir, 'set-aside');
  const database = join(dataDir, DATABASE_FILE);
  if (!existsSync(database) && !existsSync(`${database}-wal`)) return null;
  mkdirSync(folder, { recursive: true });
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  // The log keeps the name SQLite looks for beside the database, so the file can be read later.
  const parts = ['-wal', '-shm', ''];
  let name = `complot-${stamp}`;
  const taken = () => parts.some((part) => existsSync(join(folder, `${name}.db${part}`)));
  for (let n = 2; taken(); n++) name = `complot-${stamp}-${n}`;
  const moved: string[] = [];
  try {
    for (const part of parts) {
      if (!existsSync(`${database}${part}`)) continue;
      renameSync(`${database}${part}`, join(folder, `${name}.db${part}`));
      moved.push(part);
    }
  } catch (error) {
    // Held by another program: the log goes back beside its database, all as it was.
    for (const part of moved) renameSync(join(folder, `${name}.db${part}`), `${database}${part}`);
    throw error;
  }
  return `${name}.db`;
}

/** The disk had no room, as SQLite (13) or the system says it. */
export function isFull(error: unknown): boolean {
  const e = error as { code?: unknown; errcode?: unknown } | null;
  return e?.code === 'ENOSPC' || (typeof e?.errcode === 'number' && (e.errcode & 0xff) === 13);
}
