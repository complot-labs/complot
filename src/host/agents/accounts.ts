/**
 * The sign-ins of the apps a person connects with their own account: the
 * whole sign-in (`oauth.ts`), the tokens sealed by the OS store, renewed
 * before they end and once after a refusal, and the lapse when the service no
 * longer takes them. The host is the only client: a session reaches an app
 * through the tool hub (`remote`), never with its token.
 */
import { randomBytes } from 'node:crypto';
import type { Logger } from '../../node/log';
import type { AppSignIn, AppSignReason, AppSignState, ConnectedApp } from '../../shared/agents';
import type { RemoteApp, RemoteTool } from '../tools/remote';
import { AppError, type AppStore } from './apps';
import {
  type AuthServer,
  authorizationUrl,
  type Client,
  type ClosingWords,
  type Discovery,
  discover,
  exchange,
  type Fetch,
  Loopback,
  pkce,
  refresh,
  register,
  SIGN_IN_MS,
  SignInError,
  type Tokens,
} from './oauth';
import { type CallResult, RemoteClient, RemoteError } from './remote-client';

/** What is sealed for one app. */
interface Sealed {
  readonly discovery: {
    readonly resource: string;
    readonly server: AuthServer;
    readonly scope: string | null;
    readonly hosts: readonly string[];
  };
  readonly client: Client;
  readonly tokens: Tokens;
}

/** A token this close to its end is renewed before it is used. */
const EARLY_MS = 60_000;

export interface AccountsOptions {
  readonly apps: AppStore;
  readonly log: Logger;
  /** Opens the service's own sign-in page in the person's browser. */
  readonly open: (url: string) => Promise<void>;
  /** The closing page's words, in the person's language. */
  readonly words: () => ClosingWords;
  readonly now: () => number;
  /** An app's sign-in changed state (`before`: what it was). */
  readonly changed: (app: ConnectedApp, before: AppSignState | null) => void;
  readonly fetch?: Fetch;
  readonly signInMs?: number;
}

/** What an agent's call reads when the app cannot be reached with its sign-in. */
export function lapsedWords(name: string): string {
  return `The sign-in to ${name} lapsed. Tell the person it needs to be reconnected in Settings › Apps; until then ${name} cannot be used.`;
}

export class Accounts {
  readonly #o: AccountsOptions;
  readonly #pending = new Map<string, AbortController>();
  readonly #clients = new Map<string, RemoteClient>();
  /** Unsealed sign-ins, by app: the host keeps them in memory only. */
  readonly #open = new Map<string, Sealed>();
  readonly #renewing = new Map<string, Promise<string>>();

  constructor(options: AccountsOptions) {
    this.#o = options;
  }

  /** A sign-in a previous host left waiting cannot finish: it says so. */
  recover(): void {
    for (const app of this.#o.apps.list()) {
      if (app.signIn?.state === 'signingIn') this.#set(app.id, 'failed', 'cancelled', null);
    }
  }

  /** Starts signing in (a new app or one that lapsed or failed). Returns at once. */
  begin(appId: string): ConnectedApp {
    const app = this.#require(appId);
    if (app.transport.kind !== 'account') throw new AppError('This app does not sign in');
    this.#pending.get(appId)?.abort();
    const controller = new AbortController();
    this.#pending.set(appId, controller);
    const started = this.#set(appId, 'signingIn', null, null, app.signIn?.hosts ?? []);
    void this.#signIn(started, app.transport.url, controller.signal).finally(() => {
      if (this.#pending.get(appId) === controller) this.#pending.delete(appId);
    });
    return started;
  }

  /** Stops a sign-in that waits for the browser. */
  cancel(appId: string): ConnectedApp {
    const controller = this.#pending.get(appId);
    controller?.abort();
    return this.#require(appId);
  }

  /** The app was removed: what the host held of it goes. */
  forget(appId: string): void {
    this.#pending.get(appId)?.abort();
    this.#pending.delete(appId);
    this.#clients.delete(appId);
    this.#open.delete(appId);
  }

  stop(): void {
    for (const controller of this.#pending.values()) controller.abort();
    this.#pending.clear();
  }

  /** The app's tools, for a test from the Apps page. */
  async tools(
    app: ConnectedApp,
    signal: AbortSignal,
    fresh = false,
  ): Promise<readonly RemoteTool[]> {
    return this.#guard(app, () => this.#client(app).tools(signal, fresh));
  }

  async call(
    app: ConnectedApp,
    tool: string,
    input: unknown,
    signal: AbortSignal,
  ): Promise<CallResult> {
    return this.#guard(app, () => this.#client(app).call(tool, input, signal));
  }

  /** The app as the tool hub offers it to a session. */
  remote(
    app: ConnectedApp,
    name: string,
    extra: Pick<RemoteApp, 'actsFreely' | 'approvalTitle'> = {},
  ): RemoteApp {
    return {
      name,
      label: app.name,
      tools: (signal) => this.tools(app, signal),
      call: (tool, input, signal) => this.call(app, tool, input, signal),
      ...extra,
    };
  }

  // ------------------------------------------------------------- sign-in

  async #signIn(app: ConnectedApp, url: string, signal: AbortSignal): Promise<void> {
    let loopback: Loopback | null = null;
    try {
      const discovery = await discover(url, this.#fetchOptions(signal));
      this.#set(app.id, 'signingIn', null, null, discovery.hosts);
      loopback = await Loopback.open(this.#o.words());
      const client = await register(discovery.server, loopback.redirectUri, {
        ...this.#fetchOptions(signal),
        name: 'Complot',
      });
      const pair = pkce();
      const state = randomBytes(16).toString('base64url');
      const address = authorizationUrl(discovery, client, {
        redirectUri: loopback.redirectUri,
        challenge: pair.challenge,
        state,
      });
      const waiting = loopback.wait(
        { state, issuer: discovery.server.issuer, issRequired: discovery.server.issParameter },
        this.#o.signInMs ?? SIGN_IN_MS,
        signal,
      );
      // A failed wait is read below; this keeps it from counting as unhandled meanwhile.
      waiting.catch(() => undefined);
      await this.#o.open(address);
      const code = await waiting;
      const tokens = await exchange(
        discovery,
        client,
        { code, verifier: pair.verifier, redirectUri: loopback.redirectUri },
        { ...this.#fetchOptions(signal), now: this.#o.now() },
      );
      const sealed: Sealed = { discovery: pick(discovery), client, tokens };
      try {
        await this.#o.apps.sealSignIn(app.id, sealed);
      } catch {
        throw new SignInError('storage', 'The sign-in could not be stored safely');
      }
      this.#open.set(app.id, sealed);
      this.#clients.get(app.id)?.reset();
      this.#set(app.id, 'connected', null, null, discovery.hosts);
    } catch (error) {
      if (this.#o.apps.get(app.id) === null) return;
      const reason: AppSignReason =
        error instanceof SignInError ? error.reason : signal.aborted ? 'cancelled' : 'refused';
      const detail =
        error instanceof SignInError ? error.message : signal.aborted ? null : 'The sign-in failed';
      if (!(error instanceof SignInError) && !signal.aborted) {
        this.#o.log.warn('sign-in failed', { app: app.id, error });
      }
      this.#set(app.id, 'failed', reason, detail);
    } finally {
      loopback?.close();
    }
  }

  // -------------------------------------------------------------- tokens

  #client(app: ConnectedApp): RemoteClient {
    let client = this.#clients.get(app.id);
    if (client === undefined) {
      const url = app.transport.kind === 'account' ? app.transport.url : '';
      client = new RemoteClient(
        url,
        {
          token: (signal) => this.#token(app.id, signal),
          renew: (signal) => this.#renew(app.id, signal),
        },
        { ...(this.#o.fetch === undefined ? {} : { fetch: this.#o.fetch }), now: this.#o.now },
      );
      this.#clients.set(app.id, client);
    }
    return client;
  }

  /** Runs a call to the app, turning a lapsed sign-in into words the model can act on, once. */
  async #guard<T>(app: ConnectedApp, work: () => Promise<T>): Promise<T> {
    const current = this.#o.apps.get(app.id);
    if (current === null) throw new Error(`${app.name} is no longer connected`);
    if (current.signIn?.state !== 'connected') throw new Error(lapsedWords(current.name));
    try {
      return await work();
    } catch (error) {
      if (error instanceof RemoteError && error.reason === 'lapsed') {
        this.#lapse(app.id, 'The service refused the sign-in');
        throw new Error(lapsedWords(current.name));
      }
      if (error instanceof SignInError && error.reason === 'expired') {
        throw new Error(lapsedWords(current.name));
      }
      throw error;
    }
  }

  async #sealed(appId: string): Promise<Sealed> {
    const held = this.#open.get(appId);
    if (held !== undefined) return held;
    let stored: unknown;
    try {
      stored = await this.#o.apps.openSignIn(appId);
    } catch {
      throw new RemoteError('lapsed', 'The sign-in could not be read');
    }
    if (stored === null) {
      this.#lapse(appId, 'No sign-in is stored');
      throw new RemoteError('lapsed', 'No sign-in is stored');
    }
    const sealed = stored as Sealed;
    this.#open.set(appId, sealed);
    return sealed;
  }

  async #token(appId: string, signal: AbortSignal): Promise<string> {
    const sealed = await this.#sealed(appId);
    const ends = sealed.tokens.expiresAt;
    if (ends !== null && ends - this.#o.now() < EARLY_MS) return this.#renew(appId, signal);
    return sealed.tokens.access;
  }

  /** One renewal at a time per app; the others wait for it. */
  #renew(appId: string, signal: AbortSignal): Promise<string> {
    const running = this.#renewing.get(appId);
    if (running !== undefined) return running;
    const work = this.#refresh(appId, signal).finally(() => this.#renewing.delete(appId));
    this.#renewing.set(appId, work);
    return work;
  }

  async #refresh(appId: string, signal: AbortSignal): Promise<string> {
    const sealed = await this.#sealed(appId);
    if (sealed.tokens.refresh === null) {
      this.#lapse(appId, 'The service gave no way to stay signed in');
      throw new RemoteError('lapsed', 'The sign-in ended');
    }
    let tokens: Tokens;
    try {
      tokens = await refresh(sealed.discovery, sealed.client, sealed.tokens.refresh, {
        ...this.#fetchOptions(signal),
        now: this.#o.now(),
      });
    } catch (error) {
      // Only the service saying no ends a sign-in; a network failure keeps it.
      if (error instanceof SignInError && error.reason === 'expired') {
        this.#lapse(appId, error.message);
        throw new RemoteError('lapsed', 'The sign-in lapsed');
      }
      if (error instanceof SignInError) throw new RemoteError('unreachable', error.message);
      throw error;
    }
    const next: Sealed = { ...sealed, tokens };
    this.#open.set(appId, next);
    try {
      await this.#o.apps.sealSignIn(appId, next);
    } catch (error) {
      // The token in memory still works; the next start asks for a new sign-in if it must.
      this.#o.log.warn('a renewed sign-in could not be stored', { app: appId, error });
    }
    return tokens.access;
  }

  #lapse(appId: string, detail: string): void {
    this.#open.delete(appId);
    this.#clients.get(appId)?.reset();
    const app = this.#o.apps.get(appId);
    if (app === null || app.signIn?.state === 'lapsed') return;
    this.#set(appId, 'lapsed', 'expired', detail);
  }

  // ----------------------------------------------------------- internals

  #set(
    appId: string,
    state: AppSignState,
    reason: AppSignReason | null,
    detail: string | null,
    hosts?: readonly string[],
  ): ConnectedApp {
    const before = this.#o.apps.get(appId);
    const signIn: AppSignIn = {
      state,
      reason,
      detail,
      at: this.#o.now(),
      hosts: hosts ?? before?.signIn?.hosts ?? [],
    };
    const app = this.#o.apps.setSignIn(appId, signIn, this.#o.now());
    this.#o.changed(app, before?.signIn?.state ?? null);
    return app;
  }

  #require(appId: string): ConnectedApp {
    const app = this.#o.apps.get(appId);
    if (app === null) throw new AppError(`No app ${appId}`);
    return app;
  }

  #fetchOptions(signal: AbortSignal): { fetch?: Fetch; signal: AbortSignal } {
    return this.#o.fetch === undefined ? { signal } : { fetch: this.#o.fetch, signal };
  }
}

function pick(discovery: Discovery): Sealed['discovery'] {
  return {
    resource: discovery.resource,
    server: discovery.server,
    scope: discovery.scope,
    hosts: discovery.hosts,
  };
}
