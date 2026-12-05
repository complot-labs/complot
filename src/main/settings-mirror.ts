import type { Logger } from '../node/log';
import type { Contract } from '../shared/contract';
import type { RpcClient } from '../shared/rpc/client';
import {
  defaultSettings,
  type SettingKey,
  type SettingsSnapshot,
  type SettingValue,
} from '../shared/settings';

/**
 * Main's read-only view of the settings it acts on (language, theme, window
 * material). The host owns the values; this follows `settings.changed` and
 * reloads the snapshot whenever the connection to the host is re-established.
 */
export class SettingsMirror {
  #values: SettingsSnapshot = defaultSettings();
  readonly #listeners = new Set<(key: SettingKey) => void>();
  readonly #client: RpcClient<Contract>;
  readonly #log: Logger;

  constructor(client: RpcClient<Contract>, log: Logger) {
    this.#client = client;
    this.#log = log;
    client.on('settings.changed', (change) => {
      this.#values = { ...this.#values, [change.key]: change.value };
      this.#notify([change.key]);
    });
    client.onStatus((status) => {
      if (status === 'connected') void this.#reload();
    });
  }

  get<K extends SettingKey>(key: K): SettingValue<K> {
    return this.#values[key];
  }

  onChange(listener: (key: SettingKey) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async #reload(): Promise<void> {
    try {
      const next = await this.#client.call('settings.getAll');
      const changed = (Object.keys(next) as SettingKey[]).filter(
        (key) => !Object.is(next[key], this.#values[key]),
      );
      this.#values = next;
      this.#notify(changed);
    } catch (error) {
      this.#log.warn('could not load settings from the host', { error });
    }
  }

  #notify(keys: readonly SettingKey[]): void {
    for (const key of keys) for (const listener of [...this.#listeners]) listener(key);
  }
}
