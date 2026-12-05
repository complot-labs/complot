import type { SettingSpec, ValueOf } from './setting';
import { settingsRegistry } from './settings-registry';

type Registry = typeof settingsRegistry;
type SettingDomain = keyof Registry & string;

export type SettingKey = {
  [D in SettingDomain]: `${D}.${keyof Registry[D] & string}`;
}[SettingDomain];

export type SettingValue<K extends SettingKey> = K extends `${infer D}.${infer N}`
  ? D extends SettingDomain
    ? N extends keyof Registry[D]
      ? ValueOf<Registry[D][N]>
      : never
    : never
  : never;

export type SettingsSnapshot = { readonly [K in SettingKey]: SettingValue<K> };

export type SettingChange = {
  [K in SettingKey]: { readonly key: K; readonly value: SettingValue<K> };
}[SettingKey];

/** RPC contract of the settings domain. */
export interface SettingsDomain {
  methods: {
    getAll: { params: undefined; result: SettingsSnapshot };
    set: { params: SettingChange; result: void };
    reset: { params: { readonly key: SettingKey }; result: void };
  };
  events: {
    changed: SettingChange;
  };
}

/** Flat view of the registry: `domain.key` → spec. */
export const settingSpecs: ReadonlyMap<string, SettingSpec<unknown>> = new Map(
  Object.entries(settingsRegistry).flatMap(([domain, specs]) =>
    Object.entries(specs).map(([key, spec]): [string, SettingSpec<unknown>] => [
      `${domain}.${key}`,
      spec,
    ]),
  ),
);

export function isSettingKey(key: unknown): key is SettingKey {
  return typeof key === 'string' && settingSpecs.has(key);
}

export function defaultSettings(): SettingsSnapshot {
  const values: Record<string, unknown> = {};
  for (const [key, spec] of settingSpecs) values[key] = spec.default;
  return values as SettingsSnapshot;
}
