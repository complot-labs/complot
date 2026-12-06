import type { BindingOverrides } from '../../../shared/shortcuts';
import { type DictationMode, voiceSettings } from '../../../shared/voice';
import { canonical } from '../settings/pages/shortcuts-model';

/** The in-app shortcut the Shortcut row shows: its keys are set on the Shortcuts page. */
export const DICTATE_SHORTCUT = 'voice.dictate';

const DEFAULT_MODE = voiceSettings.mode.default;

/**
 * What the reset of the voice Shortcut row puts back, or `null` while there is nothing to put
 * back. The row shows two choices, the keys and the way they act (Auto, Hold, Toggle); its reset
 * gives both their defaults, as the Shortcuts page's own reset does for the keys, and leaves
 * every other shortcut as it is.
 */
export function dictationReset(
  mode: DictationMode,
  overrides: BindingOverrides,
  defaultKeys: string,
): { readonly mode: DictationMode; readonly overrides: BindingOverrides } | null {
  const keys = overrides[DICTATE_SHORTCUT];
  const keysChosen = keys !== undefined && canonical(keys) !== canonical(defaultKeys);
  if (!keysChosen && mode === DEFAULT_MODE) return null;
  const { [DICTATE_SHORTCUT]: _chosen, ...others } = overrides;
  return { mode: DEFAULT_MODE, overrides: others };
}
