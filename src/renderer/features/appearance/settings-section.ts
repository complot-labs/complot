import { OFFERED_MATERIALS, THEMES } from '../../../shared/appearance';
import { choiceRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { appearanceStrings } from './strings';

export const appearanceSection: SettingsSection = {
  id: 'appearance',
  label: (language) => appearanceStrings[language].section,
  rows: [
    choiceRow({
      id: 'theme',
      setting: 'appearance.theme',
      choices: THEMES,
      label: (language) => appearanceStrings[language].theme,
      choiceLabel: (choice, language) => appearanceStrings[language][choice],
    }),
    choiceRow({
      id: 'material',
      setting: 'appearance.material',
      choices: OFFERED_MATERIALS,
      label: (language) => appearanceStrings[language].material,
      choiceLabel: (choice, language) => appearanceStrings[language][choice],
    }),
  ],
};
