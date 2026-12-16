/**
 * The person's own keyboard bindings. Each shortcut has a default in the
 * registry (`src/renderer/registries/shortcuts.ts`); this setting holds only
 * the ones that were changed. An empty string means "no keys".
 */

import type { SettingSpec } from './setting';

/** Binding by shortcut id: `Ctrl+Shift+K`, or `''` for a shortcut that was cleared. */
export type BindingOverrides = Readonly<Record<string, string>>;

/**
 * Full screen. Main reads this one itself (id and default here, the person's own key in the
 * settings) because it takes the key before the page sees it: see `src/main/binding.ts`.
 */
export const FULL_SCREEN_SHORTCUT = 'shell.fullScreen';
export const FULL_SCREEN_BINDING = 'F11';

const ID = /^[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+$/;
const MODIFIERS = new Set(['Ctrl', 'Shift', 'Alt', 'Meta']);
const MAX_BINDINGS = 512;

/** `Ctrl+Shift+K`, `F5`, `Ctrl++`: modifiers in any order, then exactly one key. */
export function isBinding(value: string): boolean {
  if (value.length === 0 || value.length > 64 || /\s/.test(value)) return false;
  const plusKey = value === '+' || value.endsWith('++');
  const parts = (plusKey ? value.slice(0, -1) : value).split('+');
  const key = plusKey ? '+' : parts.pop();
  if (plusKey) parts.pop();
  if (key === undefined || key === '' || MODIFIERS.has(key)) return false;
  return parts.every((part) => MODIFIERS.has(part)) && new Set(parts).size === parts.length;
}

const bindings: SettingSpec<BindingOverrides> = {
  default: {},
  parse: (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const entries = Object.entries(value);
    if (entries.length > MAX_BINDINGS) return undefined;
    const out: Record<string, string> = {};
    for (const [id, binding] of entries) {
      if (id.length > 96 || !ID.test(id)) return undefined;
      if (typeof binding !== 'string') return undefined;
      if (binding !== '' && !isBinding(binding)) return undefined;
      out[id] = binding;
    }
    return out;
  },
};

export const shortcutsSettings = {
  bindings,
};
