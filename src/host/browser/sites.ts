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
  {
    // An agent's tabs kept across a quit (`kept-tabs.ts`): addresses and titles, never a page's state.
    name: 'kept-tabs',
    up: `
      CREATE TABLE browser_kept_tabs (
        tab_id TEXT PRIMARY KEY,
        profile TEXT NOT NULL,
        opened_by TEXT NOT NULL,
        opener_id TEXT,
        created_at INTEGER NOT NULL,
        title TEXT NOT NULL,
        favicon TEXT,
        entries TEXT NOT NULL,
        entry_index INTEGER NOT NULL,
        front INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX browser_kept_tabs_profile ON browser_kept_tabs (profile, created_at);
    `,
  },
  {
    // A page an agent asked the person to take over, until they answer (`kept-asks.ts`).
    name: 'kept-asks',
    up: `
      CREATE TABLE browser_kept_asks (
        tab_id TEXT PRIMARY KEY,
        profile TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        sign_in INTEGER NOT NULL DEFAULT 0,
        asked_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
];

/**
 * What one site is, for a rule: its host and port, lowercase, without a
 * leading `www.`; the scheme does not count. `shop.example` and
 * `www.shop.example` are one site, over http or https. A subdomain is another
 * site (`m.shop.example`, `pay.shop.example`): one host may serve many
 * owners' pages, and a rule covers what the person read on the card, nothing
 * wider. `null` for something that is not a web origin.
 */
export function siteOf(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.host.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** The origin with and without `www.`: the two addresses of one site that main compares exactly. */
export function twinOrigins(origin: string): string[] {
  try {
    const url = new URL(origin);
    const host = url.host.toLowerCase();
    const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
    return [`${url.protocol}//${host}`, `${url.protocol}//${twin}`];
  } catch {
    return [origin];
  }
}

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

  /** The rule for this origin's site (`siteOf`); a "never" wins over an "always" of the same site. */
  rule(profile: ProfileId, origin: string): SiteRuleKind | null {
    const site = siteOf(origin);
    if (site === null) return null;
    let found: SiteRuleKind | null = null;
    for (const rule of this.list(profile)) {
      if (siteOf(rule.origin) !== site) continue;
      if (rule.rule === 'deny') return 'deny';
      found = rule.rule;
    }
    return found;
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
