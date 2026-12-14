/**
 * Why a routine exists and when it ends: its reason and its life. The agent
 * decides both when it makes the routine; the person can set them by hand.
 *
 * A life is one of three: `always` (work with no end in sight), `until` a
 * local date and time in the routine's zone (the engine ends it then, with no
 * model turn), or `when` something said in words is true (the agent judges it
 * on every run and ends the routine itself). A routine that ended is kept,
 * marked with how and why, and leaves the list of what is due.
 *
 * Watches use the same shapes: everything here is plain data with no Node or
 * DOM, so any part of the app can import it.
 */

export const LIFE_KINDS = ['always', 'until', 'when'] as const;
export type LifeKind = (typeof LIFE_KINDS)[number];

export type Life =
  | { readonly kind: 'always' }
  /** Ends after this local moment (`YYYY-MM-DDTHH:mm`, inclusive), in the thing's own time zone. */
  | { readonly kind: 'until'; readonly at: string }
  /** Ends when this is true, said in words ("the four bets are settled"). */
  | { readonly kind: 'when'; readonly condition: string };

/**
 * How it ended: its date came (`date`), the agent judged the need gone
 * (`agent`), the person ended it (`person`), or a one-time thing ran (`ran`).
 */
export type EndedBy = 'date' | 'agent' | 'person' | 'ran';

export interface Ending {
  readonly at: number;
  readonly by: EndedBy;
  /** Why, in the person's terms; empty when nothing more needs saying (a reminder that ran). */
  readonly reason: string;
}

/** The longest reason and condition kept, in characters. */
export const REASON_LIMIT = 300;
export const CONDITION_LIMIT = 200;

/** How long an ended routine is kept before it is deleted with its runs. */
export const ENDED_KEPT_DAYS = 30;

/**
 * A temporary routine with a condition and no date is asked about once ("keep
 * it or end it?") after this many runs and this many days with nothing to tell.
 */
export const STALE_RUNS = 7;
export const STALE_DAYS = 7;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

export class LifeError extends Error {
  override readonly name = 'LifeError';
}

function realDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * A local end as `YYYY-MM-DDTHH:mm`. A date alone means the whole of that day
 * (23:59); `null` when the text is neither.
 */
export function endMoment(text: string): string | null {
  const trimmed = text.trim();
  const date = DATE.exec(trimmed);
  if (date !== null) {
    const [year, month, day] = date.slice(1).map(Number) as [number, number, number];
    return realDate(year, month, day) ? `${trimmed}T23:59` : null;
  }
  const full = DATE_TIME.exec(trimmed);
  if (full !== null) {
    const [year, month, day] = full.slice(1, 4).map(Number) as [number, number, number];
    return realDate(year, month, day) ? trimmed : null;
  }
  return null;
}

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Checks a life that crossed a boundary (RPC, a tool call) and returns a clean copy. */
export function parseLife(raw: unknown): Life {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new LifeError('A life is always, until a date, or until something is true');
  }
  const value = raw as Record<string, unknown>;
  switch (value.kind) {
    case 'always':
      return { kind: 'always' };
    case 'until': {
      const at = typeof value.at === 'string' ? endMoment(value.at) : null;
      if (at === null) throw new LifeError('The end date must be YYYY-MM-DD or YYYY-MM-DDTHH:mm');
      return { kind: 'until', at };
    }
    case 'when': {
      const condition = typeof value.condition === 'string' ? squash(value.condition) : '';
      if (condition === '') throw new LifeError('Say what must be true for it to end');
      if (condition.length > CONDITION_LIMIT) {
        throw new LifeError(`The condition is longer than ${CONDITION_LIMIT} characters`);
      }
      return { kind: 'when', condition };
    }
    default:
      throw new LifeError('A life is always, until a date, or until something is true');
  }
}

/** A reason as kept: one line, trimmed, bounded. */
export function cleanReason(text: string): string {
  const line = squash(text);
  return line.length <= REASON_LIMIT ? line : `${line.slice(0, REASON_LIMIT - 1)}…`;
}

/** Whether a life is the temporary kind: it has an end, by date or by condition. */
export function isTemporary(life: Life | null | undefined): boolean {
  return life != null && life.kind !== 'always';
}

/** The date part of an `until` life (`YYYY-MM-DD`), and whether it names a time other than the day's end. */
export function untilParts(at: string): { readonly date: string; readonly time: string | null } {
  const [date = at, time = '23:59'] = at.split('T');
  return { date, time: time === '23:59' ? null : time };
}
