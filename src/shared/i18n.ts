/**
 * The i18n layer shared by every process: a typed dictionary per feature.
 * English defines the shape; every other language must provide the same keys,
 * and function entries (for counts and values) must keep the same parameters.
 */

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

type Entry = string | ((...args: never[]) => string);

export type Dictionary = Readonly<Record<string, Entry>>;

export type Translation<T extends Dictionary> = {
  readonly [K in keyof T]: T[K] extends (...args: infer A) => string
    ? (...args: A) => string
    : string;
};

export type Strings<T extends Dictionary> = Readonly<Record<Language, Translation<T>>>;

export function defineStrings<T extends Dictionary>(strings: {
  readonly en: T;
  readonly es: Translation<NoInfer<T>>;
}): Strings<T> {
  // `T` is exactly `Translation<T>` for any dictionary; the compiler cannot see that generically.
  return strings as unknown as Strings<T>;
}

/**
 * Spanish says one o’clock in the singular: "la 1:44", "las 2:10", "las 13:05". Every line that
 * writes an hour after "a", "hasta" or "desde" takes its article from here.
 */
export function laHora(clock: string): 'la' | 'las' {
  return clock.startsWith('1:') || clock.startsWith('01:') ? 'la' : 'las';
}

/**
 * Spanish, a moment after a verb: "a las 6:00", "el miércoles a la 1:00", "el 12 de marzo a las
 * 15:45".
 * Takes the moment as it is written elsewhere: a clock alone, or a day and a clock.
 */
export function aLaHora(when: string): string {
  const parts = /^(.*?)\s*(\d{1,2}:\d{2}.*)$/u.exec(when.trim());
  if (parts === null) return when;
  const [, day = '', clock = ''] = parts;
  return day === '' ? `a ${laHora(clock)} ${clock}` : `el ${day} a ${laHora(clock)} ${clock}`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

/**
 * A time of day, written one way everywhere: as the language writes it, with the halves of
 * the day in small letters ("3:45 pm", "15:45"). `timeZone`: where the clock is read, when
 * it is not this process's own.
 */
export function clockTime(at: number | Date, language: Language, timeZone?: string): string {
  const key = `${language} ${timeZone ?? ''}`;
  let format = clocks.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(language, {
      hour: 'numeric',
      minute: '2-digit',
      ...(timeZone === undefined ? {} : { timeZone }),
    });
    clocks.set(key, format);
  }
  return format
    .format(at)
    .replace(/\s?([AP])\.?\s?M\.?/iu, (_, half: string) => ` ${half.toLowerCase()}m`)
    .replace(/\s?([ap])\.\s?m\./iu, (_, half: string) => ` ${half.toLowerCase()}. m.`);
}
