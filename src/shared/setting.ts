/**
 * Declaring settings. A domain lists its keys with a type, a default and a
 * parser; the host validates every write and every stored value through it.
 */

export interface SettingSpec<T> {
  readonly default: T;
  /** Returns the value when it is valid for this setting, otherwise `undefined`. */
  readonly parse: (value: unknown) => T | undefined;
}

export interface ChoiceSpec<T extends string> extends SettingSpec<T> {
  readonly choices: readonly T[];
}

export type ValueOf<S> = S extends SettingSpec<infer T> ? T : never;

/** One of a fixed list of strings. */
export function choice<const T extends readonly string[]>(
  choices: T,
  fallback: NoInfer<T[number]>,
): ChoiceSpec<T[number]> {
  const allowed: readonly string[] = choices;
  return {
    default: fallback,
    choices,
    parse: (value) =>
      typeof value === 'string' && allowed.includes(value) ? (value as T[number]) : undefined,
  };
}

export function flag(fallback: boolean): SettingSpec<boolean> {
  return { default: fallback, parse: (value) => (typeof value === 'boolean' ? value : undefined) };
}

export function integer(
  fallback: number,
  range: { readonly min: number; readonly max: number },
): SettingSpec<number> {
  return {
    default: fallback,
    parse: (value) =>
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= range.min &&
      value <= range.max
        ? value
        : undefined,
  };
}

export function text(fallback: string, maxLength = 4096): SettingSpec<string> {
  return {
    default: fallback,
    parse: (value) => (typeof value === 'string' && value.length <= maxLength ? value : undefined),
  };
}
