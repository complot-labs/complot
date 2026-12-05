import type { Dictionary, Language, Strings, Translation } from '../../shared/i18n';
import { getSetting, useSetting } from './settings';

/**
 * Returns a feature's strings in the current language and re-renders when the
 * language changes. Each feature defines its strings with `defineStrings` in
 * its own `strings.ts`.
 */
export function useStrings<T extends Dictionary>(strings: Strings<T>): Translation<T> {
  return strings[useSetting('general.language')];
}

export function useLanguage(): Language {
  return useSetting('general.language');
}

/** Outside React (e.g. a shortcut handler). */
export function currentStrings<T extends Dictionary>(strings: Strings<T>): Translation<T> {
  return strings[getSetting('general.language')];
}
