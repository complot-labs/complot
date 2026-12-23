/**
 * What the app remembers of its update feed between runs, in
 * `<dataDir>/update-feed.json`: that this address has answered with a release
 * at least once (only then do the update controls exist), and when this
 * version was last found to be the newest.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface KeptFeed {
  /** When this version was last found up to date; `null` when a newer one was found since. */
  readonly checkedAt: number | null;
}

const fileIn = (dataDir: string): string => join(dataDir, 'update-feed.json');

/** `null`: this address has not answered yet (or the build looks at another one now). */
export function readKept(dataDir: string, feed: string): KeptFeed | null {
  try {
    const raw = JSON.parse(readFileSync(fileIn(dataDir), 'utf8')) as Record<string, unknown> | null;
    if (raw === null || raw.feed !== feed) return null;
    const at = raw.checkedAt;
    return { checkedAt: typeof at === 'number' && Number.isFinite(at) ? at : null };
  } catch {
    return null;
  }
}

export function writeKept(dataDir: string, feed: string, kept: KeptFeed): void {
  try {
    writeFileSync(fileIn(dataDir), `${JSON.stringify({ feed, checkedAt: kept.checkedAt })}\n`);
  } catch {
    // Asked again at the next start: only the controls appear a little later.
  }
}
