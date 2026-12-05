/** Settings › Accounts: how full a plan window is before the app says so. */
import { settingRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { usageStrings } from './strings';

export const usageSection: SettingsSection = {
  id: 'usage',
  page: 'accounts',
  label: (l) => usageStrings[l].usage,
  rows: [
    settingRow({
      id: 'warn-at',
      setting: 'limits.warnAt',
      label: (l) => usageStrings[l].warnAt,
      tooltip: (l) => usageStrings[l].warnAtTip,
      keywords: (l) => [usageStrings[l].usage],
      control: { kind: 'slider', min: 50, max: 100, step: 5, readout: 'percent' },
    }),
  ],
};
