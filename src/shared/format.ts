/** How the app writes a date in a sentence, the same in the host and in the interface. */
import type { Language } from './i18n';

const NO_BREAK = ' ';

/**
 * A day of the year, written whole, the one way a date is written in a sentence: "December 14",
 * "14 de diciembre" (a short month reads as another word: "mar" is the sea). Its words are held
 * by no-break spaces, so the month and its day never part at a line's end.
 */
export function dayOfYear(at: number | Date, language: Language, timeZone?: string): string {
  return new Intl.DateTimeFormat(language, {
    month: 'long',
    day: 'numeric',
    ...(timeZone === undefined ? {} : { timeZone }),
  })
    .format(at)
    .replace(/\s+/g, NO_BREAK);
}
