import { describe, expect, it } from 'vitest';
import { acceleratorOf, voiceSettings } from './voice';

describe('voice settings', () => {
  it('remembers a microphone by id and label', () => {
    const { parse } = voiceSettings.microphone;
    expect(parse(null)).toBeNull();
    expect(parse({ id: 'abc', label: 'USB mic' })).toEqual({ id: 'abc', label: 'USB mic' });
    expect(parse({ id: 1, label: 'x' })).toBeUndefined();
  });

  it('has no model or language to choose: one model finds the language itself', () => {
    expect('model' in voiceSettings).toBe(false);
    expect('languages' in voiceSettings).toBe(false);
    expect(voiceSettings.echoCancellation.default).toBe(false);
    expect(voiceSettings.globalShortcut.default).toBe(false);
    expect(voiceSettings.micReady.default).toBe('focused');
  });
});

describe('the keys of the shortcut outside Complot', () => {
  it('needs Ctrl, Alt or Win with one key, and names it as the system does', () => {
    expect(acceleratorOf('Ctrl+Alt+Space')).toBe('Ctrl+Alt+Space');
    expect(acceleratorOf('Ctrl+Alt+Shift+F9')).toBe('Ctrl+Alt+Shift+F9');
    expect(acceleratorOf('Meta+K')).toBe('Super+K');
    expect(acceleratorOf('Alt+ArrowLeft')).toBe('Alt+Left');
    expect(acceleratorOf('Ctrl++')).toBe('Ctrl+Plus');
    expect(acceleratorOf('Ctrl+Enter')).toBe('Ctrl+Return');
    expect(acceleratorOf('F9')).toBeNull();
    expect(acceleratorOf('Shift+K')).toBeNull();
    expect(acceleratorOf('Ctrl+Alt')).toBeNull();
    expect(acceleratorOf('Ctrl+Dead')).toBeNull();
  });

  it('is a setting of its own that refuses keys the system cannot take', () => {
    const { parse } = voiceSettings.globalKeys;
    expect(voiceSettings.globalKeys.default).toBe('Ctrl+Alt+Space');
    expect(parse('Ctrl+Alt+Shift+F9')).toBe('Ctrl+Alt+Shift+F9');
    expect(parse('F9')).toBeUndefined();
    expect(parse(42)).toBeUndefined();
  });
});
