import { DOCK_LIMITS, type DockLayout, type HistoryEntry, parseLayout } from '../../shared/dock';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

export const dockMigrations: readonly Migration[] = [
  {
    name: 'layouts-and-history',
    up: `
      CREATE TABLE dock_layouts (
        thread_id TEXT PRIMARY KEY,
        layout TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE dock_history (
        url TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        visits INTEGER NOT NULL,
        last_visit INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX dock_history_recent ON dock_history (last_visit DESC);
    `,
  },
];

/** The side panel of each thread, as the person left it. */
export class Layouts {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(threadId: string): DockLayout | null {
    const row = this.#db
      .prepare('SELECT layout FROM dock_layouts WHERE thread_id = ?')
      .get(threadId);
    if (row === undefined) return null;
    try {
      return parseLayout(JSON.parse(String(row.layout)));
    } catch {
      return null;
    }
  }

  set(threadId: string, layout: DockLayout, now = Date.now()): void {
    this.#db
      .prepare(
        `INSERT INTO dock_layouts (thread_id, layout, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (thread_id) DO UPDATE SET layout = excluded.layout, updated_at = excluded.updated_at`,
      )
      .run(threadId, JSON.stringify(layout), now);
  }

  remove(threadId: string): void {
    this.#db.prepare('DELETE FROM dock_layouts WHERE thread_id = ?').run(threadId);
  }
}

/** Pages visited in the side panel's browser: what the address bar completes from. */
export class History {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Counts a visit to a page. */
  visit(url: string, title: string, now = Date.now()): void {
    this.#db
      .prepare(
        `INSERT INTO dock_history (url, title, visits, last_visit) VALUES (?, ?, 1, ?)
         ON CONFLICT (url) DO UPDATE SET
           visits = visits + 1,
           last_visit = excluded.last_visit,
           title = CASE WHEN excluded.title = '' THEN title ELSE excluded.title END`,
      )
      .run(url, title, now);
    const count = Number(this.#db.prepare('SELECT COUNT(*) AS n FROM dock_history').get()?.n ?? 0);
    if (count > DOCK_LIMITS.historyRows) {
      this.#db
        .prepare(
          `DELETE FROM dock_history WHERE url IN (
             SELECT url FROM dock_history ORDER BY last_visit ASC LIMIT ?)`,
        )
        .run(count - DOCK_LIMITS.historyRows);
    }
  }

  /** The page told its title after the visit was counted. */
  retitle(url: string, title: string): void {
    if (title === '') return;
    this.#db.prepare('UPDATE dock_history SET title = ? WHERE url = ?').run(title, url);
  }

  /** Best first: an address that starts with the words, then one that contains them; often and lately visited win. */
  search(query: string, limit: number): HistoryEntry[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const rows =
      words.length === 0
        ? this.#db.prepare('SELECT * FROM dock_history ORDER BY last_visit DESC LIMIT ?').all(limit)
        : this.#db
            .prepare(
              `SELECT * FROM dock_history WHERE ${words
                .map(() => "(url LIKE ? ESCAPE '!' OR title LIKE ? ESCAPE '!')")
                .join(' AND ')} ORDER BY last_visit DESC LIMIT 400`,
            )
            .all(...words.flatMap((word) => [like(word), like(word)]));
    const entries = rows.map((row) => ({
      url: String(row.url),
      title: String(row.title),
      visits: Number(row.visits),
      lastVisit: Number(row.last_visit),
    }));
    if (words.length === 0) return entries;
    const first = words[0] as string;
    const now = Date.now();
    return entries
      .map((entry) => ({ entry, score: rank(entry, first, now) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((item) => item.entry);
  }

  clear(): void {
    this.#db.exec('DELETE FROM dock_history');
  }
}

function like(word: string): string {
  return `%${word.replace(/[!%_]/g, (char) => `!${char}`)}%`;
}

/** The address without its scheme and `www.`: what a person types first. */
export function bareAddress(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
}

function rank(entry: HistoryEntry, first: string, now: number): number {
  const bare = bareAddress(entry.url).toLowerCase();
  let score = Math.min(entry.visits, 50);
  if (bare.startsWith(first)) score += 200;
  else if (bare.split(/[/.?#-]/).some((part) => part.startsWith(first))) score += 80;
  const days = (now - entry.lastVisit) / 86_400_000;
  score += Math.max(0, 30 - days);
  // A shorter address is the more likely destination of the same words.
  score -= Math.min(bare.length, 200) / 20;
  return score;
}
