import { settingRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { deskStrings } from './strings';

/** Settings → Terminal: what the terminals do when the app opens. */
export const terminalSection: SettingsSection = {
  id: 'terminal',
  label: (language) => deskStrings[language].terminals,
  rows: [
    settingRow({
      id: 'resume-on-open',
      setting: 'terminal.resumeOnOpen',
      label: (language) => deskStrings[language].resumeOnOpen,
      keywords: (language) => [deskStrings[language].resume, deskStrings[language].start],
      control: { kind: 'toggle' },
    }),
  ],
};
