import type { Logger } from '../../node/log';
import { type Database, transaction } from './database';

/**
 * One schema step of one domain. A domain's migrations are an append-only list:
 * position N is version N+1. Never edit, reorder or remove a released migration;
 * add a new one instead. A domain only creates and changes its own tables, named
 * `<domain>_<thing>`.
 */
export interface Migration {
  /** Unique within the domain and never renamed; checked on every start. */
  readonly name: string;
  /** SQL executed as one script, or a function for data changes. */
  readonly up: string | ((db: Database) => void);
}

export interface MigrationPlan {
  readonly domain: string;
  readonly migrations: readonly Migration[];
}

export class MigrationError extends Error {
  override readonly name = 'MigrationError';
}

const LEDGER = `
  CREATE TABLE IF NOT EXISTS _migrations (
    domain TEXT NOT NULL,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL,
    PRIMARY KEY (domain, version)
  ) STRICT;
`;

/**
 * Whether a database that already holds something has steps to run: what is there is copied
 * first. A new, empty one has nothing to keep.
 */
export function hasPendingMigrations(db: Database, plans: readonly MigrationPlan[]): boolean {
  const ledger = db.prepare("SELECT 1 FROM sqlite_master WHERE name = '_migrations'").get();
  if (ledger === undefined) return false;
  const counts = new Map(
    (
      db.prepare('SELECT domain, COUNT(*) AS n FROM _migrations GROUP BY domain').all() as {
        domain: string;
        n: number;
      }[]
    ).map(({ domain, n }) => [domain, n]),
  );
  if (counts.size === 0) return false;
  return plans.some(({ domain, migrations }) => (counts.get(domain) ?? 0) < migrations.length);
}

/**
 * Brings every domain's schema up to date, in plan order. Each migration runs
 * in its own transaction together with its ledger row.
 * Returns how many migrations were applied.
 */
export function runMigrations(db: Database, plans: readonly MigrationPlan[], log: Logger): number {
  db.exec(LEDGER);
  const readApplied = db.prepare(
    'SELECT version, name FROM _migrations WHERE domain = ? ORDER BY version',
  );
  const record = db.prepare(
    'INSERT INTO _migrations (domain, version, name, applied_at) VALUES (?, ?, ?, ?)',
  );
  let count = 0;

  for (const { domain, migrations } of plans) {
    const names = new Set(migrations.map((m) => m.name));
    if (names.size !== migrations.length) {
      throw new MigrationError(`${domain}: migration names must be unique`);
    }
    const applied = readApplied.all(domain) as { version: number; name: string }[];
    for (const [index, row] of applied.entries()) {
      if (row.version !== index + 1) {
        throw new MigrationError(`${domain}: ledger has a gap at version ${index + 1}`);
      }
      const expected = migrations[index];
      if (expected !== undefined && expected.name !== row.name) {
        throw new MigrationError(
          `${domain}: version ${row.version} was applied as "${row.name}" but is now "${expected.name}"; migrations are append-only`,
        );
      }
    }
    if (applied.length > migrations.length) {
      log.warn('database schema is newer than this build', {
        domain,
        applied: applied.length,
        known: migrations.length,
      });
      continue;
    }
    for (let index = applied.length; index < migrations.length; index++) {
      const migration = migrations[index];
      if (migration === undefined) continue;
      const version = index + 1;
      transaction(db, () => {
        if (typeof migration.up === 'string') db.exec(migration.up);
        else migration.up(db);
        record.run(domain, version, migration.name, Date.now());
      });
      log.info('migration applied', { domain, version, name: migration.name });
      count++;
    }
  }
  return count;
}
