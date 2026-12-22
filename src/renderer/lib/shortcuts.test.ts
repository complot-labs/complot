import { describe, expect, it } from 'vitest';
import {
  findShortcut,
  type KeyLike,
  matchesChord,
  parseBinding,
  type ShortcutDefinition,
} from './shortcuts';

const key = (overrides: Partial<KeyLike>): KeyLike => ({
  key: '',
  code: '',
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...overrides,
});

describe('shortcuts', () => {
  it('parses bindings', () => {
    expect(parseBinding('Ctrl+Shift+K')).toEqual({
      ctrl: true,
      shift: true,
      alt: false,
      meta: false,
      key: 'k',
    });
    expect(parseBinding('Ctrl+,').key).toBe(',');
    expect(parseBinding('Ctrl++').key).toBe('+');
  });

  it('matches by character or by physical key', () => {
    const chord = parseBinding('Ctrl+B');
    expect(matchesChord(chord, key({ key: 'b', code: 'KeyB', ctrlKey: true }))).toBe(true);
    expect(matchesChord(chord, key({ key: 'и', code: 'KeyB', ctrlKey: true }))).toBe(true);
    expect(matchesChord(chord, key({ key: 'b', code: 'KeyB' }))).toBe(false);
    expect(
      matchesChord(chord, key({ key: 'B', code: 'KeyB', ctrlKey: true, shiftKey: true })),
    ).toBe(false);
    expect(
      matchesChord(parseBinding('Ctrl+1'), key({ key: '&', code: 'Digit1', ctrlKey: true })),
    ).toBe(true);
  });

  it('respects scope and open dialogs', () => {
    const run = () => undefined;
    const registry: Record<string, ShortcutDefinition> = {
      global: { binding: 'Ctrl+,', scope: 'global', inDialogs: true, label: () => '', run },
      code: { binding: 'Ctrl+K', scope: 'code', label: () => '', run },
    };
    const press = key({ key: 'k', code: 'KeyK', ctrlKey: true });
    expect(findShortcut(registry, press, { section: () => 'code', modalOpen: () => false })).toBe(
      registry.code,
    );
    expect(
      findShortcut(registry, press, { section: () => 'agents', modalOpen: () => false }),
    ).toBeUndefined();
    expect(
      findShortcut(registry, press, { section: () => 'code', modalOpen: () => true }),
    ).toBeUndefined();
    const comma = key({ key: ',', code: 'Comma', ctrlKey: true });
    expect(findShortcut(registry, comma, { section: () => 'agents', modalOpen: () => true })).toBe(
      registry.global,
    );
  });

  it('leaves the keys alone while what has the focus answers them itself', () => {
    let here = false;
    const registry: Record<string, ShortcutDefinition> = {
      find: {
        binding: 'Ctrl+F',
        scope: 'code',
        label: () => '',
        run: () => undefined,
        when: () => here,
      },
    };
    const press = key({ key: 'f', code: 'KeyF', ctrlKey: true });
    const context = { section: () => 'code' as const, modalOpen: () => false };
    expect(findShortcut(registry, press, context)).toBeUndefined();
    here = true;
    expect(findShortcut(registry, press, context)).toBe(registry.find);
  });
});
