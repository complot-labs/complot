import { describe, expect, it } from 'vitest';
import type { ShortcutEntry } from '../settings/pages/shortcuts-model';
import { globalKeysProblem } from './global-keys';

const entry = (id: string, binding: string): ShortcutEntry => ({
  id,
  label: () => id,
  scope: 'code',
  defaultBinding: binding,
  binding,
  changed: false,
});

const entries = [entry('palette.open', 'Ctrl+K'), entry('thread.new', 'Ctrl+N')];

describe('the keys of the shortcut outside Complot', () => {
  it('takes Ctrl, Alt or Win with a key', () => {
    expect(globalKeysProblem('Ctrl+Alt+Shift+F9', entries)).toBeNull();
    expect(globalKeysProblem('Meta+Shift+D', entries)).toBeNull();
  });

  it('refuses a key alone, a function key alone, or Shift with a key', () => {
    expect(globalKeysProblem('F9', entries)).toEqual({ kind: 'needsModifier' });
    expect(globalKeysProblem('Shift+K', entries)).toEqual({ kind: 'needsModifier' });
    expect(globalKeysProblem('Backspace', entries)).toEqual({ kind: 'needsModifier' });
  });

  it('refuses keys Complot already answers to, naming which', () => {
    const problem = globalKeysProblem('ctrl+k', entries);
    expect(problem?.kind).toBe('own');
    expect(problem?.kind === 'own' ? problem.entry.id : null).toBe('palette.open');
  });

  it('refuses keys the system cannot register', () => {
    expect(globalKeysProblem('Ctrl+CapsLock', entries)).toEqual({ kind: 'unsupported' });
  });
});
