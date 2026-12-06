import { describe, expect, it } from 'vitest';
import { dictationReset } from './row-reset';

const DEFAULT_KEYS = 'Ctrl+M';

describe('the reset of the voice Shortcut row', () => {
  it('does not exist while the keys and the way they act are the defaults', () => {
    expect(dictationReset('auto', {}, DEFAULT_KEYS)).toBeNull();
    // An override that only repeats the default, written another way, is no change.
    expect(dictationReset('auto', { 'voice.dictate': 'ctrl+m' }, DEFAULT_KEYS)).toBeNull();
  });

  it('exists once the chord was chosen, and puts the default keys back', () => {
    const overrides = { 'voice.dictate': 'Ctrl+Shift+D', 'shell.toggleSidebar': 'Ctrl+J' };
    expect(dictationReset('auto', overrides, DEFAULT_KEYS)).toEqual({
      mode: 'auto',
      // Every other shortcut keeps its keys.
      overrides: { 'shell.toggleSidebar': 'Ctrl+J' },
    });
  });

  it('exists once the way the keys act was chosen, and puts it back', () => {
    expect(dictationReset('hold', {}, DEFAULT_KEYS)).toEqual({ mode: 'auto', overrides: {} });
  });

  it('counts keys taken away as a choice too', () => {
    expect(dictationReset('auto', { 'voice.dictate': '' }, DEFAULT_KEYS)).toEqual({
      mode: 'auto',
      overrides: {},
    });
  });
});
