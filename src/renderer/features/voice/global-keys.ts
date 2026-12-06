import { acceleratorOf } from '../../../shared/voice';
import { bindingProblem, type ShortcutEntry, takenBy } from '../settings/pages/shortcuts-model';

/** Why keys cannot be the shortcut outside Complot, or `null` when they can. */
export type GlobalKeysProblem =
  | { readonly kind: 'needsModifier' }
  | { readonly kind: 'own'; readonly entry: ShortcutEntry }
  | { readonly kind: 'unsupported' };

/**
 * The rules for the keys of the system-wide dictation shortcut: Ctrl, Alt or
 * Win with one key (a key alone, or with Shift alone, would be taken from
 * every program), never keys Complot already answers to, and keys the system
 * can register.
 */
export function globalKeysProblem(
  binding: string,
  entries: readonly ShortcutEntry[],
): GlobalKeysProblem | null {
  const chord = binding.toLowerCase().split('+');
  const modified = chord.some((part) => part === 'ctrl' || part === 'alt' || part === 'meta');
  if (!modified || bindingProblem(binding) !== null) return { kind: 'needsModifier' };
  const own = takenBy(entries, binding, 'global', '')[0];
  if (own !== undefined) return { kind: 'own', entry: own };
  if (acceleratorOf(binding) === null) return { kind: 'unsupported' };
  return null;
}
