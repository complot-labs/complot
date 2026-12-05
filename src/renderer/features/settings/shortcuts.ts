import type { ShortcutDefinition } from '../../lib/shortcuts';
import { toggleSettings } from './dialog-store';
import { settingsStrings } from './strings';

export const settingsShortcuts = {
  'settings.open': {
    binding: 'Ctrl+,',
    scope: 'global',
    inDialogs: true,
    label: (language) => settingsStrings[language].openSettings,
    run: toggleSettings,
  },
} satisfies Record<string, ShortcutDefinition>;
