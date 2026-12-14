/** Settings › Agents › Chief of staff: the guard rails of the agents it creates itself. */
import type { Language } from '../../../../shared/i18n';
import { settingRow } from '../../settings/controls';
import { chiefStrings } from './strings';

const words =
  (key: 'settingsPerDay' | 'settingsPerDayTip' | 'settingsTeamSize' | 'settingsTeamSizeTip') =>
  (language: Language): string =>
    chiefStrings[language][key];

export const newAgentRows = [
  settingRow({
    id: 'new-agents-per-day',
    setting: 'agents.newAgentsPerDay',
    label: words('settingsPerDay'),
    tooltip: words('settingsPerDayTip'),
    control: { kind: 'stepper', min: 1, max: 50 },
  }),
  settingRow({
    id: 'team-size',
    setting: 'agents.teamSize',
    label: words('settingsTeamSize'),
    tooltip: words('settingsTeamSizeTip'),
    control: { kind: 'stepper', min: 1, max: 100 },
  }),
];
