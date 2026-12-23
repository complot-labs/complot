/**
 * The settings, as the page has them. A phone neither reads nor changes the computer's: it is told
 * the few that say how Complot looks and reads (`pocket.look`), keeps them for its next first
 * picture, and has the defaults for the rest. Light or dark, and less motion, are the phone's own.
 * The build puts this module in the place of `renderer/lib/settings.ts`.
 */
import { useSyncExternalStore } from 'react';
import { createStore } from '../renderer/lib/store';
import {
  defaultSettings,
  type SettingKey,
  type SettingsSnapshot,
  type SettingValue,
  settingSpecs,
} from '../shared/settings';

const KEPT_KEY = 'complot.look';

/** What the computer tells of itself, by setting. */
const TOLD: readonly SettingKey[] = [
  'general.language',
  'appearance.accent',
  'appearance.accentColor',
  'appearance.contrast',
  'appearance.diffPalette',
  'sessions.showReasoning',
  'hosting.mergeMethod',
  'hosting.deleteBranchOnMerge',
  'ship.defaultBranch',
  'code.lastProject',
  'code.lastProvider',
];

export type Look = Readonly<Partial<Record<SettingKey, unknown>>>;

/** The phone's language until the computer has said its own. */
function firstLanguage(): SettingValue<'general.language'> {
  return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en';
}

/** Only what is told, each as its own setting reads it: anything else is left out. */
function known(look: Look): Partial<SettingsSnapshot> {
  const out: Record<string, unknown> = {};
  for (const key of TOLD) {
    if (!Object.hasOwn(look, key)) continue;
    const value = settingSpecs.get(key)?.parse(look[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function kept(): Partial<SettingsSnapshot> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEPT_KEY) ?? 'null');
    return typeof value === 'object' && value !== null ? known(value as Look) : {};
  } catch {
    return {};
  }
}

const store = createStore<SettingsSnapshot>({
  ...defaultSettings(),
  // Everything that floats is a solid surface here but the bar, which has its own glass.
  'appearance.glass': false,
  'general.language': firstLanguage(),
  ...kept(),
});

/** The computer said how it looks: the page takes it at once and has it for its next opening. */
export function takeLook(look: Look): void {
  const told = known(look);
  store.set((now) => ({ ...now, ...told }));
  try {
    localStorage.setItem(KEPT_KEY, JSON.stringify({ ...kept(), ...told }));
  } catch {
    // Without storage the next opening begins with the defaults.
  }
}

/** The settings are here from the start: nothing waits for the computer. */
export function initSettings(): Promise<void> {
  return Promise.resolve();
}

export function hostSettings(): Promise<SettingsSnapshot> {
  return Promise.resolve(store.get());
}

export function getSetting<K extends SettingKey>(key: K): SettingValue<K> {
  return store.get()[key];
}

export function useSetting<K extends SettingKey>(key: K): SettingValue<K> {
  return useSyncExternalStore(store.subscribe, () => store.get()[key]);
}

export function onSetting(key: SettingKey, listener: () => void): () => void {
  let last = store.get()[key];
  return store.subscribe(() => {
    const next = store.get()[key];
    if (Object.is(last, next)) return;
    last = next;
    listener();
  });
}

/** Holds on this page, for as long as it is open: the computer's own setting stays as it is. */
export function setSetting<K extends SettingKey>(key: K, value: SettingValue<K>): Promise<void> {
  store.set((now) => ({ ...now, [key]: value }));
  return Promise.resolve();
}

export function getSettings(): SettingsSnapshot {
  return store.get();
}

export function useSettings(): SettingsSnapshot {
  return useSyncExternalStore(store.subscribe, store.get);
}

export function resetSetting(key: SettingKey): Promise<void> {
  return setSetting(key, defaultSettings()[key]);
}
