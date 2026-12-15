/**
 * The names a person gives their accounts ("Main", "Main 2"), kept in the app's own database by
 * tool and account key (`accountKey()`: a hash, never the address). A name outlives a restart
 * and a sign-out: signing in again with the same account finds it.
 */
import { type AccountLabel, cleanLabel } from '../../shared/accounts';
import type { Database } from '../kernel/database';
import { homesMigrations } from './homes';

/** The accounts domain's migrations, in order: appended at the end only. */
export const accountsMigrations = [
  {
    name: 'create-accounts-labels',
    up: `
      CREATE TABLE accounts_labels (
        provider_id TEXT NOT NULL,
        account_key TEXT NOT NULL,
        label TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (provider_id, account_key)
      );
    `,
  },
  ...homesMigrations,
];

interface Row {
  readonly provider_id: string;
  readonly account_key: string;
  readonly label: string;
}

export class LabelStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(): AccountLabel[] {
    const rows = this.#db
      .prepare('SELECT provider_id, account_key, label FROM accounts_labels ORDER BY provider_id')
      .all() as unknown as Row[];
    return rows.map((row) => ({
      providerId: row.provider_id,
      key: row.account_key,
      label: row.label,
    }));
  }

  /** Names an account; an empty name takes its name away. */
  set(providerId: string, key: string, label: string, now = Date.now()): AccountLabel[] {
    const clean = cleanLabel(label);
    if (clean === '') {
      this.#db
        .prepare('DELETE FROM accounts_labels WHERE provider_id = ? AND account_key = ?')
        .run(providerId, key);
    } else {
      this.#db
        .prepare(
          `INSERT INTO accounts_labels (provider_id, account_key, label, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (provider_id, account_key) DO UPDATE SET label = excluded.label, updated_at = excluded.updated_at`,
        )
        .run(providerId, key, clean, now);
    }
    return this.list();
  }
}
