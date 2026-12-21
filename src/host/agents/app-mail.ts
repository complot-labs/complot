/**
 * Connecting a mailbox through the app's own mail connector
 * (`CatalogApp.mail`): the address and the app password the person typed.
 * The service is signed in to once first; only what it took is kept (the
 * address beside the app, the app password sealed in the OS-protected
 * store). What did not work leaves nothing new behind, and the reason comes
 * back for the interface to word. The app password is never returned,
 * logged, or put in an error.
 */
import type { AppMailResult, ConnectedApp } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { Accounts } from './accounts';
import { checkedKey } from './app-keys';
import { AppError, type AppStore } from './apps';
import { mailAddress, mailOf } from './mail';

/** Which mailbox: a listed service connected for the first time, or one connected before. */
export type MailTarget = { readonly service: string } | { readonly id: string };

/** What the person typed. */
export interface MailGiven {
  readonly address: string;
  readonly password: string;
}

export interface MailDeps {
  readonly apps: AppStore;
  readonly accounts: Accounts;
  readonly now: () => number;
}

export async function connectMail(
  deps: MailDeps,
  target: MailTarget,
  given: MailGiven,
  signal: AbortSignal,
): Promise<AppMailResult> {
  const address = mailAddress(given.address);
  // An app password is shown in groups of four letters: the spaces are not part of it.
  const password = checkedKey(given.password.replace(/\s+/g, ''));
  let app: ConnectedApp;
  let added = false;
  if ('id' in target) {
    const existing = deps.apps.get(target.id);
    if (existing === null || mailOf(existing) === null) {
      throw new AppError('This app is not a mailbox');
    }
    app = existing;
  } else {
    const listed = catalogApp(target.service);
    if (listed?.mail === undefined) throw new AppError(`${target.service} is not a mailbox`);
    const existing = deps.apps.ofServiceKey(listed.id);
    if (existing !== null) {
      app = existing;
    } else {
      if (address === null) return { app: null, failed: 'address' };
      app = deps.apps.addKey(
        listed.name,
        {
          kind: 'key',
          url: `imaps://${listed.mail.imap.host}:${listed.mail.imap.port}`,
          service: listed.id,
          header: '',
          prefix: '',
          account: address,
        },
        deps.now(),
      );
      added = true;
    }
  }
  if (address === null) return { app: deps.apps.get(app.id), failed: 'address' };
  let check: Awaited<ReturnType<Accounts['takeMail']>>;
  try {
    check = await deps.accounts.takeMail(app.id, address, password, signal);
  } catch (error) {
    if (added) forget(deps, app.id);
    throw error;
  }
  if ('failed' in check) {
    // Nothing new is kept: a new mailbox goes, one connected before stays as it was.
    if (added) forget(deps, app.id);
    return { app: added ? null : deps.apps.get(app.id), failed: check.failed };
  }
  return { app: deps.apps.get(app.id), failed: null };
}

function forget(deps: MailDeps, appId: string): void {
  deps.accounts.forget(appId);
  deps.apps.remove(appId);
}
