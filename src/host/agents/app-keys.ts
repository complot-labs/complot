/**
 * Connecting a tool server with a key the person pasted: a listed service
 * whose own server takes one (`APP_CATALOG` `key`), or any server by its
 * address. The server is asked for its tools with the key first; only a key
 * it took is sealed in the OS-protected store and kept. A key that did not
 * work leaves nothing behind, and the reason comes back for the interface to
 * word. The key is never returned, logged, or put in an error.
 *
 * A calendar's private address (`CatalogApp.feed`) comes the same way and is
 * kept the same way: it is all anyone needs to read that calendar.
 */
import type { AppKeyResult, ConnectedApp } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { Accounts } from './accounts';
import { AppError, type AppStore } from './apps';
import { feedAddress, feedOf } from './calendar-feed';

/** Whom the key is for. */
export type KeyTarget =
  | { readonly service: string }
  | { readonly name: string; readonly url: string }
  | { readonly id: string };

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const KEY_LIMIT = 4_000;

/**
 * An address a key or a sign-in may be sent to: https, or http to this
 * computer only. Credentials never ride in the address.
 */
export function checkedAddress(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new AppError('The address is not a URL');
  }
  const local = url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if (url.protocol !== 'https:' && !local) {
    throw new AppError('A key goes only to an https address, or to this computer');
  }
  if (url.username !== '' || url.password !== '') {
    throw new AppError('Put the key in its field, not in the address');
  }
  return url.toString();
}

/** A key as pasted: one line of visible characters, at most 4,000. */
export function checkedKey(value: string): string {
  const key = value.trim();
  const unseen = [...key].some((ch) => {
    const code = ch.charCodeAt(0);
    return code <= 32 || code === 127;
  });
  if (key === '' || key.length > KEY_LIMIT || unseen) {
    throw new AppError('The key is not one line of text');
  }
  return key;
}

export interface KeyDeps {
  readonly apps: AppStore;
  readonly accounts: Accounts;
  readonly now: () => number;
  /** A listed service's key address (tests point it at a stand-in). */
  readonly address: (service: string) => string;
  /** Where a scripted run's calendar is, on this computer; absent in the app. */
  readonly calendar?: string | null;
}

export async function connectWithKey(
  deps: KeyDeps,
  target: KeyTarget,
  pasted: string,
  signal: AbortSignal,
): Promise<AppKeyResult> {
  let key = checkedKey(pasted);
  let app: ConnectedApp;
  let added = false;
  const calendar = 'service' in target ? catalogApp(target.service) : null;
  if ('id' in target) {
    const existing = deps.apps.get(target.id);
    if (existing === null || existing.transport.kind !== 'key') {
      throw new AppError('This app does not take a key');
    }
    app = existing;
    const kept = feedOf(existing);
    if (kept !== null) {
      const address = feedAddress(kept, key, deps.calendar ?? null);
      if (address === null) return { app: existing, failed: 'refused', detail: null };
      key = address;
    }
  } else if (calendar?.feed !== undefined) {
    const address = feedAddress(calendar, key, deps.calendar ?? null);
    if (address === null) return { app: null, failed: 'refused', detail: null };
    key = address;
    const existing = deps.apps.ofServiceKey(calendar.id);
    if (existing !== null) {
      app = existing;
    } else {
      // Beside the app only the service's own page: the address itself is the secret.
      app = deps.apps.addKey(
        calendar.name,
        { kind: 'key', url: calendar.url, service: calendar.id, header: '', prefix: '' },
        deps.now(),
      );
      added = true;
    }
  } else if ('service' in target) {
    const listed = catalogApp(target.service);
    if (listed?.key === undefined) throw new AppError(`${target.service} takes no key`);
    const existing = deps.apps.ofServiceKey(listed.id);
    if (existing !== null) {
      app = existing;
    } else {
      app = deps.apps.addKey(
        listed.name,
        {
          kind: 'key',
          url: checkedAddress(deps.address(listed.id)),
          service: listed.id,
          header: listed.key.header,
          prefix: listed.key.prefix,
        },
        deps.now(),
      );
      added = true;
    }
  } else {
    app = deps.apps.addKey(
      target.name,
      {
        kind: 'key',
        url: checkedAddress(target.url),
        service: null,
        header: 'authorization',
        prefix: 'Bearer ',
      },
      deps.now(),
    );
    added = true;
  }
  let check: Awaited<ReturnType<Accounts['takeKey']>>;
  try {
    check = await deps.accounts.takeKey(app.id, key, signal);
  } catch (error) {
    if (added) forget(deps, app.id);
    throw error;
  }
  if ('failed' in check) {
    // A key that did not work leaves nothing: a new app goes, one connected before stays as it was.
    if (added) forget(deps, app.id);
    return {
      app: added ? null : deps.apps.get(app.id),
      failed: check.failed,
      detail: check.detail,
    };
  }
  return { app: deps.apps.get(app.id), failed: null, detail: null };
}

function forget(deps: KeyDeps, appId: string): void {
  deps.accounts.forget(appId);
  deps.apps.remove(appId);
}
