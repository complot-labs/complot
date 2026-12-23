import type { ShortcutDefinition } from '../../lib/shortcuts';
import { dictation } from './dictation';
import { voiceStrings } from './strings';

/**
 * Dictation from the keyboard. The dispatcher only sees the press; the
 * release (for hold-to-talk) is watched here until every key of the chord
 * is up.
 */
function pressFromKeyboard(): void {
  dictation.press();
  const onKeyUp = (): void => {
    window.removeEventListener('keyup', onKeyUp, { capture: true });
    window.removeEventListener('blur', onKeyUp);
    dictation.release();
  };
  window.addEventListener('keyup', onKeyUp, { capture: true });
  // Focus leaving the window swallows the key-up: count it as one.
  window.addEventListener('blur', onKeyUp);
}

export const voiceShortcuts = {
  'voice.dictate': {
    binding: 'Ctrl+M',
    scope: 'global',
    overPrograms: true,
    label: (language) => voiceStrings[language].dictate,
    run: pressFromKeyboard,
  },
} satisfies Record<string, ShortcutDefinition>;
