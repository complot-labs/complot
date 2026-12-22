import { useEffect } from 'react';
import type { Language } from '../../shared/i18n';
import type { BindingOverrides } from '../../shared/shortcuts';
import type { Place } from '../../shared/workspace';

/**
 * Keyboard shortcuts. A feature declares its shortcuts (id, default binding,
 * scope, label, handler) in its own `shortcuts.ts` and adds them to
 * `registries/shortcuts.ts`. Bindings are strings such as `Ctrl+Shift+K`;
 * the person's own bindings (the `shortcuts.bindings` setting) override the
 * default per id, and an empty one means the shortcut has no keys.
 */

/**
 * `global` works everywhere; a section's scope only while that section is shown. Code has two
 * views: `code` works in both, `chat` and `terminals` in one.
 */
export type ShortcutScope = 'global' | Place | 'chat';

/** Whether a scope reaches what is on screen. */
export function inScope(scope: ShortcutScope, place: Place): boolean {
  if (scope === 'global') return true;
  if (scope === 'code') return place !== 'agents';
  return scope === (place === 'code' ? 'chat' : place);
}

/** Whether two scopes can be on screen at once: then they cannot share keys. */
export function scopesMeet(a: ShortcutScope, b: ShortcutScope): boolean {
  const places: readonly Place[] = ['code', 'terminals', 'agents'];
  return places.some((place) => inScope(a, place) && inScope(b, place));
}

export interface ShortcutDefinition {
  readonly binding: string;
  readonly scope: ShortcutScope;
  readonly label: (language: Language) => string;
  readonly run: () => void;
  /** Also fires while a modal dialog is open. */
  readonly inDialogs?: boolean;
  /** Asked at each press: false leaves the keys to whatever has the focus. */
  readonly when?: () => boolean;
  /**
   * Ctrl with a letter alone belongs to the program in a terminal of the Terminals view (it
   * moves its caret, sends its work to the background…). These few keep working there.
   */
  readonly overPrograms?: boolean;
  /** Its keys mean something else where `when` says no: two shortcuts that share them on purpose. */
  readonly yields?: boolean;
}

export interface Chord {
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  readonly key: string;
}

export interface KeyLike {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}

export function parseBinding(binding: string): Chord {
  const parts = binding.split('+');
  // `Ctrl++` binds the plus key.
  const last = binding.endsWith('++') ? '+' : (parts.at(-1) ?? '');
  const mods = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()));
  return {
    ctrl: mods.has('ctrl'),
    shift: mods.has('shift'),
    alt: mods.has('alt'),
    meta: mods.has('meta'),
    key: last.toLowerCase(),
  };
}

/** Matches by character first, then by physical key for letters and digits. */
export function matchesChord(chord: Chord, event: KeyLike): boolean {
  if (
    chord.ctrl !== event.ctrlKey ||
    chord.shift !== event.shiftKey ||
    chord.alt !== event.altKey ||
    chord.meta !== event.metaKey
  ) {
    return false;
  }
  if (event.key.toLowerCase() === chord.key) return true;
  const physical = /^(?:Key|Digit)(.)$/.exec(event.code)?.[1]?.toLowerCase();
  return physical === chord.key;
}

export interface ShortcutContext {
  /** What is on screen. */
  readonly place: () => Place;
  readonly modalOpen: () => boolean;
  /** The keys are in a program of the Terminals view. */
  readonly inProgram?: () => boolean;
}

/** The keys a shortcut answers to now: the person's own, else its default. Empty: none. */
export function effectiveBinding(
  id: string,
  definition: ShortcutDefinition,
  overrides: BindingOverrides = {},
): string {
  return overrides[id] ?? definition.binding;
}

/** Finds the shortcut for a key press in the current context, if any. */
export function findShortcut(
  registry: Readonly<Record<string, ShortcutDefinition>>,
  event: KeyLike,
  context: ShortcutContext,
  overrides: BindingOverrides = {},
): ShortcutDefinition | undefined {
  const modal = context.modalOpen();
  const place = context.place();
  const program = context.inProgram?.() === true;
  for (const [id, shortcut] of Object.entries(registry)) {
    if (!inScope(shortcut.scope, place)) continue;
    if (modal && shortcut.inDialogs !== true) continue;
    const binding = effectiveBinding(id, shortcut, overrides);
    if (binding === '') continue;
    const chord = parseBinding(binding);
    if (!matchesChord(chord, event)) continue;
    if (program && shortcut.overPrograms !== true && isProgramKey(chord)) continue;
    if (shortcut.when?.() !== false) return shortcut;
  }
  return undefined;
}

/** Ctrl with a letter and nothing else. */
function isProgramKey(chord: Chord): boolean {
  return chord.ctrl && !chord.shift && !chord.alt && !chord.meta && /^[a-z]$/.test(chord.key);
}

let suspended = 0;

/**
 * Stops every shortcut until the returned function is called: for the moment
 * a field records the keys someone presses.
 */
export function suspendShortcuts(): () => void {
  suspended++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    suspended--;
  };
}

/** Installs the single keydown listener that dispatches every shortcut. */
export function useShortcutDispatcher(
  registry: Readonly<Record<string, ShortcutDefinition>>,
  context: ShortcutContext,
  overrides: () => BindingOverrides = () => ({}),
): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat || event.isComposing || suspended > 0) return;
      const shortcut = findShortcut(registry, event, context, overrides());
      if (shortcut === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      shortcut.run();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [registry, context, overrides]);
}
