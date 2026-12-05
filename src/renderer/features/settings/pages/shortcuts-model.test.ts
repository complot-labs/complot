import { describe, expect, it } from 'vitest';
import type { KeyLike, ShortcutDefinition } from '../../../lib/shortcuts';
import {
  altGrRisk,
  bindingFromEvent,
  bindingProblem,
  canonical,
  conflictsOf,
  detectLayout,
  entriesOf,
  filterEntries,
  modifiersOf,
  pruned,
  replaceBinding,
  takenBy,
  withBinding,
} from './shortcuts-model';

const press = (key: string, code: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key,
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

const define = (
  binding: string,
  scope: ShortcutDefinition['scope'],
  en: string,
  es: string,
): ShortcutDefinition => ({
  binding,
  scope,
  label: (language) => (language === 'es' ? es : en),
  run: () => undefined,
});

const registry = {
  'shell.palette': define('Ctrl+K', 'global', 'Command palette', 'Paleta de comandos'),
  'shell.sidebar': define('Ctrl+B', 'global', 'Toggle sidebar', 'Mostrar u ocultar la barra'),
  'code.find': define('Ctrl+F', 'code', 'Find in thread', 'Buscar en el hilo'),
  'agents.find': define('Ctrl+F', 'agents', 'Find an agent', 'Buscar un agente'),
};

describe('a key press as a binding', () => {
  it('names letters and digits by the physical key', () => {
    expect(bindingFromEvent(press('k', 'KeyK', { ctrlKey: true }))).toBe('Ctrl+K');
    // Shift changes the character a digit types, not the key it is.
    expect(bindingFromEvent(press('!', 'Digit1', { ctrlKey: true, shiftKey: true }))).toBe(
      'Ctrl+Shift+1',
    );
    // AltGr on a Spanish keyboard types @ with the 2 key: the binding is still the 2 key.
    expect(bindingFromEvent(press('@', 'Digit2', { ctrlKey: true, altKey: true }))).toBe(
      'Ctrl+Alt+2',
    );
  });

  it('writes the modifiers in one order', () => {
    const event = press('p', 'KeyP', {
      metaKey: true,
      shiftKey: true,
      altKey: true,
      ctrlKey: true,
    });
    expect(modifiersOf(event)).toEqual(['Ctrl', 'Alt', 'Shift', 'Meta']);
    expect(bindingFromEvent(event)).toBe('Ctrl+Alt+Shift+Meta+P');
  });

  it('is nothing while only modifiers are down', () => {
    expect(bindingFromEvent(press('Control', 'ControlLeft', { ctrlKey: true }))).toBeNull();
    expect(
      bindingFromEvent(press('AltGraph', 'AltRight', { ctrlKey: true, altKey: true })),
    ).toBeNull();
    expect(bindingFromEvent(press('Dead', 'BracketLeft'))).toBeNull();
  });

  it('names the other keys by what they are', () => {
    expect(bindingFromEvent(press(',', 'Comma', { ctrlKey: true }))).toBe('Ctrl+,');
    expect(bindingFromEvent(press(' ', 'Space', { ctrlKey: true }))).toBe('Ctrl+Space');
    expect(bindingFromEvent(press('ArrowUp', 'ArrowUp', { altKey: true }))).toBe('Alt+ArrowUp');
    expect(bindingFromEvent(press('F5', 'F5'))).toBe('F5');
    expect(bindingFromEvent(press('7', 'Numpad7', { ctrlKey: true }))).toBe('Ctrl+7');
  });

  it('has one spelling per chord', () => {
    expect(canonical('ctrl+k')).toBe(canonical('Ctrl+K'));
    expect(canonical('Shift+Ctrl+K')).toBe(canonical('Ctrl+Shift+K'));
    expect(canonical('')).toBe('');
  });

  it('needs Ctrl, Alt or Meta unless it is a function key', () => {
    expect(bindingProblem('K')).toBe('needsModifier');
    expect(bindingProblem('Shift+K')).toBe('needsModifier');
    expect(bindingProblem('Ctrl+K')).toBeNull();
    expect(bindingProblem('Alt+ArrowUp')).toBeNull();
    expect(bindingProblem('F5')).toBeNull();
    expect(bindingProblem('Shift+F12')).toBeNull();
  });
});

describe('conflicts', () => {
  it('sees none in a registry where two sections share keys', () => {
    // Code and Agents never apply at once, so they may share Ctrl+F.
    expect(conflictsOf(entriesOf(registry, {})).size).toBe(0);
  });

  it('finds who has the keys where a scope applies', () => {
    const entries = entriesOf(registry, {});
    expect(takenBy(entries, 'ctrl+k', 'code', 'code.find').map((entry) => entry.id)).toEqual([
      'shell.palette',
    ]);
    // A global shortcut collides with both sections.
    expect(takenBy(entries, 'Ctrl+F', 'global', 'shell.sidebar').map((entry) => entry.id)).toEqual([
      'code.find',
      'agents.find',
    ]);
    expect(takenBy(entries, 'Ctrl+F', 'code', 'code.find')).toEqual([]);
    expect(takenBy(entries, '', 'global', 'x')).toEqual([]);
  });

  it('lists both sides of a conflict', () => {
    const entries = entriesOf(registry, { 'shell.sidebar': 'Ctrl+K' });
    expect([...conflictsOf(entries).keys()].sort()).toEqual(['shell.palette', 'shell.sidebar']);
  });
});

describe('changing a binding', () => {
  it('stores a change and forgets one that equals the default', () => {
    const changed = withBinding(registry, {}, 'shell.sidebar', 'Ctrl+Shift+B');
    expect(changed).toEqual({ 'shell.sidebar': 'Ctrl+Shift+B' });
    expect(withBinding(registry, changed, 'shell.sidebar', 'ctrl+b')).toEqual({});
    const entry = entriesOf(registry, changed).find((item) => item.id === 'shell.sidebar');
    expect(entry).toMatchObject({
      binding: 'Ctrl+Shift+B',
      changed: true,
      defaultBinding: 'Ctrl+B',
    });
  });

  it('leaves a shortcut without keys', () => {
    const none = withBinding(registry, {}, 'shell.palette', '');
    expect(none).toEqual({ 'shell.palette': '' });
    expect(entriesOf(registry, none).find((item) => item.id === 'shell.palette')?.binding).toBe('');
  });

  it('replaces: the keys go to one shortcut and leave the ones that had them', () => {
    const next = replaceBinding(registry, {}, 'shell.sidebar', 'Ctrl+K', ['shell.palette']);
    expect(next).toEqual({ 'shell.palette': '', 'shell.sidebar': 'Ctrl+K' });
    expect(conflictsOf(entriesOf(registry, next)).size).toBe(0);
  });

  it('drops overrides that repeat a default or name a shortcut that is gone', () => {
    expect(
      pruned(registry, {
        'shell.palette': 'Ctrl+K',
        'gone.thing': 'Ctrl+G',
        'code.find': 'Ctrl+H',
      }),
    ).toEqual({ 'code.find': 'Ctrl+H' });
  });
});

describe('AltGr', () => {
  const layout = (keys: Record<string, string>) => ({ get: (code: string) => keys[code] });

  it('tells keyboards apart by a few keys', () => {
    expect(detectLayout(layout({ KeyQ: 'q', Semicolon: ';', Backslash: '\u005c' }))).toBe('us');
    expect(detectLayout(layout({ KeyQ: 'q', Semicolon: ';', Backslash: '#' }))).toBe('uk');
    expect(detectLayout(layout({ KeyQ: 'q', Semicolon: 'ñ', Backquote: 'º' }))).toBe('es');
    expect(detectLayout(layout({ KeyQ: 'q', Semicolon: 'ñ', Backquote: '|' }))).toBe('latam');
    expect(detectLayout(layout({ KeyQ: 'q', KeyY: 'z', Semicolon: 'ö' }))).toBe('de');
    expect(detectLayout(layout({ KeyQ: 'a', KeyW: 'z' }))).toBe('fr');
    expect(detectLayout(layout({ KeyQ: 'й' }))).toBeNull();
  });

  it('says what a Ctrl+Alt binding would stop typing', () => {
    expect(altGrRisk('Ctrl+Alt+2', 'es')).toEqual({ kind: 'types', character: '@' });
    expect(altGrRisk('Ctrl+Alt+Q', 'de')).toEqual({ kind: 'types', character: '@' });
    expect(altGrRisk('Ctrl+Alt+B', 'es')).toBeNull();
  });

  it('claims nothing it does not know', () => {
    // A US keyboard has no AltGr; without Alt there is no AltGr either.
    expect(altGrRisk('Ctrl+Alt+2', 'us')).toBeNull();
    expect(altGrRisk('Ctrl+2', 'es')).toBeNull();
    // The system does not say which keyboard it is: nothing is claimed.
    expect(altGrRisk('Ctrl+Alt+2', undefined)).toBeNull();
    // A keyboard not known here: Ctrl+Alt may be AltGr, and that is all that is said.
    expect(altGrRisk('Ctrl+Alt+2', null)).toEqual({ kind: 'unknown' });
    expect(altGrRisk('', 'es')).toBeNull();
  });
});

describe('the filter', () => {
  const entries = entriesOf(registry, {});
  const ids = (query: string) => filterEntries(entries, query).map((entry) => entry.id);

  it('finds by name in either language, without accents or case', () => {
    expect(ids('PALETTE')).toEqual(['shell.palette']);
    expect(ids('paleta')).toEqual(['shell.palette']);
    expect(ids('buscar')).toEqual(['code.find', 'agents.find']);
  });

  it('finds by keys, written with plus signs or spaces', () => {
    expect(ids('ctrl+b')).toEqual(['shell.sidebar']);
    expect(ids('ctrl f')).toEqual(['code.find', 'agents.find']);
  });

  it('needs every word, and gives everything back for nothing', () => {
    expect(ids('find agent')).toEqual(['agents.find']);
    expect(ids('find nothing')).toEqual([]);
    expect(ids('  ')).toHaveLength(4);
  });
});
