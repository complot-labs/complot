import type { Language } from '../../../../shared/i18n';
import type { LimitWindow } from '../../../../shared/sessions';
import { usageStrings } from '../../usage/strings';

/**
 * The arithmetic of the usage bars: how far into a window now is, when it
 * resets, and whether the pace seen so far runs out before that. Everything
 * here is computed from what a tool reported; nothing is assumed.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  twelve: 12,
  thirty: 30,
};

/**
 * How long a window lasts: what the tool said, or what the window's own name
 * says ("5-hour", "five_hour", "7d", "Weekly"). `null` when neither tells:
 * months and years are not a fixed length, so they are never guessed.
 */
export function windowDuration(window: LimitWindow): number | null {
  if (typeof window.durationMs === 'number' && window.durationMs > 0) return window.durationMs;
  for (const text of [window.id, window.label]) {
    const name = text.toLowerCase();
    if (/\bweekly\b/.test(name)) return 7 * DAY;
    if (/\bdaily\b/.test(name)) return DAY;
    const match = /(\d+|[a-z]+)[\s_-]*(minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/.exec(name);
    if (match === null) continue;
    const [, amount = '', unit = ''] = match;
    const count = /^\d+$/.test(amount) ? Number(amount) : NUMBER_WORDS[amount];
    if (count === undefined || count <= 0) continue;
    if (unit.startsWith('m')) return count * MINUTE;
    if (unit.startsWith('h')) return count * HOUR;
    return count * DAY;
  }
  return null;
}

/** How much of the window has passed, in percent. `null` when its length or its end is not known. */
export function paceOf(window: LimitWindow, now: number): number | null {
  const duration = windowDuration(window);
  if (duration === null || window.resetsAt === null) return null;
  const left = window.resetsAt - now;
  if (left <= 0 || left > duration) return null;
  return ((duration - left) / duration) * 100;
}

export interface UsageSample {
  readonly at: number;
  readonly usedPercent: number;
  /** The window the sample belongs to: a new reset time is a new window. */
  readonly resetsAt: number | null;
}

/** The least the samples must span before a pace is read from them. */
export const FORECAST_MIN_SPAN = 10 * MINUTE;

/**
 * When the limit would be reached at the pace the samples show, if that is
 * before the window resets. `null` when it would not, or when there are not
 * enough real samples of this window to tell.
 */
export function forecast(
  samples: readonly UsageSample[],
  window: LimitWindow,
  now: number,
): number | null {
  if (window.resetsAt === null || window.usedPercent >= 100) return null;
  const own = samples.filter((sample) => sample.resetsAt === window.resetsAt);
  const first = own[0];
  const last = own.at(-1);
  if (first === undefined || last === undefined) return null;
  const span = last.at - first.at;
  const gained = last.usedPercent - first.usedPercent;
  if (span < FORECAST_MIN_SPAN || gained <= 0) return null;
  const perMs = gained / span;
  const reachedAt = last.at + (100 - last.usedPercent) / perMs;
  if (reachedAt <= now || reachedAt >= window.resetsAt) return null;
  return reachedAt;
}

/** `meter` tone for a window: full, close to full, or far ahead of the clock. */
export function usageTone(window: LimitWindow, now: number): 'neutral' | 'warn' | 'bad' {
  if (window.usedPercent >= 100) return 'bad';
  if (window.usedPercent >= 85) return 'warn';
  const pace = paceOf(window, now);
  return pace !== null && window.usedPercent >= 50 && window.usedPercent - pace >= 25
    ? 'warn'
    : 'neutral';
}

// --------------------------------------------------------------------- words

export function percentText(value: number): string {
  return `${Math.round(value)} %`;
}

/**
 * "3:45 pm" today, and for any time less than 20 hours away (the next time the clock reads so,
 * the rule a thread's notice follows: one reset is never written two ways on one screen);
 * "Thu 3:45 pm" within a week; "12 Mar 3:45 pm" beyond.
 */
export function clockText(at: number, now: number, language: Language): string {
  const locale = language === 'es' ? 'es' : 'en';
  const date = new Date(at);
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
    .format(date)
    .replace(/\s?([AP])\.?\s?M\.?/i, (_, half: string) => ` ${half.toLowerCase()}m`)
    .replace(/\s?([ap])\.\s?m\./i, (_, half: string) => ` ${half.toLowerCase()}. m.`);
  if (sameDay || Math.abs(at - now) < 20 * HOUR) return time;
  const near = Math.abs(at - now) < 6 * DAY;
  const day = new Intl.DateTimeFormat(
    locale,
    near ? { weekday: 'short' } : { day: 'numeric', month: 'short' },
  ).format(date);
  return `${day} ${time}`;
}

/** "1 h 12 min", "3 d 4 h", "under a minute". */
export function durationText(ms: number, language: Language): string {
  const minutes = Math.max(0, Math.round(ms / MINUTE));
  if (minutes < 1) return usageStrings[language].underMinute;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
  return `${rest} min`;
}

/** "62 % · resets 3:45 pm · in 1 h 12 min". Parts that are not known are left out. */
export function usageLine(window: LimitWindow, now: number, language: Language): string {
  const parts = [percentText(window.usedPercent)];
  if (window.resetsAt !== null && window.resetsAt > now) {
    const clock = clockText(window.resetsAt, now, language);
    const left = durationText(window.resetsAt - now, language);
    parts.push(usageStrings[language].lineResets(clock), usageStrings[language].lineIn(left));
  }
  return parts.join(' · ');
}

// -------------------------------------------------------------------- emails

const EMAIL = /^([^\s@])[^\s@]*@([^\s@]+\.[^\s@]+)$/;

export function isEmail(text: string): boolean {
  return EMAIL.test(text.trim());
}

/** `a…@example.com`: enough to tell two accounts apart, not enough to read over a shoulder. */
export function maskEmail(text: string): string {
  const match = EMAIL.exec(text.trim());
  if (match === null) return text;
  return `${match[1]}…@${match[2]}`;
}
