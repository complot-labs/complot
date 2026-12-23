import type { ShortcutDefinition } from '../../lib/shortcuts';
import { runPrimary } from './primary';
import { shipStrings } from './strings';

/** The git action of the thread on screen, from the keyboard: the same press as its button. */
export const shipShortcuts = {
  'ship.run': {
    binding: 'Ctrl+Shift+Enter',
    scope: 'chat',
    label: (language) => shipStrings[language].shipCommand,
    run: runPrimary,
  },
} satisfies Record<string, ShortcutDefinition>;
