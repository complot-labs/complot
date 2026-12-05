import type { HostServices, ServiceName } from '../services';

export class ServiceError extends Error {
  override readonly name = 'ServiceError';
}

/**
 * Holds the services domains provide to each other. `resolve` returns a lazy
 * handle: taking it during setup is fine even when the provider sets up later;
 * the first use looks the provider up, and fails with a clear error if no
 * domain ever provided it.
 */
export class ServiceRegistry {
  readonly #providers = new Map<ServiceName, { api: object; domain: string }>();
  #setupDone = false;

  provide<K extends ServiceName>(name: K, api: HostServices[K], domain: string): void {
    const existing = this.#providers.get(name);
    if (existing !== undefined) {
      throw new ServiceError(
        `Service "${name}" is already provided by "${existing.domain}"; "${domain}" cannot provide it again`,
      );
    }
    this.#providers.set(name, { api, domain });
  }

  /** Marks the end of setup: from now on a missing provider is a permanent error. */
  sealSetup(): void {
    this.#setupDone = true;
  }

  resolve<K extends ServiceName>(name: K, consumer: string): HostServices[K] {
    const lookup = (): object => {
      const entry = this.#providers.get(name);
      if (entry !== undefined) return entry.api;
      throw new ServiceError(
        this.#setupDone
          ? `Service "${name}" (used by "${consumer}") was never provided: add ctx.provide('${name}', …) to the providing domain's setup`
          : `Service "${name}" (used by "${consumer}") is not provided yet: use it from a handler or after setup, not during setup`,
      );
    };
    const handle = new Proxy(
      {},
      {
        get: (_target, property) => {
          const api = lookup();
          const value: unknown = Reflect.get(api, property, api);
          return typeof value === 'function' ? value.bind(api) : value;
        },
        has: (_target, property) => Reflect.has(lookup(), property),
      },
    );
    return handle as HostServices[K];
  }
}
