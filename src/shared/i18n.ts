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
