import type { Language } from '../../../shared/i18n';

/** m:ss, or h:mm:ss past an hour. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

const numbers = new Map<string, Intl.NumberFormat>();

function number(language: Language, digits: number): Intl.NumberFormat {
  const key = `${language}:${digits}`;
  let format = numbers.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(language, { maximumFractionDigits: digits });
    numbers.set(key, format);
  }
  return format;
}

/** A size as a person reads it: "43 MB", "1.6 GB" (decimal units). */
export function formatSize(bytes: number, language: Language): string {
  return bytes >= 1e9
    ? `${number(language, 1).format(bytes / 1e9)} GB`
    : `${number(language, 0).format(Math.max(1, bytes / 1e6))} MB`;
}

/** A figure with up to two decimals in the interface language: "6.32", "6,32". */
export function formatFigure(value: number, language: Language): string {
  return number(language, 2).format(value);
}

const names = new Map<string, Intl.DisplayNames>();

/** A language's name in the interface language, capitalized: "Spanish", "Español". */
export function languageName(code: string, language: Language): string {
  let display = names.get(language);
  if (display === undefined) {
    display = new Intl.DisplayNames([language], { type: 'language' });
    names.set(language, display);
  }
  const name = display.of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
}
