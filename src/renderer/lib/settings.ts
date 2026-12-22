import { useSyncExternalStore } from 'react';
import {
  defaultSettings,
  type SettingChange,
  type SettingKey,
  type SettingsSnapshot,
  type SettingValue,
} from '../../shared/settings';
import { reportError } from './errors';
import { host } from './host';
import { createStore } from './store';

/**
 * The renderer's copy of the settings. The host owns them; this mirrors
 * `settings.getAll` and follows `settings.changed`. Writes are optimistic and
 * roll back if the host rejects them.
 */
const store = createStore<SettingsSnapshot>(defaultSettings());

/** Where the window keeps the last settings it saw, for its next first frame. */
const KEPT_KEY = 'complot.settings';

/**
 * The settings this window saw last time, over the defaults: only known keys, each with the
 * default's kind of value. `null` on a first run (or anything unreadable).
 */
export function keptSettings(raw: string | null): SettingsSnapshot | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const defaults = defaultSettings();
  const merged: Record<string, unknown> = { ...defaults };
  for (const [key, kept] of Object.entries(value as Record<string, unknown>)) {
    if (!Object.hasOwn(defaults, key)) continue;
    const fallback = (defaults as Record<string, unknown>)[key];
    const sameKind =
      Array.isArray(fallback) === Array.isArray(kept) &&
      (fallback === null || kept === null || typeof fallback === typeof kept);
    if (sameKind) merged[key] = kept;
  }
  return merged as SettingsSnapshot;
}

function readKept(): SettingsSnapshot | null {
  try {
    return keptSettings(window.localStorage.getItem(KEPT_KEY));
  } catch {
    return null;
  }
}

function keep(): void {
  try {
    window.localStorage.setItem(KEPT_KEY, JSON.stringify(store.get()));
  } catch {
    // Only the next first frame loses: it waits for the host as on a first run.
  }
}

const firstFromHost = Promise.withResolvers<SettingsSnapshot>();

/**
 * The settings as the host itself first gave them: never the ones this window kept, nor the
 * defaults it used while the host was slow. Asked of the host once, with the window's own read.
 */
export function hostSettings(): Promise<SettingsSnapshot> {
  return firstFromHost.promise;
}

/**
 * Starts following the host (call before connecting). With the settings this window saw last
 * time it resolves at once (the first frame draws with them; the host's copy follows within the
 * second). On a first run it resolves after the first snapshot arrived, or after `timeoutMs`
 * with the defaults.
 */
export function initSettings(timeoutMs: number): Promise<void> {
  const { promise: firstLoad, resolve: loaded } = Promise.withResolvers<void>();
  const kept = readKept();
  if (kept !== null) store.set(kept);
  host.on('settings.changed', (change) => {
    // The host's echo of this window's own write finds the value already here: nothing to redraw.
    if (!Object.is(store.get()[change.key], change.value)) {
      store.set((previous) => ({ ...previous, [change.key]: change.value }));
    }
    keep();
  });
  host.onStatus((status) => {
    if (status !== 'connected') return;
    host
      .call('settings.getAll')
      .then((snapshot) => {
        store.set(snapshot);
        keep();
        loaded();
        firstFromHost.resolve(snapshot);
      })
      .catch((error: unknown) => reportError('error', error));
  });
  if (kept !== null) return Promise.resolve();
  return Promise.race([firstLoad, new Promise<void>((done) => setTimeout(done, timeoutMs))]);
}

export function getSetting<K extends SettingKey>(key: K): SettingValue<K> {
  return store.get()[key];
}

export function useSetting<K extends SettingKey>(key: K): SettingValue<K> {
  return useSyncExternalStore(store.subscribe, () => store.get()[key]);
}

/** Calls `listener` when a setting changes, outside React's drawing. Returns the stop function. */
export function onSetting(key: SettingKey, listener: () => void): () => void {
  let last = store.get()[key];
  return store.subscribe(() => {
    const next = store.get()[key];
    if (Object.is(last, next)) return;
    last = next;
    listener();
  });
}

export async function setSetting<K extends SettingKey>(
  key: K,
  value: SettingValue<K>,
): Promise<void> {
  const previous = store.get()[key];
  store.set((current) => ({ ...current, [key]: value }));
  try {
    await host.call('settings.set', { key, value } as SettingChange);
  } catch (error) {
    store.set((current) => ({ ...current, [key]: previous }));
    reportError('error', error);
  }
}

/** Every setting at once, for code that reads many (the Settings dialog's rows and their rules). */
export function getSettings(): SettingsSnapshot {
  return store.get();
}

export function useSettings(): SettingsSnapshot {
  return useSyncExternalStore(store.subscribe, store.get);
}

/** Puts a setting back to its default and forgets the stored value. */
export async function resetSetting(key: SettingKey): Promise<void> {
  const previous = store.get()[key];
  store.set((current) => ({ ...current, [key]: defaultSettings()[key] }));
  try {
    await host.call('settings.reset', { key });
  } catch (error) {
    store.set((current) => ({ ...current, [key]: previous }));
    reportError('error', error);
  }
}
