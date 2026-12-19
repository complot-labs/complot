/**
 * Runs before every page of the browser's tabs (registered on their sessions
 * in `src/main/browser/profiles.ts`) and does one thing in the page's own
 * world: it says truthfully that this browser has no quiet way to offer
 * passkeys (the list under a sign-in field that a page asks for as it loads).
 * Asked that way anyway, this browser had nothing quiet to show and fell
 * through to the system's own passkey dialog, over every sign-in page, before
 * anything was typed. A quiet request now waits, as it does where there is
 * nothing to offer, until the page withdraws it; a passkey the person asks
 * for with the site's own button goes to the system as before.
 */
import { contextBridge } from 'electron';

function noQuietPasskeys(): void {
  const define = (target: object, name: string, value: unknown): void => {
    Object.defineProperty(target, name, { value, configurable: true, writable: true });
  };
  type Capabilities = Record<string, boolean>;
  const pkc = (
    window as unknown as {
      PublicKeyCredential?: {
        isConditionalMediationAvailable?: () => Promise<boolean>;
        getClientCapabilities?: () => Promise<Capabilities>;
      };
    }
  ).PublicKeyCredential;
  if (pkc !== undefined) {
    if (typeof pkc.isConditionalMediationAvailable === 'function') {
      define(pkc, 'isConditionalMediationAvailable', function isConditionalMediationAvailable() {
        return Promise.resolve(false);
      });
    }
    const capabilities = pkc.getClientCapabilities;
    if (typeof capabilities === 'function') {
      define(pkc, 'getClientCapabilities', function getClientCapabilities() {
        return capabilities
          .call(pkc)
          .then((own) => ({ ...own, conditionalGet: false, conditionalCreate: false }));
      });
    }
  }
  const container = (window as unknown as { CredentialsContainer?: { prototype: object } })
    .CredentialsContainer;
  if (container === undefined) return;
  const proto = container.prototype as Record<string, unknown>;
  for (const name of ['get', 'create'] as const) {
    const own = proto[name];
    if (typeof own !== 'function') continue;
    const wrapped = {
      [name](
        this: unknown,
        options?: { mediation?: string; publicKey?: unknown; signal?: AbortSignal },
      ) {
        if (options?.mediation !== 'conditional' || options.publicKey === undefined) {
          return own.call(this, options);
        }
        const signal = options.signal;
        return new Promise((_resolve, reject) => {
          if (signal === undefined) return;
          const stop = (): void =>
            reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
          if (signal.aborted) stop();
          else signal.addEventListener('abort', stop, { once: true });
        });
      },
    }[name];
    define(proto, name, wrapped);
  }
}

contextBridge.executeInMainWorld({ func: noQuietPasskeys });
