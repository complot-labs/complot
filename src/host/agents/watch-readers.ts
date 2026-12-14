/**
 * What a watch that is not a mail watch reads on each look: a part of a page
 * in the agent's own browser (on a page the watch keeps for itself), an
 * address (one GET in the agent's browser profile: its sign-ins and the sites
 * the person blocked apply; nothing is drawn), or an app's read tool called
 * with fixed arguments.
 */
import type { ConnectedApp } from '../../shared/agents';
import type { ProfileId } from '../../shared/browser';
import type { AddressPart, WatchTarget } from '../../shared/watch-kinds';
import type { BrowserService } from '../browser/service';
import { WHOLE_PART } from '../browser/watch-pages';
import type { CallResult } from './remote-client';
import { type Reading, reading } from './watch-read';
import {
  type AddressResponse,
  addressParts,
  readAddressBody,
  toolReading,
  WatchLookError,
} from './watch-sources';
import { itemsOf, type WatchRecord } from './watches';

/** A page reloaded on every look this rarely gets a page per look, closed after it (seconds). */
export const PAGE_PER_LOOK_FROM = 120;

const UNREACHABLE =
  /net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|CONNECTION_|ADDRESS_UNREACHABLE|NETWORK_|TIMED_OUT|PROXY)|did not answer|cut short|ECONN|ENOTFOUND|EAI_AGAIN|timed? ?out/i;
const SIGN_IN_PATH = /(log-?in|sign-?in|signin|auth|sso|session\/new)/i;

export interface WatchReadersOptions {
  browser(): BrowserService | null;
  call(app: ConnectedApp, tool: string, input: unknown, signal: AbortSignal): Promise<CallResult>;
  /** Reads an address without the browser (tests, or where there is none). */
  fetch?(url: string, signal: AbortSignal): Promise<AddressResponse>;
}

function profileOf(agentId: string): ProfileId {
  return `agent:${agentId}`;
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted)
    return Promise.reject(new WatchLookError('unreachable', 'The look took too long'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new WatchLookError('unreachable', 'The look took too long'));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export class WatchReaders {
  readonly #o: WatchReadersOptions;
  /** The page each page watch keeps (watch id → tab id). */
  readonly #pages = new Map<string, string>();

  constructor(options: WatchReadersOptions) {
    this.#o = options;
  }

  async read(watch: WatchRecord, app: ConnectedApp | null, signal: AbortSignal): Promise<Reading> {
    const target = watch.target;
    if (target === null) throw new WatchLookError('other', 'This watch reads nothing');
    switch (target.kind) {
      case 'app':
        if (app === null) throw new WatchLookError('appGone', 'The app is gone');
        return this.tool(app, target, signal);
      case 'address':
        return this.address(watch.agentId, target.url, target.part, signal);
      case 'page':
        return this.#page(watch, target, signal);
    }
  }

  /** An app's read tool, called with the watch's own arguments. */
  async tool(
    app: ConnectedApp,
    target: Extract<WatchTarget, { kind: 'app' }>,
    signal: AbortSignal,
  ): Promise<Reading> {
    if (target.tool === null) throw new WatchLookError('other', 'No tool to call');
    let result: CallResult;
    try {
      result = await this.#o.call(app, target.tool, target.args ?? {}, signal);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const reason = (error as { reason?: unknown }).reason;
      if (reason === 'lapsed') throw new WatchLookError('signedOut', message);
      if (reason === 'unreachable' || UNREACHABLE.test(message)) {
        throw new WatchLookError('unreachable', message);
      }
      throw new WatchLookError('other', message.slice(0, 200));
    }
    return toolReading(result, itemsOf(result));
  }

  /** An address, read once in the agent's browser profile (or by `fetch` where there is none). */
  async address(
    agentId: string,
    url: string,
    part: string | null,
    signal: AbortSignal,
  ): Promise<Reading> {
    return readAddressBody(await this.#fetch(agentId, url, signal), part);
  }

  /** An address read once for the form, as the parts it offers (`addressParts`). */
  async parts(agentId: string, url: string, signal: AbortSignal): Promise<AddressPart[]> {
    return addressParts(await this.#fetch(agentId, url, signal));
  }

  async #fetch(agentId: string, url: string, signal: AbortSignal): Promise<AddressResponse> {
    let response: AddressResponse;
    try {
      const browser = this.#o.browser();
      if (browser?.available) {
        response = await abortable(browser.fetchIn(profileOf(agentId), url), signal);
      } else if (this.#o.fetch !== undefined) {
        response = await this.#o.fetch(url, signal);
      } else {
        throw new WatchLookError('unreachable', 'Addresses are read only inside the app');
      }
    } catch (error) {
      if (error instanceof WatchLookError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new WatchLookError(
        UNREACHABLE.test(message) ? 'unreachable' : 'blocked',
        message.slice(0, 200),
      );
    }
    if (movedToSignIn(url, response.url)) {
      throw new WatchLookError('signedOut', 'The site asks to sign in');
    }
    return response;
  }

  /** Every page watches keep closes, except those of these watches. */
  keep(ids: ReadonlySet<string>): void {
    for (const [watchId, tabId] of [...this.#pages]) {
      if (ids.has(watchId)) continue;
      this.#pages.delete(watchId);
      void this.#o.browser()?.watchPages?.close(tabId);
    }
  }

  /** Pages a host before this one left (it stopped without closing them). */
  sweep(): void {
    const pages = this.#o.browser()?.watchPages;
    if (pages === undefined || !pages.available) return;
    const mine = new Set(this.#pages.values());
    for (const tabId of pages.leftovers()) if (!mine.has(tabId)) void pages.close(tabId);
  }

  /** How many pages watches keep now (for measuring). */
  get pages(): number {
    return this.#pages.size;
  }

  async #page(
    watch: WatchRecord,
    target: Extract<WatchTarget, { kind: 'page' }>,
    signal: AbortSignal,
  ): Promise<Reading> {
    const pages = this.#o.browser()?.watchPages;
    if (pages === undefined || !pages.available) {
      throw new WatchLookError('unreachable', 'Pages are read only inside the app');
    }
    // A page reloaded rarely is opened for each look and closed after: nothing kept between.
    const perLook = target.reload && watch.everySeconds >= PAGE_PER_LOOK_FROM;
    let tabId = this.#pages.get(watch.id);
    let opened = false;
    if (tabId === undefined || !pages.has(tabId)) {
      try {
        tabId = await pages.open(profileOf(watch.agentId), target.url, signal);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new WatchLookError(UNREACHABLE.test(message) ? 'unreachable' : 'other', message);
      }
      this.#pages.set(watch.id, tabId);
      opened = true;
    }
    try {
      const read = await pages.read(
        tabId,
        target.part ?? WHOLE_PART,
        target.reload && !opened ? target.url : null,
        signal,
      );
      switch (read.status) {
        case 'found':
          return reading(read.text);
        case 'gone':
          if (read.signIn || movedToSignIn(target.url, read.url)) {
            throw new WatchLookError('signedOut', 'The page asks to sign in');
          }
          throw new WatchLookError(
            'gone',
            target.part === null
              ? 'The page shows nothing'
              : `${target.part.label || 'The part'} is not on the page any more`,
          );
        case 'failed':
          if (read.unreachable) throw new WatchLookError('unreachable', read.error);
          if (/BLOCKED/i.test(read.error)) throw new WatchLookError('blocked', read.error);
          throw new WatchLookError('other', read.error);
      }
      throw new WatchLookError('other', 'The page gave nothing');
    } finally {
      if (perLook) {
        this.#pages.delete(watch.id);
        await pages.close(tabId);
      }
    }
  }
}

/** The site sent the read somewhere that signs in instead of where it was asked. */
export function movedToSignIn(asked: string, landed: string): boolean {
  if (landed === '' || landed === asked) return false;
  try {
    const from = new URL(asked);
    const to = new URL(landed);
    if (to.pathname === from.pathname && to.host === from.host) return false;
    return SIGN_IN_PATH.test(to.pathname) && !SIGN_IN_PATH.test(from.pathname);
  } catch {
    return false;
  }
}
