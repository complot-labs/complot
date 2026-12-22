import { describe, expect, it } from 'vitest';
import {
  findShortcut,
  inScope,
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
    expect(findShortcut(registry, press, { place: () => 'code', modalOpen: () => false })).toBe(
      registry.code,
    );
    expect(
      findShortcut(registry, press, { place: () => 'agents', modalOpen: () => false }),
    ).toBeUndefined();
    expect(
      findShortcut(registry, press, { place: () => 'code', modalOpen: () => true }),
    ).toBeUndefined();
    const comma = key({ key: ',', code: 'Comma', ctrlKey: true });
    expect(findShortcut(registry, comma, { place: () => 'agents', modalOpen: () => true })).toBe(
      registry.global,
    );
  });

  it('tells the two views of Code apart', () => {
    expect(inScope('code', 'code') && inScope('code', 'terminals')).toBe(true);
    expect(inScope('chat', 'code')).toBe(true);
    expect(inScope('chat', 'terminals')).toBe(false);
    expect(inScope('terminals', 'terminals')).toBe(true);
    expect(inScope('terminals', 'code')).toBe(false);
    expect(inScope('code', 'agents') || inScope('chat', 'agents')).toBe(false);
  });

  it('gives a program its own keys, and keeps the few that stand over it', () => {
    const run = () => undefined;
    const registry: Record<string, ShortcutDefinition> = {
      sidebar: { binding: 'Ctrl+B', scope: 'global', label: () => '', run },
      palette: { binding: 'Ctrl+K', scope: 'global', overPrograms: true, label: () => '', run },
      files: { binding: 'Ctrl+Shift+E', scope: 'code', label: () => '', run },
    };
    let program = true;
    const context = {
      place: () => 'terminals' as const,
      modalOpen: () => false,
      inProgram: () => program,
    };
    const b = key({ key: 'b', code: 'KeyB', ctrlKey: true });
    expect(findShortcut(registry, b, context)).toBeUndefined();
    const k = key({ key: 'k', code: 'KeyK', ctrlKey: true });
    expect(findShortcut(registry, k, context)).toBe(registry.palette);
    const e = key({ key: 'E', code: 'KeyE', ctrlKey: true, shiftKey: true });
    expect(findShortcut(registry, e, context)).toBe(registry.files);
    program = false;
    expect(findShortcut(registry, b, context)).toBe(registry.sidebar);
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
    const context = { place: () => 'code' as const, modalOpen: () => false };
    expect(findShortcut(registry, press, context)).toBeUndefined();
    here = true;
    expect(findShortcut(registry, press, context)).toBe(registry.find);
  });
});
