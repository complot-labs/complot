/**
 * Today's date as a routine's run tells it to the model: in English, on a 24 hour clock, in the
 * routine's zone. Never shown to the person (their clock is `clockTime()`).
 */

/** "Sunday, 13 December 2026, 14:05". */
export function todayForModel(now: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(now);
}
