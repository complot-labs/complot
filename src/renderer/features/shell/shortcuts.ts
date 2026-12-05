import { getSetting, setSetting } from '../../lib/settings';
import type { ShortcutDefinition } from '../../lib/shortcuts';
import { shellStrings } from './strings';

export const shellShortcuts = {
  'shell.showCode': {
    binding: 'Ctrl+1',
    scope: 'global',
    label: (language) => shellStrings[language].showCode,
    run: () => void setSetting('workspace.section', 'code'),
  },
  'shell.showAgents': {
    binding: 'Ctrl+2',
    scope: 'global',
    label: (language) => shellStrings[language].showAgents,
    run: () => void setSetting('workspace.section', 'agents'),
  },
  'shell.toggleSidebar': {
    binding: 'Ctrl+B',
    scope: 'global',
    label: (language) => shellStrings[language].toggleSidebar,
    run: () =>
      void setSetting('workspace.sidebarCollapsed', !getSetting('workspace.sidebarCollapsed')),
  },
} satisfies Record<string, ShortcutDefinition>;
