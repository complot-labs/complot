import { LANGUAGES, type Language } from '../../../shared/i18n';
import { choiceRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { generalStrings } from './strings';

/** Each language is named in itself, whatever the interface language is. */
const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: 'English', es: 'Español' };

export const generalSection: SettingsSection = {
  id: 'general',
  label: (language) => generalStrings[language].section,
  rows: [
    choiceRow({
      id: 'language',
      setting: 'general.language',
      choices: LANGUAGES,
      label: (language) => generalStrings[language].language,
      choiceLabel: (choice) => LANGUAGE_NAMES[choice],
    }),
  ],
};
