import type { Logger } from '../../node/log';
import { RpcError } from '../../shared/rpc/errors';
import {
  defaultSettings,
  isSettingKey,
  type SettingChange,
  type SettingKey,
  type SettingsSnapshot,
  type SettingValue,
  settingSpecs,
} from '../../shared/settings';
import type { Database } from '../kernel/database';

type Listener = (change: SettingChange) => void;

/**
 * The typed settings store. Values are declared in `src/shared/settings-registry.ts`,
 * validated on every write, persisted as JSON in `settings_values`, and kept in
 * memory for reads. A stored value that no longer parses falls back to its default.
 */
export class SettingsStore {
  readonly #db: Database;
  readonly #log: Logger;
  readonly #values: Record<string, unknown>;
  readonly #listeners = new Set<Listener>();

  constructor(db: Database, log: Logger) {
    this.#db = db;
    this.#log = log;
    this.#values = { ...defaultSettings() };
    const rows = db.prepare('SELECT key, value FROM settings_values').all() as {
      key: string;
      value: string;
    }[];
    for (const row of rows) {
      const spec = settingSpecs.get(row.key);
      if (spec === undefined) continue;
      const parsed = spec.parse(safeJson(row.value));
      if (parsed === undefined) {
        log.warn('stored setting is invalid; using its default', { key: row.key });
        continue;
      }
      this.#values[row.key] = parsed;
    }
  }

  snapshot(): SettingsSnapshot {
    return { ...this.#values } as SettingsSnapshot;
  }

  get<K extends SettingKey>(key: K): SettingValue<K> {
    return this.#values[key] as SettingValue<K>;
  }

  /** Validates and stores a change from any caller. Throws `invalid_params`. */
  set(input: unknown): void {
    const { key, value } = parseChange(input);
    if (Object.is(this.#values[key], value)) return;
    this.#db
      .prepare(
        `INSERT INTO settings_values (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), Date.now());
    this.#values[key] = value;
    this.#log.info('setting changed', { key });
    this.#notify({ key, value } as SettingChange);
  }

  reset(key: unknown): void {
    if (!isSettingKey(key)) throw new RpcError('invalid_params', 'Unknown setting key');
    this.#db.prepare('DELETE FROM settings_values WHERE key = ?').run(key);
    const value = settingSpecs.get(key)?.default;
    if (Object.is(this.#values[key], value)) return;
    this.#values[key] = value;
    this.#notify({ key, value } as SettingChange);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(change: SettingChange): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener(change);
      } catch (error) {
        this.#log.error('settings listener failed', { error });
      }
    }
  }
}

function parseChange(input: unknown): { key: SettingKey; value: unknown } {
  if (typeof input !== 'object' || input === null) {
    throw new RpcError('invalid_params', 'Expected { key, value }');
  }
  const { key, value } = input as { key?: unknown; value?: unknown };
  if (!isSettingKey(key)) throw new RpcError('invalid_params', 'Unknown setting key');
  const parsed = settingSpecs.get(key)?.parse(value);
  if (parsed === undefined) {
    throw new RpcError('invalid_params', `Invalid value for ${key}`);
  }
  return { key, value: parsed };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
