import { SEND_KEYS, type SendKey } from '../../../shared/composer';
import { choiceRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { composerStrings } from './strings';

export const composerSection: SettingsSection = {
  id: 'composer',
  label: (language) => composerStrings[language].settingsSection,
  rows: [
    choiceRow({
      id: 'sendKey',
      setting: 'composer.sendKey',
      choices: SEND_KEYS,
      label: (language) => composerStrings[language].sendKey,
      choiceLabel: (choice: SendKey, language) =>
        choice === 'enter'
          ? composerStrings[language].sendKeyEnter
          : composerStrings[language].sendKeyShiftEnter,
    }),
  ],
};
