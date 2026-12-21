/** Settings: the Agents page (routines, memory, messages between agents, the chief of staff) and the Apps page (the connected apps). */
import type { Language } from '../../../shared/i18n';
import { settingRow } from '../settings/controls';
import { pageTools } from '../settings/page-tools';
import type { SettingsSection } from '../settings/section';
import { appsNow } from './apps';
import { AppsPage, AppsTools, summary } from './catalog/AppsPage';
import { newAgentRows } from './chief/settings';
import { goalStrings } from './goals/strings';
import { agentsStrings } from './strings';

const wordsOf =
  (
    key: {
      [K in keyof (typeof agentsStrings)['en']]: (typeof agentsStrings)['en'][K] extends string
        ? K
        : never;
    }[keyof (typeof agentsStrings)['en']],
  ) =>
  (language: Language): string =>
    agentsStrings[language][key];

const minutes = wordsOf('settingsMinutes');

/** Settings › Agents, a card per thing: routines, memory, messages between agents, the chief of staff. */
export const agentsSection: SettingsSection = {
  id: 'agents',
  label: wordsOf('settingsRoutines'),
  rows: [
    settingRow({
      id: 'catch-up-missed',
      setting: 'agents.catchUpMissed',
      label: wordsOf('settingsCatchUp'),
      tooltip: wordsOf('settingsCatchUpTip'),
      control: { kind: 'toggle' },
    }),
  ],
};

export const agentsMemorySection: SettingsSection = {
  id: 'agents-memory',
  page: 'agents',
  label: wordsOf('settingsMemory'),
  rows: [
    settingRow({
      id: 'memory-budget',
      setting: 'agents.memoryBudget',
      label: wordsOf('settingsBudget'),
      tooltip: wordsOf('settingsBudgetTip'),
      control: {
        kind: 'stepper',
        min: 0,
        max: 20_000,
        step: 500,
        unit: wordsOf('settingsBudgetUnit'),
      },
    }),
  ],
};

export const agentsMessagesSection: SettingsSection = {
  id: 'agents-messages',
  page: 'agents',
  label: wordsOf('settingsMessages'),
  rows: [
    settingRow({
      id: 'message-depth',
      setting: 'agents.messageDepth',
      label: wordsOf('settingsDepth'),
      tooltip: wordsOf('settingsDepthTip'),
      control: { kind: 'stepper', min: 1, max: 8, unit: wordsOf('settingsDepthUnit') },
    }),
    settingRow({
      id: 'messages-per-hour',
      setting: 'agents.messagesPerHour',
      label: wordsOf('settingsPerHour'),
      tooltip: wordsOf('settingsPerHourTip'),
      control: { kind: 'stepper', min: 1, max: 500, unit: wordsOf('settingsPerHourUnit') },
    }),
    settingRow({
      id: 'reply-minutes',
      setting: 'agents.replyMinutes',
      label: wordsOf('settingsReply'),
      tooltip: wordsOf('settingsReplyTip'),
      control: { kind: 'stepper', min: 1, max: 240, unit: minutes },
    }),
  ],
};

export const agentsChiefSection: SettingsSection = {
  id: 'agents-chief',
  page: 'agents',
  label: wordsOf('settingsChief'),
  rows: [
    settingRow({
      id: 'tasks-per-agent',
      setting: 'agents.delegationsPerAgent',
      label: wordsOf('settingsTasksAtOnce'),
      tooltip: wordsOf('settingsTasksTip'),
      control: { kind: 'stepper', min: 1, max: 10, unit: wordsOf('settingsTasksUnit') },
    }),
    settingRow({
      id: 'plan-tasks-at-once',
      setting: 'goals.atOnce',
      label: (language) => goalStrings[language].settingsAtOnce,
      tooltip: (language) => goalStrings[language].settingsAtOnceTip,
      control: { kind: 'stepper', min: 1, max: 12 },
    }),
    ...newAgentRows,
    settingRow({
      id: 'check-ins',
      setting: 'agents.checkIns',
      label: wordsOf('settingsCheckIns'),
      tooltip: wordsOf('settingsCheckInsTip'),
      control: { kind: 'toggle' },
    }),
    settingRow({
      id: 'check-in-minutes',
      setting: 'agents.checkInMinutes',
      label: wordsOf('settingsCheckInMinutes'),
      tooltip: wordsOf('settingsCheckInTip'),
      control: { kind: 'stepper', min: 5, max: 1440, step: 5, unit: minutes },
      // Without check-ins the interval does not apply.
      visible: (context) => context.get('agents.checkIns'),
    }),
  ],
};

export const appsSection: SettingsSection = {
  id: 'apps',
  // The page heads its own parts: the apps connected, then each kind.
  label: () => '',
  rows: [],
  Component: AppsPage,
  entries: () =>
    appsNow().map((app) => ({
      key: `apps/${app.id}`,
      kind: 'live',
      page: 'apps',
      row: null,
      title: () => app.name,
      terms: [summary(app)],
    })),
};

// The search and Add custom sit at the end of the page's title line.
pageTools.apps = AppsTools;
