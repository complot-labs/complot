/**
 * Connecting a store through the app's own connector (`CatalogApp.store`):
 * the store's address and what the service gave the person, the client ID
 * and secret of their app for that store, or an older app's access token.
 * The store is asked what the app may use first; only what it took is kept
 * (the secret or the token sealed in the OS-protected store). What did not
 * work leaves nothing new behind, and the reason comes back for the
 * interface to word. The secret is never returned, logged, or put in an
 * error.
 */
import type { AppStoreResult, ConnectedApp } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { Accounts } from './accounts';
import { checkedKey } from './app-keys';
import { AppError, type AppStore } from './apps';
import { type StoreCredential, storeDomain, storeOf } from './shopify';

/** Which store: a listed service connected for the first time, or one connected before. */
export type StoreTarget = { readonly service: string } | { readonly id: string };

/** What the person gave, as the interface sends it. */
export type StoreGiven =
  | { readonly store: string; readonly clientId: string; readonly secret: string }
  | { readonly store: string; readonly token: string };

export interface StoreDeps {
  readonly apps: AppStore;
  readonly accounts: Accounts;
  readonly now: () => number;
}

/** The header Shopify's Admin API reads the access token from. */
const TOKEN_HEADER = 'x-shopify-access-token';

export async function connectStore(
  deps: StoreDeps,
  target: StoreTarget,
  given: StoreGiven,
  signal: AbortSignal,
): Promise<AppStoreResult> {
  const domain = storeDomain(given.store);
  if (domain === null) throw new AppError('The store’s address is not a myshopify.com address');
  const credential: StoreCredential =
    'token' in given
      ? { token: checkedKey(given.token) }
      : { clientId: checkedKey(given.clientId), secret: checkedKey(given.secret) };
  let app: ConnectedApp;
  let added = false;
  if ('id' in target) {
    const existing = deps.apps.get(target.id);
    if (existing === null || storeOf(existing) === null)
      throw new AppError('This app is not a store');
    app = existing;
  } else {
    const listed = catalogApp(target.service);
    if (listed?.store === undefined) throw new AppError(`${target.service} is not a store`);
    const existing = deps.apps.ofServiceKey(listed.id);
    if (existing !== null) {
      app = existing;
    } else {
      app = deps.apps.addKey(
        listed.name,
        {
          kind: 'key',
          url: `https://${domain}`,
          service: listed.id,
          header: TOKEN_HEADER,
          prefix: '',
          ...('clientId' in credential ? { clientId: credential.clientId } : {}),
        },
        deps.now(),
      );
      added = true;
    }
  }
  let check: Awaited<ReturnType<Accounts['takeStore']>>;
  try {
    check = await deps.accounts.takeStore(app.id, domain, credential, signal);
  } catch (error) {
    if (added) forget(deps, app.id);
    throw error;
  }
  if ('failed' in check) {
    // Nothing new is kept: a new store goes, one connected before stays as it was.
    if (added) forget(deps, app.id);
    return {
      app: added ? null : deps.apps.get(app.id),
      failed: check.failed,
      detail: check.detail,
    };
  }
  return { app: deps.apps.get(app.id), failed: null, detail: null };
}

function forget(deps: StoreDeps, appId: string): void {
  deps.accounts.forget(appId);
  deps.apps.remove(appId);
}
