import type { ProfileId, SiteRule, SiteRuleKind } from '../../shared/browser';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

export const browserMigrations: readonly Migration[] = [
  {
    name: 'site-rules',
    up: `
      CREATE TABLE browser_site_rules (
        profile TEXT NOT NULL,
        origin TEXT NOT NULL,
        rule TEXT NOT NULL CHECK (rule IN ('allow', 'deny')),
        created_at INTEGER NOT NULL,
        PRIMARY KEY (profile, origin)
      ) STRICT;
    `,
  },
];

/** "Always allow" and "never" per site, kept per profile. */
export class SiteRules {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(profile: ProfileId): SiteRule[] {
    return this.#db
      .prepare('SELECT * FROM browser_site_rules WHERE profile = ? ORDER BY origin')
      .all(profile)
      .map((row) => ({
        profile: String(row.profile) as ProfileId,
        origin: String(row.origin),
        rule: String(row.rule) as SiteRuleKind,
        createdAt: Number(row.created_at),
      }));
  }

  profiles(): ProfileId[] {
    return this.#db
      .prepare('SELECT DISTINCT profile FROM browser_site_rules')
      .all()
      .map((row) => String(row.profile) as ProfileId);
  }

  rule(profile: ProfileId, origin: string): SiteRuleKind | null {
    const row = this.#db
      .prepare('SELECT rule FROM browser_site_rules WHERE profile = ? AND origin = ?')
      .get(profile, origin);
    return row === undefined ? null : (String(row.rule) as SiteRuleKind);
  }

  set(profile: ProfileId, origin: string, rule: SiteRuleKind | null, now = Date.now()): void {
    if (rule === null) {
      this.#db
        .prepare('DELETE FROM browser_site_rules WHERE profile = ? AND origin = ?')
        .run(profile, origin);
      return;
    }
    this.#db
      .prepare(
        `INSERT INTO browser_site_rules (profile, origin, rule, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (profile, origin) DO UPDATE SET rule = excluded.rule, created_at = excluded.created_at`,
      )
      .run(profile, origin, rule, now);
  }
}
