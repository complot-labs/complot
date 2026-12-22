/** The section's entries in the command palette. Registered once, when the section loads. */
import { getSetting } from '../../lib/settings';
import { commandPalette } from '../../ui/palette-store';
import { isPanelOpen, shell } from '../shell';
import { importAgent, setPaused } from './actions';
import { openScreen } from './place';
import { openSchedule } from './schedule/store';
import { scheduleStrings } from './schedule/strings';
import { stepAgent } from './shortcuts';
import { agentOf, agentsStore, openCreate, showPanelTab } from './store';
import { agentsStrings } from './strings';

const here = (): boolean => getSetting('workspace.section') === 'agents';
const selected = () => {
  const state = agentsStore.get();
  return agentOf(state, state.selectedId);
};
const openPanel = (tab: 'browser' | 'details'): void => {
  showPanelTab(tab);
  if (!isPanelOpen()) shell.togglePanel();
};

commandPalette.register(
  {
    id: 'agents.new',
    title: (language) => agentsStrings[language].newAgent,
    group: (language) => agentsStrings[language].agents,
    icon: 'plus',
    shortcut: 'agents.new',
    keywords: ['agent', 'agente', 'create', 'crear'],
    run: () => {
      shell.showSection('agents');
      openCreate();
    },
  },
  {
    id: 'agents.needs',
    title: (language) => agentsStrings[language].needsYou(0),
    group: (language) => agentsStrings[language].agents,
    icon: 'list-checks',
    keywords: ['waiting', 'answer', 'review', 'pendiente', 'responder', 'revisar'],
    when: () => agentsStore.get().agents.length > 0,
    run: () => {
      shell.showSection('agents');
      openScreen('needs');
    },
  },
  {
    id: 'agents.schedule',
    title: (language) => scheduleStrings[language].openSchedule,
    group: (language) => agentsStrings[language].agents,
    icon: 'calendar-clock',
    shortcut: 'agents.schedule',
    keywords: ['schedule', 'routines', 'agenda', 'rutinas', 'calendar', 'calendario'],
    run: () => {
      shell.showSection('agents');
      openSchedule();
    },
  },
  {
    id: 'agents.import',
    title: (language) => agentsStrings[language].cmdImport,
    group: (language) => agentsStrings[language].agents,
    icon: 'download',
    run: () => {
      shell.showSection('agents');
      importAgent();
    },
  },
  {
    id: 'agents.pause',
    title: (language) => agentsStrings[language].cmdPause,
    group: (language) => agentsStrings[language].agents,
    icon: 'circle-pause',
    when: () => here() && selected() !== null,
    run: () => {
      const agent = selected();
      if (agent !== null) void setPaused(agent, !agent.paused);
    },
  },
  {
    id: 'agents.next',
    title: (language) => agentsStrings[language].cmdNextAgent,
    group: (language) => agentsStrings[language].agents,
    icon: 'arrow-down',
    shortcut: 'agents.next',
    when: () => here() && agentsStore.get().agents.length > 1,
    run: () => stepAgent(1),
  },
  {
    id: 'agents.previous',
    title: (language) => agentsStrings[language].cmdPreviousAgent,
    group: (language) => agentsStrings[language].agents,
    icon: 'arrow-up',
    shortcut: 'agents.previous',
    when: () => here() && agentsStore.get().agents.length > 1,
    run: () => stepAgent(-1),
  },
  {
    id: 'agents.browser',
    title: (language) => agentsStrings[language].showBrowser,
    group: (language) => agentsStrings[language].agents,
    icon: 'globe',
    keywords: ['pages', 'páginas', 'computer', 'computadora'],
    when: () => here() && selected() !== null,
    run: () => openPanel('browser'),
  },
  {
    id: 'agents.details',
    title: (language) => agentsStrings[language].showDetails,
    group: (language) => agentsStrings[language].agents,
    icon: 'sliders',
    when: () => here() && selected() !== null,
    run: () => openPanel('details'),
  },
);
