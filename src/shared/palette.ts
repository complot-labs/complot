/**
 * The command palette's memory: the commands run last, newest first, so the
 * palette lists them before the rest. Only ids are kept, never what was typed.
 */
import type { SettingSpec } from './setting';

export const PALETTE_RECENT_KEPT = 8;

const recent: SettingSpec<readonly string[]> = {
  default: [],
  parse: (value) => {
    if (!Array.isArray(value) || value.length > PALETTE_RECENT_KEPT) return undefined;
    if (!value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 300)) {
      return undefined;
    }
    return value as readonly string[];
  },
};

export const paletteSettings = { recent };
