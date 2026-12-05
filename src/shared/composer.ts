/**
 * The composer's own settings: which key sends, and the models the person
 * picked lately per tool (the picker lists those first).
 */

import { choice, type SettingSpec } from './setting';

/** `enter`: Enter sends and Shift+Enter breaks the line. `shiftEnter`: the two are swapped. */
export const SEND_KEYS = ['enter', 'shiftEnter'] as const;
export type SendKey = (typeof SEND_KEYS)[number];

/** Model ids per provider id, most recent first. */
export type RecentModels = Readonly<Record<string, readonly string[]>>;

export const RECENT_MODELS_KEPT = 5;

const recentModels: SettingSpec<RecentModels> = {
  default: {},
  parse: (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const entries = Object.entries(value);
    if (entries.length > 32) return undefined;
    const out: Record<string, readonly string[]> = {};
    for (const [provider, models] of entries) {
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(provider)) return undefined;
      if (!Array.isArray(models) || models.length > RECENT_MODELS_KEPT) return undefined;
      if (!models.every((model) => typeof model === 'string' && model.length <= 200)) {
        return undefined;
      }
      out[provider] = models as readonly string[];
    }
    return out;
  },
};

/** The list with `model` moved to the front for `provider`, bounded. */
export function withRecentModel(
  recent: RecentModels,
  provider: string,
  model: string,
): RecentModels {
  const before = recent[provider] ?? [];
  if (before[0] === model) return recent;
  const next = [model, ...before.filter((id) => id !== model)].slice(0, RECENT_MODELS_KEPT);
  return { ...recent, [provider]: next };
}

export const composerSettings = {
  sendKey: choice(SEND_KEYS, 'enter'),
  recentModels,
};
