import type { Language } from '../../../../shared/i18n';
import { type BindingOverrides, isBinding } from '../../../../shared/shortcuts';
import {
  effectiveBinding,
  type KeyLike,
  parseBinding,
  type ShortcutDefinition,
  type ShortcutScope,
  scopesMeet,
} from '../../../lib/shortcuts';

/**
 * The rules of the Shortcuts page, apart from its interface: how a key press
 * becomes a binding, which bindings collide, and what a binding would take
 * away from the keyboard in front of the person.
 */

export interface ShortcutEntry {
  readonly id: string;
  readonly label: (language: Language) => string;
  readonly scope: ShortcutScope;
  readonly defaultBinding: string;
  /** The keys it answers to now; empty when it has none. */
  readonly binding: string;
  readonly changed: boolean;
  /** It steps aside for another shortcut on the same keys (`ShortcutDefinition.yields`). */
  readonly yields?: boolean;
}

type Registry = Readonly<Record<string, ShortcutDefinition>>;

export function entriesOf(registry: Registry, overrides: BindingOverrides): ShortcutEntry[] {
  return Object.entries(registry).map(([id, definition]) => {
    const binding = effectiveBinding(id, definition, overrides);
    return {
      id,
      label: definition.label,
      scope: definition.scope,
      defaultBinding: definition.binding,
      binding,
      changed: canonical(binding) !== canonical(definition.binding),
      ...(definition.yields === true ? { yields: true } : {}),
    };
  });
}

// ------------------------------------------------------------------ bindings

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS']);

const NAMED: Readonly<Record<string, string>> = {
  ' ': 'Space',
  Spacebar: 'Space',
  Esc: 'Escape',
  Del: 'Delete',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
};

/** The key of a press, as bindings name it: the physical letter or digit, else the key's own name. */
function keyName(event: KeyLike): string | null {
  if (MODIFIER_KEYS.has(event.key) || event.key === 'Dead' || event.key === 'Unidentified') {
    return null;
  }
  const physical = /^(?:Key|Digit)(.)$/.exec(event.code)?.[1];
  if (physical !== undefined) return physical.toUpperCase();
  const numpad = /^Numpad(\d)$/.exec(event.code)?.[1];
  if (numpad !== undefined) return numpad;
  const named = NAMED[event.key] ?? event.key;
  if (named.length === 1) return /\s/.test(named) ? null : named.toUpperCase();
  return named;
}

/** The modifiers held in a press, in the order bindings are written. */
export function modifiersOf(event: KeyLike): string[] {
  const parts: string[] = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Meta');
  return parts;
}

/** `Ctrl+Shift+K` for a key press; `null` while only modifiers are down. */
export function bindingFromEvent(event: KeyLike): string | null {
  const key = keyName(event);
  if (key === null) return null;
  const binding = [...modifiersOf(event), key].join('+');
  return isBinding(binding) ? binding : null;
}

/** One spelling per chord, so `ctrl+k` and `Ctrl+K` are the same binding. */
export function canonical(binding: string): string {
  if (binding === '') return '';
  const chord = parseBinding(binding);
  return [
    chord.ctrl ? 'ctrl' : '',
    chord.alt ? 'alt' : '',
    chord.shift ? 'shift' : '',
    chord.meta ? 'meta' : '',
    chord.key,
  ]
    .filter((part) => part !== '')
    .join('+');
}

const FUNCTION_KEY = /^f([1-9]|1\d|2[0-4])$/;

/**
 * Whether a binding may be given to a shortcut. A plain key or Shift with a
 * key would take typing away, so a binding needs Ctrl, Alt or Meta unless it
 * is a function key.
 */
export function bindingProblem(binding: string): 'needsModifier' | null {
  const chord = parseBinding(binding);
  if (chord.ctrl || chord.alt || chord.meta) return null;
  return FUNCTION_KEY.test(chord.key) ? null : 'needsModifier';
}

// ----------------------------------------------------------------- conflicts

/** The shortcuts that already answer to these keys where `scope` applies. */
export function takenBy(
  entries: readonly ShortcutEntry[],
  binding: string,
  scope: ShortcutScope,
  except: string,
): ShortcutEntry[] {
  const wanted = canonical(binding);
  if (wanted === '') return [];
  return entries.filter(
    (entry) =>
      entry.id !== except && canonical(entry.binding) === wanted && scopesMeet(entry.scope, scope),
  );
}

/** Every shortcut that shares its keys with another, with the ones it shares them with. */
export function conflictsOf(entries: readonly ShortcutEntry[]): Map<string, ShortcutEntry[]> {
  const conflicts = new Map<string, ShortcutEntry[]>();
  for (const entry of entries) {
    if (entry.yields === true && !entry.changed) continue;
    const others = takenBy(entries, entry.binding, entry.scope, entry.id).filter(
      (other) => other.yields !== true || other.changed,
    );
    if (others.length > 0) conflicts.set(entry.id, others);
  }
  return conflicts;
}

// ------------------------------------------------------------------- changes

/** The overrides with one shortcut bound to `binding` (`''` leaves it without keys). */
export function withBinding(
  registry: Registry,
  overrides: BindingOverrides,
  id: string,
  binding: string,
): BindingOverrides {
  const next: Record<string, string> = { ...overrides };
  const definition = registry[id];
  if (definition !== undefined && canonical(definition.binding) === canonical(binding)) {
    delete next[id];
  } else {
    next[id] = binding;
  }
  return next;
}

/** Gives the keys to one shortcut and takes them from the ones that had them. */
export function replaceBinding(
  registry: Registry,
  overrides: BindingOverrides,
  id: string,
  binding: string,
  from: readonly string[],
): BindingOverrides {
  let next = overrides;
  for (const other of from) next = withBinding(registry, next, other, '');
  return withBinding(registry, next, id, binding);
}

/** The overrides without the ones that only repeat a default or name a shortcut that is gone. */
export function pruned(registry: Registry, overrides: BindingOverrides): BindingOverrides {
  const next: Record<string, string> = {};
  for (const [id, binding] of Object.entries(overrides)) {
    const definition = registry[id];
    if (definition === undefined) continue;
    if (canonical(definition.binding) !== canonical(binding)) next[id] = binding;
  }
  return next;
}

// --------------------------------------------------------------------- AltGr
//
// On Windows the AltGr key is Ctrl+Alt. A shortcut on Ctrl+Alt+<key> takes
// away whatever AltGr types with that key on the keyboard in use: `@` on a
// German or a Latin American one, `[` on a Spanish one.

export type LayoutId = 'us' | 'es' | 'latam' | 'de' | 'fr' | 'uk' | 'it' | 'pt' | 'br';

/** What AltGr types with a physical key, per layout. Keys are `KeyboardEvent.code` values. */
const ALTGR: Readonly<Record<Exclude<LayoutId, 'us'>, Readonly<Record<string, string>>>> = {
  es: {
    Backquote: '\\',
    Digit1: '|',
    Digit2: '@',
    Digit3: '#',
    Digit4: '~',
    Digit5: '€',
    Digit6: '¬',
    KeyE: '€',
    BracketLeft: '[',
    BracketRight: ']',
    Quote: '{',
    Backslash: '}',
  },
  latam: { KeyQ: '@', Minus: '\\', BracketRight: '~', Quote: '^', Backslash: '`', Backquote: '¬' },
  de: {
    Digit2: '²',
    Digit3: '³',
    Digit7: '{',
    Digit8: '[',
    Digit9: ']',
    Digit0: '}',
    Minus: '\\',
    KeyQ: '@',
    KeyE: '€',
    BracketRight: '~',
    IntlBackslash: '|',
    KeyM: 'µ',
  },
  fr: {
    Digit2: '~',
    Digit3: '#',
    Digit4: '{',
    Digit5: '[',
    Digit6: '|',
    Digit7: '`',
    Digit8: '\\',
    Digit9: '^',
    Digit0: '@',
    Minus: ']',
    Equal: '}',
    KeyE: '€',
  },
  uk: { Digit4: '€', Backquote: '¦', KeyA: 'á', KeyE: 'é', KeyI: 'í', KeyO: 'ó', KeyU: 'ú' },
  it: { KeyE: '€', Semicolon: '@', Quote: '#', BracketLeft: '[', BracketRight: ']' },
  pt: {
    Digit2: '@',
    Digit3: '£',
    Digit4: '§',
    Digit5: '€',
    Digit7: '{',
    Digit8: '[',
    Digit9: ']',
    Digit0: '}',
    KeyE: '€',
  },
  br: {
    KeyQ: '/',
    KeyW: '?',
    KeyE: '°',
    Digit1: '¹',
    Digit2: '²',
    Digit3: '³',
    Digit4: '£',
    Digit5: '¢',
    Digit6: '¬',
    Equal: '§',
  },
};

/** Something that tells what a physical key types without modifiers (`navigator.keyboard`'s map). */
export interface LayoutMap {
  get(code: string): string | undefined;
}

/** Which keyboard this is, told by a few keys that differ between layouts. `null`: not one known here. */
export function detectLayout(map: LayoutMap): LayoutId | null {
  const key = (code: string): string => map.get(code) ?? '';
  if (key('KeyQ') === 'a' && key('KeyW') === 'z') return 'fr';
  if (key('KeyY') === 'z' && key('Semicolon') === 'ö') return 'de';
  if (key('Semicolon') === 'ñ') return key('Backquote') === 'º' ? 'es' : 'latam';
  if (key('Semicolon') === 'ò') return 'it';
  if (key('Semicolon') === 'ç') return key('Quote') === '~' ? 'br' : 'pt';
  if (key('KeyQ') === 'q' && key('Semicolon') === ';') {
    return key('Backslash') === '#' ? 'uk' : key('Backslash') === '\\' ? 'us' : null;
  }
  return null;
}

/** The physical key a binding names, as a `KeyboardEvent.code`; `null` when it is not one of a layout's keys. */
function codeOf(key: string): string | null {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^\d$/.test(key)) return `Digit${key}`;
  return null;
}

export type AltGrRisk =
  /** AltGr with this key types a character on this keyboard. */
  | { readonly kind: 'types'; readonly character: string }
  /** The keyboard is not one known here: Ctrl+Alt may be AltGr. */
  | { readonly kind: 'unknown' }
  | null;

/**
 * What a Ctrl+Alt binding would take away on this keyboard. `layout` is
 * `undefined` when the system does not say which keyboard it is: then nothing
 * is claimed.
 */
export function altGrRisk(binding: string, layout: LayoutId | null | undefined): AltGrRisk {
  if (binding === '' || layout === undefined || layout === 'us') return null;
  const chord = parseBinding(binding);
  if (!chord.ctrl || !chord.alt || chord.meta) return null;
  if (layout === null) return { kind: 'unknown' };
  const code = codeOf(chord.key);
  const character = code === null ? undefined : ALTGR[layout][code];
  return character === undefined ? null : { kind: 'types', character };
}

// -------------------------------------------------------------------- filter

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** The shortcuts whose name (in either language) or keys contain every word typed. */
export function filterEntries(
  entries: readonly ShortcutEntry[],
  query: string,
): readonly ShortcutEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  return entries.filter((entry) => {
    const text = fold(
      `${entry.label('en')} ${entry.label('es')} ${entry.binding} ${entry.binding.replaceAll('+', ' ')}`,
    );
    return words.every((word) => text.includes(word));
  });
}
