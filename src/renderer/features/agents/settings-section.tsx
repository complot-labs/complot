/**
 * Settings: the Agents page (what a new agent starts with, its routines, what the chief of staff
 * says by itself), the engine's own limits on Advanced, and the Apps page (the connected apps).
 */
import type { Language } from '../../../shared/i18n';
import { settingRow } from '../settings/controls';
import { pageTools } from '../settings/page-tools';
import { setFact } from '../settings/runtime';
import type { SettingsSection } from '../settings/section';
import { appsNow } from './apps';
import { AppsPage, AppsTools, summary } from './catalog/AppsPage';
import { newAgentRows } from './chief/settings';
import { goalStrings } from './goals/strings';
import { NewAgentsCard } from './NewAgentsCard';
import { presenceStrings } from './presence/strings';
import { agentsStore } from './store';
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

/** Rows about the chief of staff exist only while there is one. */
const seeChief = (): void =>
  setFact(
    'chief',
    agentsStore.get().agents.some((agent) => agent.primary),
  );
agentsStore.subscribe(seeChief);
seeChief();

/** What an agent the person makes starts with. */
export const agentsSection: SettingsSection = {
  id: 'agents',
  // The card heads itself.
  label: () => '',
  rows: [],
  Component: NewAgentsCard,
  entries: () =>
    (
      [
        ['new-model', 'fieldModel', ['effort', 'mode', 'esfuerzo', 'modo']],
        ['new-level', 'permission', ['permission', 'ask', 'permiso', 'preguntar']],
      ] as const
    ).map(([row, title, terms]) => ({
      key: `agents/${row}`,
      kind: 'live',
      page: 'agents',
      row,
      title: wordsOf(title),
      terms: [agentsStrings.en.settingsNew, agentsStrings.es.settingsNew, ...terms],
    })),
};

export const agentsRoutinesSection: SettingsSection = {
  id: 'agents-routines',
  page: 'agents',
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

/** What the chief of staff says without being asked. */
export const agentsNoticesSection: SettingsSection = {
  id: 'agents-notices',
  page: 'agents',
  label: wordsOf('settingsNotices'),
  rows: [
    settingRow({
      id: 'check-ins',
      setting: 'agents.checkIns',
      label: wordsOf('settingsCheckIns'),
      tooltip: wordsOf('settingsCheckInsTip'),
      control: { kind: 'toggle' },
      visible: (context) => context.has('chief'),
    }),
    settingRow({
      id: 'speaks-first',
      setting: 'presence.speaksFirst',
      label: (language) => presenceStrings[language].speaksFirst,
      tooltip: wordsOf('settingsSpeaksTip'),
      control: {
        kind: 'choice',
        look: 'select',
        options: [
          { value: 'back', label: (language) => presenceStrings[language].speaksBack },
          { value: 'daily', label: (language) => presenceStrings[language].speaksDaily },
          { value: 'never', label: (language) => presenceStrings[language].speaksNever },
        ],
      },
      visible: (context) => context.has('chief'),
    }),
  ],
};

// The engine's own limits, on Advanced: they hold for every agent and nobody sets them to work.
export const agentsMemorySection: SettingsSection = {
  id: 'agents-memory',
  page: 'advanced',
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
  page: 'advanced',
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
  page: 'advanced',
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
      control: {
        kind: 'stepper',
        min: 1,
        max: 12,
        unit: (language) => goalStrings[language].settingsAtOnceUnit,
      },
    }),
    ...newAgentRows,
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
