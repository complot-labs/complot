/** Settings › Agents › Chief of staff: the guard rails of the agents it creates itself. */
import type { Language } from '../../../../shared/i18n';
import { settingRow } from '../../settings/controls';
import { chiefStrings } from './strings';

const words =
  (
    key:
      | 'settingsPerDay'
      | 'settingsPerDayUnit'
      | 'settingsPerDayTip'
      | 'settingsTeamSize'
      | 'settingsTeamSizeUnit'
      | 'settingsTeamSizeTip',
  ) =>
  (language: Language): string =>
    chiefStrings[language][key];

export const newAgentRows = [
  settingRow({
    id: 'new-agents-per-day',
    setting: 'agents.newAgentsPerDay',
    label: words('settingsPerDay'),
    tooltip: words('settingsPerDayTip'),
    // The unit at the number, as the rows beside it ("New agents" | "5 a day").
    control: { kind: 'stepper', min: 1, max: 50, unit: words('settingsPerDayUnit') },
  }),
  settingRow({
    id: 'team-size',
    setting: 'agents.teamSize',
    label: words('settingsTeamSize'),
    tooltip: words('settingsTeamSizeTip'),
    control: { kind: 'stepper', min: 1, max: 100, unit: words('settingsTeamSizeUnit') },
  }),
];
