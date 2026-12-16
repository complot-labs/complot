/**
 * Does a key press match a binding as the settings write it (`F11`, `Ctrl+Shift+K`, `Ctrl++`)?
 *
 * Main needs this for the one key it takes before the page: full screen. Pure, so it is tested
 * on its own. A binding it cannot read matches nothing, and the page's own handler still serves.
 */
export interface KeyInput {
  readonly key: string;
  readonly control: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
}

const MODIFIERS = new Set(['Ctrl', 'Shift', 'Alt', 'Meta']);

export function matchesBinding(binding: string, input: KeyInput): boolean {
  if (binding === '') return false;
  const plusKey = binding === '+' || binding.endsWith('++');
  const parts = (plusKey ? binding.slice(0, -1) : binding).split('+');
  const key = plusKey ? '+' : parts.pop();
  if (plusKey) parts.pop();
  if (key === undefined || key === '' || MODIFIERS.has(key)) return false;
  if (!parts.every((part) => MODIFIERS.has(part))) return false;
  const want = new Set(parts);
  if (input.control !== want.has('Ctrl') || input.alt !== want.has('Alt')) return false;
  if (input.shift !== want.has('Shift') || input.meta !== want.has('Meta')) return false;
  const pressed = input.key === ' ' ? 'space' : input.key.toLowerCase();
  return pressed === key.toLowerCase();
}
