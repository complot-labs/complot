import { DatabaseSync } from 'node:sqlite';

export type Database = DatabaseSync;

/** Opens the app database with the pragmas every domain relies on. */
export function openDatabase(file: string): Database {
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
  } catch (error) {
    // Not a database, or damaged: nothing of ours may go on holding the file.
    db.close();
    throw error;
  }
  return db;
}

/** Runs `work` inside one write transaction; rolls back if it throws. */
export function transaction<T>(db: Database, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
