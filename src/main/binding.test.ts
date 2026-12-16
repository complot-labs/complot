import { describe, expect, it } from 'vitest';
import { matchesBinding } from './binding';

const press = (
  key: string,
  mods: Partial<Record<'control' | 'shift' | 'alt' | 'meta', boolean>> = {},
) => ({
  key,
  control: false,
  shift: false,
  alt: false,
  meta: false,
  ...mods,
});

describe('a key press against a binding', () => {
  it('matches a plain key and nothing else', () => {
    expect(matchesBinding('F11', press('F11'))).toBe(true);
    expect(matchesBinding('F11', press('F10'))).toBe(false);
    expect(matchesBinding('F11', press('F11', { control: true }))).toBe(false);
    expect(matchesBinding('F11', press('F11', { shift: true }))).toBe(false);
  });

  it('matches modifiers exactly, in any order, whatever the letter case', () => {
    expect(matchesBinding('Ctrl+Shift+K', press('k', { control: true, shift: true }))).toBe(true);
    expect(matchesBinding('Shift+Ctrl+K', press('K', { control: true, shift: true }))).toBe(true);
    expect(matchesBinding('Ctrl+Shift+K', press('k', { control: true }))).toBe(false);
    expect(matchesBinding('Ctrl+K', press('k', { control: true, alt: true }))).toBe(false);
  });

  it('reads the plus key and the space bar', () => {
    expect(matchesBinding('Ctrl++', press('+', { control: true }))).toBe(true);
    expect(matchesBinding('Ctrl+Space', press(' ', { control: true }))).toBe(true);
  });

  it('matches nothing for an empty or broken binding', () => {
    expect(matchesBinding('', press('F11'))).toBe(false);
    expect(matchesBinding('Ctrl', press('Control', { control: true }))).toBe(false);
    expect(matchesBinding('Hyper+F11', press('F11'))).toBe(false);
  });
});
