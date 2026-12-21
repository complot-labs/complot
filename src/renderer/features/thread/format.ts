import { clockTime } from '../../../shared/i18n';
/**
 * Compact numbers for the thread (docs/design.md §8): durations as `0.4 s`,
 * `12 s`, `1 min 12 s`, `1 h 04 min`; clock times as `3:45 pm`. A number and
 * its unit are a space apart everywhere in the app (docs/words.md), and the
 * units are the same in every language the app ships.
 */

/** A length of time, compact. Under ten seconds it keeps one decimal. */
export function formatDuration(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (safe < 9950) return `${(Math.round(safe / 100) / 10).toFixed(1)} s`;
  const seconds = Math.round(safe / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** Elapsed time that ticks once a second: whole seconds, never a decimal. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/**
 * The widest an elapsed time gets while it stays in the unit it is in, in tabular numerals:
 * the room it is given, so a line does not move each time the seconds take one more figure.
 */
export function elapsedRoom(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return '00 s';
  if (seconds < 600) return '0 min 00 s';
  return seconds < 3600 ? '00 min 00 s' : formatElapsed(ms);
}

/** `3:45 pm` (or the language's own short clock): the app's one clock. */
export function formatClock(at: number, language: string): string {
  return clockTime(at, language === 'es' ? 'es' : 'en');
}

const days = new Map<string, Intl.DateTimeFormat>();

/** A reset time: the clock when it is within a day, otherwise the weekday and the clock. */
export function formatReset(at: number, now: number, language: string): string {
  if (at - now < 20 * 3_600_000) return formatClock(at, language);
  let format = days.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(language, { weekday: 'short' });
    days.set(language, format);
  }
  return `${format.format(new Date(at))} ${formatClock(at, language)}`;
}

/** The minus of a removed-lines count is a real minus sign, as wide as the plus. */
export const MINUS = '\u2212';
