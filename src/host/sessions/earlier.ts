/**
 * A tool's own earlier sessions in a folder, as the person picks one to
 * continue: what a driver read, made safe to show and to resume.
 */

import type { EarlierSession } from '../../shared/sessions.ts';

/**
 * What a tool's session id may look like before it reaches the tool's command
 * line: never a word that line would read as an option.
 */
export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

/** More than a picker shows; the oldest give way. */
const MAX_SESSIONS = 50;
const MAX_TITLE = 160;

/** A tool's time in milliseconds: from seconds (below 10^12), milliseconds or a date in words. */
export function toMillis(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) || parsed <= 0 ? null : parsed;
  }
  return null;
}

/** A title on one line, bounded; `null` when nothing is left. */
export function titleLine(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const line = raw.replace(/\s+/g, ' ').trim();
  if (line === '') return null;
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
}

/**
 * What a driver listed, for the picker: only ids the tool's command line can
 * take as ids, none twice, none a thread of the app already holds (`held`),
 * titles on one line, newest first (a session without a time last), at most
 * fifty.
 */
export function cleanEarlier(
  found: readonly EarlierSession[],
  held: ReadonlySet<string>,
): EarlierSession[] {
  const out: EarlierSession[] = [];
  const seen = new Set<string>();
  for (const session of found) {
    if (typeof session?.id !== 'string') continue;
    const id = session.id.trim();
    if (!SESSION_ID.test(id) || seen.has(id) || held.has(id)) continue;
    seen.add(id);
    out.push({ id, title: titleLine(session.title), updatedAt: toMillis(session.updatedAt) });
  }
  out.sort((a, b) => (b.updatedAt ?? -1) - (a.updatedAt ?? -1));
  return out.slice(0, MAX_SESSIONS);
}
