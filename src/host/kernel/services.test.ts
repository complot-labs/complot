import { describe, expect, it } from 'vitest';
import type { HostServices } from '../services';
import { ServiceError, ServiceRegistry } from './services';

type SettingsService = HostServices['settings'];

class FakeSettings {
  #value = 'en';
  get(): string {
    return this.#value;
  }
}

describe('service registry', () => {
  it('resolves lazily: a handle taken before the provider registers works after', () => {
    const registry = new ServiceRegistry();
    const handle = registry.resolve('settings', 'agents');
    registry.provide('settings', new FakeSettings() as unknown as SettingsService, 'settings');
    registry.sealSetup();
    expect((handle as unknown as FakeSettings).get()).toBe('en');
  });

  it('explains a provider that never registered', () => {
    const registry = new ServiceRegistry();
    const handle = registry.resolve('settings', 'agents');
    expect(() => (handle as unknown as FakeSettings).get()).toThrow(/not provided yet/);
    registry.sealSetup();
    expect(() => (handle as unknown as FakeSettings).get()).toThrow(/never provided/);
  });

  it('refuses a second provider', () => {
    const registry = new ServiceRegistry();
    const api = new FakeSettings() as unknown as SettingsService;
    registry.provide('settings', api, 'settings');
    expect(() => registry.provide('settings', api, 'other')).toThrow(ServiceError);
  });
});
