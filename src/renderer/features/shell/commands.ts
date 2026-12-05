import { commandPalette } from '../../ui/palette-store';
import { openSettings } from '../settings/dialog-store';
import { hasPanel, showSection, togglePanel, toggleSidebar } from './state';
import { shellStrings } from './strings';

/** The shell's own entries in the command palette. Registered once, when the shell loads. */
commandPalette.register(
  {
    id: 'shell.toggleSidebar',
    title: (language) => shellStrings[language].toggleSidebar,
    group: (language) => shellStrings[language].groupView,
    icon: 'panel-left',
    shortcut: 'shell.toggleSidebar',
    keywords: ['sidebar', 'barra'],
    run: toggleSidebar,
  },
  {
    id: 'shell.togglePanel',
    title: (language) => shellStrings[language].togglePanel,
    group: (language) => shellStrings[language].groupView,
    icon: 'panel-right',
    shortcut: 'shell.togglePanel',
    when: hasPanel,
    run: togglePanel,
  },
  {
    id: 'shell.showCode',
    title: (language) => shellStrings[language].showCode,
    group: (language) => shellStrings[language].groupView,
    icon: 'code',
    shortcut: 'shell.showCode',
    run: () => showSection('code'),
  },
  {
    id: 'shell.showAgents',
    title: (language) => shellStrings[language].showAgents,
    group: (language) => shellStrings[language].groupView,
    icon: 'bot',
    shortcut: 'shell.showAgents',
    run: () => showSection('agents'),
  },
  {
    id: 'settings.open',
    title: (language) => shellStrings[language].settings,
    group: (language) => shellStrings[language].groupApp,
    icon: 'settings',
    shortcut: 'settings.open',
    keywords: ['preferences', 'preferencias', 'configuración'],
    run: () => openSettings(),
  },
);
