/**
 * A watch knows why it exists and when it ends, as a routine does
 * (`../../shared/routine-life`): always; until a local date and time (the app
 * ends it then, with no model turn); until something said in words is true
 * (the agent judges it on every wake and ends the watch itself); or once ("tell
 * me when…": it ends as soon as it has told).
 */
import { cleanReason, endMoment, parseLife } from '../../shared/routine-life';
import type { WatchLife } from '../../shared/watch-kinds';

/** Checks a watch's life that crossed a boundary and returns a clean copy; `null` stays `null`. */
export function parseWatchLife(raw: unknown): WatchLife | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'object' && (raw as { kind?: unknown }).kind === 'once') {
    return { kind: 'once' };
  }
  return parseLife(raw);
}

/** The instant an `until` life ends: the end of its minute, in this computer's time zone. */
export function untilInstant(at: string): number {
  const moment = endMoment(at) ?? at;
  const [date = '', time = '23:59'] = moment.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(
    year ?? 1970,
    (month ?? 1) - 1,
    day ?? 1,
    hour ?? 23,
    minute ?? 59,
    59,
    999,
  ).getTime();
}

/** Whether a watch's date has passed. */
export function datePassed(life: WatchLife | null, now: number): boolean {
  return life?.kind === 'until' && untilInstant(life.at) < now;
}

/** A date for a model, in English on a 24-hour clock: "Sunday, 13 December 2026, 23:59". */
function dateForModel(instant: number): string {
  const day = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(instant);
  const at = new Date(instant);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${day}, ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** The watch's reason and end as the agent is told them on a wake, with today's date. */
export function lifeForModel(reason: string | null, life: WatchLife | null, now: number): string {
  const why = reason === null || reason === '' ? '' : `It exists because: ${cleanReason(reason)}. `;
  const today = `Today is ${dateForModel(now)}.`;
  switch (life?.kind) {
    case 'once':
      return `${why}It was set to tell once: it ends now that it has told you. ${today}`;
    case 'until':
      return `${why}It ends after ${dateForModel(untilInstant(life.at))} (the app ends it then). ${today} If the need is gone before that, tell the person in one sentence and end it with stop_watch, saying why.`;
    case 'when':
      return `${why}It runs until ${life.condition}. ${today} If that is true now, or the need is gone, tell the person in one sentence and end it with stop_watch, saying why.`;
    case 'always':
      return `${why}It has no end: it runs until the person stops it. ${today}`;
    default:
      return why === '' ? today : `${why}${today}`;
  }
}

export { cleanReason };
