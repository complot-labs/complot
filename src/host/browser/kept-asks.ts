/**
 * A page an agent asked the person to take over, kept until they answer: closing the app ends the
 * agent's turn, never what it asked. The page comes back with its browser (`kept-tabs.ts`) and the
 * ask comes back on it; handing it back then reaches the agent as its next message.
 *
 * Only an agent's own pages: a Code thread asks nothing on the person's pages. Kept is the
 * agent's one sentence, never the page's content.
 */
import { type ProfileId, parseProfile } from '../../shared/browser';
import type { Database } from '../kernel/database';

export interface KeptAsk {
  readonly tabId: string;
  readonly profile: ProfileId;
  /** The conversation that asked. */
  readonly threadId: string;
  /** What the agent asked, in its words. */
  readonly reason: string;
  /** The person was asked to sign in there. */
  readonly signIn: boolean;
  readonly at: number;
}

interface Row {
  readonly tab_id: string;
  readonly profile: string;
  readonly thread_id: string;
  readonly reason: string;
  readonly sign_in: number;
  readonly asked_at: number;
}

export class KeptAsks {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Written when it is asked, so a crash keeps it too. One per page: the newest. */
  add(ask: KeptAsk): void {
    if (!ask.profile.startsWith('agent:')) return;
    this.#db
      .prepare(
        `INSERT INTO browser_kept_asks (tab_id, profile, thread_id, reason, sign_in, asked_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (tab_id) DO UPDATE SET
           profile = excluded.profile, thread_id = excluded.thread_id, reason = excluded.reason,
           sign_in = excluded.sign_in, asked_at = excluded.asked_at`,
      )
      .run(ask.tabId, ask.profile, ask.threadId, ask.reason, ask.signIn ? 1 : 0, ask.at);
  }

  /** The person answered it, the work that asked was stopped, or its page is gone. */
  remove(tabId: string): void {
    this.#db.prepare('DELETE FROM browser_kept_asks WHERE tab_id = ?').run(tabId);
  }

  list(): KeptAsk[] {
    const rows = this.#db
      .prepare('SELECT * FROM browser_kept_asks ORDER BY asked_at')
      .all() as unknown as Row[];
    return rows.flatMap((row) => {
      const profile = parseProfile(row.profile);
      if (profile === null) return [];
      return [
        {
          tabId: row.tab_id,
          profile,
          threadId: row.thread_id,
          reason: row.reason,
          signIn: row.sign_in === 1,
          at: row.asked_at,
        },
      ];
    });
  }
}
