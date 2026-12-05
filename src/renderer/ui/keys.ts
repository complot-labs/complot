import { type ShortcutId, shortcuts } from '../registries/shortcuts';

/**
 * The person's current binding for a shortcut. Every keycap goes through
 * here, so when bindings become rebindable this is the one place that changes.
 */
export function bindingOf(id: ShortcutId): string {
  return shortcuts[id].binding;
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
