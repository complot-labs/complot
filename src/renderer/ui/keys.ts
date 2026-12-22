import type { Place } from '../../shared/workspace';
import { getSetting } from '../lib/settings';
import { inScope } from '../lib/shortcuts';
import { type ShortcutId, shortcuts } from '../registries/shortcuts';

/**
 * The person's current binding for a shortcut: their own when they changed it
 * (Settings → Shortcuts), else the default. Empty when it has no keys. Every
 * keycap goes through here.
 */
export function bindingOf(id: ShortcutId): string {
  return getSetting('shortcuts.bindings')[id] ?? shortcuts[id].binding;
}

/** Whether the shortcut's keys do anything while `place` is on screen. */
export function runsIn(id: ShortcutId, place: Place): boolean {
  return inScope(shortcuts[id].scope, place);
}

const LEGENDS: Readonly<Record<string, string>> = {
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  escape: 'Esc',
  ' ': 'Space',
  space: 'Space',
  delete: 'Del',
  backspace: '⌫',
  enter: 'Enter',
  tab: 'Tab',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  // Windows calls it the Windows key: bindings write it Meta.
  meta: 'Win',
};

/** `Ctrl+Shift+K` → `['Ctrl', 'Shift', 'K']`; `Ctrl++` binds the plus key. */
export function splitBinding(binding: string): string[] {
  if (binding === '') return [];
  const plus = binding.endsWith('++') || binding === '+';
  const parts = (plus ? binding.slice(0, -1) : binding).split('+').filter((part) => part !== '');
  if (plus) parts.push('+');
  return parts.map(
    (part) => LEGENDS[part.toLowerCase()] ?? (part.length === 1 ? part.toUpperCase() : part),
  );
}
