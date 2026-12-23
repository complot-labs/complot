import { FULL_SCREEN_BINDING } from '../../../shared/shortcuts';
import type { ShortcutDefinition } from '../../lib/shortcuts';
import { isModalOpen } from '../../ui/modal-state';
import { commandPalette } from '../../ui/palette-store';
import { settingsDialog } from '../settings/dialog-store';
import { toggleFullScreen } from './fullscreen';
import { showSection, togglePanel, toggleSidebar } from './state';
import { shellStrings } from './strings';

export const shellShortcuts = {
  'shell.showCode': {
    binding: 'Ctrl+1',
    scope: 'global',
    label: (language) => shellStrings[language].showCode,
    run: () => showSection('code'),
  },
  'shell.showAgents': {
    binding: 'Ctrl+2',
    scope: 'global',
    label: (language) => shellStrings[language].showAgents,
    run: () => showSection('agents'),
  },
  'shell.toggleSidebar': {
    binding: 'Ctrl+B',
    scope: 'global',
    label: (language) => shellStrings[language].toggleSidebar,
    run: toggleSidebar,
  },
  'shell.togglePanel': {
    binding: 'Ctrl+Alt+B',
    scope: 'global',
    label: (language) => shellStrings[language].togglePanel,
    run: togglePanel,
  },
  'shell.fullScreen': {
    // Main takes this key before the page does (src/main/binding.ts); this entry names it in
    // Settings and serves the palette.
    binding: FULL_SCREEN_BINDING,
    scope: 'global',
    label: (language) => shellStrings[language].fullScreen,
    run: toggleFullScreen,
  },
  'shell.commandPalette': {
    binding: 'Ctrl+K',
    scope: 'global',
    // It must be able to close itself; it never opens over another dialog.
    inDialogs: true,
    overPrograms: true,
    label: (language) => shellStrings[language].commandPalette,
    run: () => {
      if (commandPalette.isOpen()) commandPalette.close();
      else if (!isModalOpen() && !settingsDialog.get().open) commandPalette.open();
    },
  },
} satisfies Record<string, ShortcutDefinition>;
