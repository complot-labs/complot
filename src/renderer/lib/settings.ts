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

/**
 * Starts following the host (call before connecting). Resolves after the
 * first snapshot arrived, or after `timeoutMs` with the defaults.
 */
export function initSettings(timeoutMs: number): Promise<void> {
  const { promise: firstLoad, resolve: loaded } = Promise.withResolvers<void>();
  host.on('settings.changed', (change) => {
    store.set((previous) => ({ ...previous, [change.key]: change.value }));
  });
  host.onStatus((status) => {
    if (status !== 'connected') return;
    host
      .call('settings.getAll')
      .then((snapshot) => {
        store.set(snapshot);
        loaded();
      })
      .catch((error: unknown) => reportError('error', error));
  });
  return Promise.race([firstLoad, new Promise<void>((done) => setTimeout(done, timeoutMs))]);
}

export function getSetting<K extends SettingKey>(key: K): SettingValue<K> {
  return store.get()[key];
}

export function useSetting<K extends SettingKey>(key: K): SettingValue<K> {
  return useSyncExternalStore(store.subscribe, () => store.get()[key]);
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
