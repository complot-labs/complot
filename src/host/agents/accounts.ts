/**
 * The sign-ins of the apps a person connects with their own account: the
 * whole sign-in (`oauth.ts`), the tokens sealed by the OS store, renewed
 * before they end and once after a refusal, and the lapse when the service no
 * longer takes them. An app connected with a key the person pasted is kept
 * the same way: the key is sealed only once its server took it, and a refusal
 * later lapses it. The host is the only client: a session reaches an app
 * through the tool hub (`remote`), never with its token or its key. A service
 * that lets in only apps registered with it is signed in to through the
 * person's own app: its client ID travels with the app, its secret only in
 * memory until the sign-in worked, then sealed with the tokens. A mailbox
 * reached through the app's own mail connector is kept as a key is: its app
 * password sealed once the service took it, a refusal later lapsing it. So is
 * a calendar's private address, which is the key to it.
 */
import { randomBytes } from 'node:crypto';
import type { Logger } from '../../node/log';
import type {
  AppKeyFailure,
  AppMailFailure,
  AppSignIn,
  AppSignReason,
  AppSignState,
  AppStoreFailure,
  ConnectedApp,
} from '../../shared/agents';
import { catalogApp, OWN_APP_PORT } from '../../shared/app-catalog';
import type { RemoteApp, RemoteTool } from '../tools/remote';
import { AppError, type AppStore } from './apps';
import { FeedClient, feedOf } from './calendar-feed';
import {
  MAIL_LAPSES,
  MailClient,
  MailError,
  type MailServers,
  mailFailure,
  mailOf,
  serversOf,
} from './mail';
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
  ownClient,
  pkce,
  preflight,
  refresh,
  register,
  SIGN_IN_MS,
  SignInError,
  type Tokens,
} from './oauth';
import { type CallResult, RemoteClient, RemoteError } from './remote-client';
import { systemTimeZone } from './schedule';
import { ShopifyClient, type StoreCredential, StoreError, storeOf } from './shopify';

/** What the host calls an app through: a service's tool server, or the app's own connector. */
interface AppClient {
  tools(signal: AbortSignal, fresh?: boolean): Promise<readonly RemoteTool[]>;
  call(name: string, input: unknown, signal: AbortSignal): Promise<CallResult>;
  reset(): void;
}

/** A store's refusals that mean what the app holds no longer works: the store lapsed. */
const STORE_LAPSES: ReadonlySet<AppStoreFailure> = new Set([
  'refused',
  'unknownClient',
  'wrongSecret',
  'otherOrg',
  'notInstalled',
  'noStore',
]);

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
  /** How long a server may take to list its tools when a key is first given (10 s). */
  readonly keyCheckMs?: number;
  /** The port the person's own app returns to (`OWN_APP_PORT`; a test gives a free one). */
  readonly ownAppPort?: number;
  /** Where a store's own address is reached (`https://<domain>`; a test points it at a stand-in). */
  readonly storeOrigin?: (domain: string) => string;
  /** The wait after a store asked to slow down (a test makes it instant). */
  readonly storeSleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Where a mailbox's servers are reached (the service's own; a test points them at stand-ins). */
  readonly mailServers?: (service: string) => MailServers | null;
}

/** How a first answer with a key ended: the server's tools, or why it did not answer them. */
export type KeyCheck =
  | { readonly tools: readonly RemoteTool[] }
  | { readonly failed: AppKeyFailure; readonly detail: string | null };

/** How a first answer from a store ended: the tools its app may use, or why it did not answer. */
export type StoreCheck =
  | { readonly tools: readonly RemoteTool[] }
  | { readonly failed: AppStoreFailure; readonly detail: string | null };

/** How a first sign-in to a mailbox ended: its tools, or why it did not sign in. */
export type MailCheck =
  | { readonly tools: readonly RemoteTool[] }
  | { readonly failed: AppMailFailure };

const KEY_CHECK_MS = 10_000;

/** What an agent's call reads when the app cannot be reached with its sign-in. */
export function lapsedWords(name: string): string {
  return `The sign-in to ${name} lapsed. Tell the person it needs to be reconnected in Settings › Apps; until then ${name} cannot be used.`;
}

export class Accounts {
  readonly #o: AccountsOptions;
  readonly #pending = new Map<string, AbortController>();
  readonly #clients = new Map<string, AppClient>();
  /** Unsealed sign-ins, by app: the host keeps them in memory only. */
  readonly #open = new Map<string, Sealed>();
  readonly #renewing = new Map<string, Promise<string>>();
  /** Keys read from the OS store, by app: the host keeps them in memory only. */
  readonly #keys = new Map<string, string>();
  /** The secret of a person's own app, given for a sign-in that has not worked yet (memory only). */
  readonly #ownSecrets = new Map<string, string | null>();

  constructor(options: AccountsOptions) {
    this.#o = options;
  }

  /**
   * A sign-in a previous host left waiting cannot finish: it says so. An app
   * whose key a previous host was still checking never had its key kept: it
   * goes, as a key that did not work does.
   */
  recover(): void {
    for (const app of this.#o.apps.list()) {
      if (app.signIn?.state !== 'signingIn') continue;
      if (app.transport.kind === 'key') this.#o.apps.remove(app.id);
      else this.#set(app.id, 'failed', 'cancelled', null);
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

  /**
   * Starts signing in through the person's own app, with the secret they just
   * gave (`null`: the service gives none). It is held in memory for this
   * sign-in and sealed with the tokens once it worked.
   */
  beginOwn(appId: string, secret: string | null): ConnectedApp {
    const app = this.#require(appId);
    if (app.transport.kind !== 'account' || app.transport.clientId === undefined) {
      throw new AppError('This app does not sign in through an app of its own');
    }
    this.#ownSecrets.set(appId, secret);
    return this.begin(appId);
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
    this.#keys.delete(appId);
    this.#ownSecrets.delete(appId);
  }

  /**
   * Gives an app reached with a key its key: its server is asked for its
   * tools with it first, and only a key the server took is sealed and kept.
   * Anything else comes back as the reason, and the app stays as it was.
   */
  async takeKey(appId: string, key: string, signal: AbortSignal): Promise<KeyCheck> {
    const app = this.#require(appId);
    if (app.transport.kind !== 'key') throw new AppError('This app does not take a key');
    const given = key.trim();
    const probe: Pick<AppClient, 'tools'> =
      feedOf(app) !== null
        ? this.#feed(async () => given)
        : new RemoteClient(
            app.transport.url,
            {
              token: async () => given,
              renew: async () => {
                throw new RemoteError('lapsed', 'The service refused the key');
              },
            },
            {
              ...(this.#o.fetch === undefined ? {} : { fetch: this.#o.fetch }),
              now: this.#o.now,
              header: { name: app.transport.header, prefix: app.transport.prefix },
              timeoutMs: this.#o.keyCheckMs ?? KEY_CHECK_MS,
            },
          );
    const started = this.#o.now();
    let tools: readonly RemoteTool[];
    try {
      tools = await probe.tools(signal, true);
    } catch (error) {
      return { failed: keyFailure(error), detail: keyDetail(error, given) };
    }
    try {
      await this.#o.apps.sealSignIn(appId, { key: given });
    } catch {
      return { failed: 'storage', detail: null };
    }
    this.#keys.set(appId, given);
    this.#clients.get(appId)?.reset();
    this.#clients.delete(appId);
    this.#o.apps.recordTest(appId, {
      ok: true,
      tools: tools.map((tool) => tool.name),
      error: null,
      at: started,
      ms: this.#o.now() - started,
    });
    this.#set(appId, 'connected', null, null, [new URL(app.transport.url).host]);
    return { tools };
  }

  /**
   * Gives a store reached through the app's own connector what the service
   * gave the person, at the store's address `domain`: the store is asked
   * what the app may use with it first, and only what worked is kept (the
   * address and the client ID beside the app, the secret or the token
   * sealed). Anything else comes back as the reason, and the app stays as it
   * was.
   */
  async takeStore(
    appId: string,
    domain: string,
    given: StoreCredential,
    signal: AbortSignal,
  ): Promise<StoreCheck> {
    const app = this.#require(appId);
    if (storeOf(app) === null) throw new AppError('This app is not a store');
    const probe = this.#shop(domain, async () => given, this.#o.keyCheckMs ?? KEY_CHECK_MS);
    const started = this.#o.now();
    let tools: readonly RemoteTool[];
    try {
      tools = await probe.check(signal);
    } catch (error) {
      if (error instanceof StoreError) {
        return {
          failed: error.reason,
          detail: error.status === null || error.reason !== 'status' ? null : String(error.status),
        };
      }
      if (signal.aborted) throw error;
      return { failed: 'unreachable', detail: null };
    }
    const key = 'token' in given ? given.token : given.secret;
    try {
      this.#o.apps.setStore(
        appId,
        `https://${domain}`,
        'token' in given ? null : given.clientId,
        this.#o.now(),
      );
      await this.#o.apps.sealSignIn(appId, { key });
    } catch {
      return { failed: 'storage', detail: null };
    }
    this.#keys.set(appId, key);
    this.#clients.get(appId)?.reset();
    this.#clients.delete(appId);
    this.#o.apps.recordTest(appId, {
      ok: true,
      tools: tools.map((tool) => tool.name),
      error: null,
      at: started,
      ms: this.#o.now() - started,
    });
    this.#set(appId, 'connected', null, null, [domain]);
    return { tools };
  }

  /**
   * Gives a mailbox reached through the app's own mail connector the address
   * and app password the person typed: the service is signed in to with them
   * once first, and only what it took is kept (the address beside the app,
   * the app password sealed). Anything else comes back as the reason, and the
   * app stays as it was.
   */
  async takeMail(
    appId: string,
    address: string,
    password: string,
    signal: AbortSignal,
  ): Promise<MailCheck> {
    const app = this.#require(appId);
    const mailbox = mailOf(app);
    if (mailbox === null) throw new AppError('This app is not a mailbox');
    const servers = this.#mailServers(mailbox.service);
    const probe = new MailClient(address, async () => password, servers, {
      timeoutMs: this.#o.keyCheckMs ?? KEY_CHECK_MS,
    });
    const started = this.#o.now();
    let tools: readonly RemoteTool[];
    try {
      tools = await probe.check(signal);
    } catch (error) {
      if (error instanceof MailError) return { failed: error.reason };
      if (signal.aborted) throw error;
      return { failed: 'unreachable' };
    }
    try {
      this.#o.apps.setAccount(appId, address, this.#o.now());
      await this.#o.apps.sealSignIn(appId, { key: password });
    } catch {
      return { failed: 'storage' };
    }
    this.#keys.set(appId, password);
    this.#clients.get(appId)?.reset();
    this.#clients.delete(appId);
    this.#o.apps.recordTest(appId, {
      ok: true,
      tools: tools.map((tool) => tool.name),
      error: null,
      at: started,
      ms: this.#o.now() - started,
    });
    this.#set(appId, 'connected', null, null, [servers.imap.host, servers.smtp.host]);
    return { tools };
  }

  stop(): void {
    for (const controller of this.#pending.values()) controller.abort();
    this.#pending.clear();
  }

  /**
   * The app's tools, for a session, a watch or a test from the Apps page. A
   * connector someone else made is not believed when it says a tool only
   * reads: each of its tools is marked as one that acts, so every use of it
   * asks. (Marked, not left unsaid: a tool that says nothing is judged by its
   * name for a watch, and the name is theirs too.) No watch runs on it.
   */
  async tools(
    app: ConnectedApp,
    signal: AbortSignal,
    fresh = false,
  ): Promise<readonly RemoteTool[]> {
    const tools = await this.#guard(app, () => this.#client(app).tools(signal, fresh));
    const kind = app.transport.kind;
    const from = kind === 'account' || kind === 'key' ? app.transport.from : undefined;
    return from === undefined || from.service
      ? tools
      : tools.map((tool) => ({
          ...tool,
          annotations: { ...tool.annotations, readOnlyHint: false },
        }));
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
    const own = app.transport.kind === 'account' ? (app.transport.clientId ?? null) : null;
    try {
      const found = await discover(url, { ...this.#fetchOptions(signal), registers: own === null });
      // The person's own app asks for what the service's own page names, where it names fewer.
      const scope = own === null ? undefined : this.#ownWay(app)?.scope;
      const discovery = scope === undefined ? found : { ...found, scope };
      this.#set(app.id, 'signingIn', null, null, discovery.hosts);
      loopback =
        own === null
          ? await Loopback.open(this.#o.words())
          : await Loopback.openAt(this.#o.words(), this.#o.ownAppPort ?? OWN_APP_PORT);
      const client =
        own === null
          ? await register(discovery.server, loopback.redirectUri, {
              ...this.#fetchOptions(signal),
              name: 'Complot',
            })
          : ownClient(discovery.server, own, await this.#ownSecret(app));
      const pair = pkce();
      const state = randomBytes(16).toString('base64url');
      const address = authorizationUrl(discovery, client, {
        redirectUri: loopback.redirectUri,
        challenge: pair.challenge,
        state,
      });
      // An unknown client or an unlisted return address, said here when the service says it.
      if (own !== null) await preflight(address, loopback.redirectUri, this.#fetchOptions(signal));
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
      ).catch((error: unknown) => {
        // The person's own app refused at the token endpoint: its secret, or its client.
        if (own !== null && error instanceof SignInError && error.reason === 'expired') {
          throw /invalid_client|unauthorized_client/.test(error.message)
            ? new SignInError(
                client.clientSecret === null ? 'unknownClient' : 'wrongSecret',
                error.message,
              )
            : new SignInError('refused', error.message);
        }
        throw error;
      });
      const sealed: Sealed = { discovery: pick(discovery), client, tokens };
      const now = this.#o.apps.get(app.id)?.transport;
      try {
        // It answered anyone before, and asks for a sign-in now.
        if (now?.kind === 'account' && now.open) {
          this.#o.apps.setOpen(app.id, false, this.#o.now());
        }
        await this.#o.apps.sealSignIn(app.id, sealed);
      } catch {
        throw new SignInError('storage', 'The sign-in could not be stored safely');
      }
      this.#open.set(app.id, sealed);
      this.#clients.get(app.id)?.reset();
      this.#clients.delete(app.id);
      this.#set(app.id, 'connected', null, null, discovery.hosts);
      // Its tools, counted once as a key's first answer is: the interface says how many.
      void this.#count(app.id);
    } catch (error) {
      if (this.#o.apps.get(app.id) === null) return;
      // A server that asks nobody to sign in is connected as it is.
      if (own === null && error instanceof SignInError && error.open) {
        this.#open.delete(app.id);
        this.#clients.get(app.id)?.reset();
        this.#clients.delete(app.id);
        this.#o.apps.setOpen(app.id, true, this.#o.now());
        this.#set(app.id, 'connected', null, null, [new URL(url).host]);
        void this.#count(app.id);
        return;
      }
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
      this.#ownSecrets.delete(app.id);
    }
  }

  /** Lists a newly signed-in app's tools once and keeps the list as its test. */
  async #count(appId: string): Promise<void> {
    const app = this.#o.apps.get(appId);
    if (app === null) return;
    const started = this.#o.now();
    try {
      const tools = await this.tools(app, AbortSignal.timeout(20_000), true);
      this.#o.apps.recordTest(appId, {
        ok: true,
        tools: tools.map((tool) => tool.name),
        error: null,
        at: started,
        ms: this.#o.now() - started,
      });
      const now = this.#o.apps.get(appId);
      if (now !== null) this.#o.changed(now, now.signIn?.state ?? null);
    } catch {
      // A count is not a test the person asked for: a failure here waits for theirs.
    }
  }

  /** How the listed service of an app takes the person's own app, if it does. */
  #ownWay(app: ConnectedApp) {
    const service = app.transport.kind === 'account' ? app.transport.service : null;
    return service === null ? undefined : catalogApp(service)?.ownApp;
  }

  /**
   * The secret of the person's own app: the one just given, else the one
   * sealed with its last sign-in. A service that gives a secret needs it.
   */
  async #ownSecret(app: ConnectedApp): Promise<string | null> {
    if (this.#ownSecrets.has(app.id)) return this.#ownSecrets.get(app.id) ?? null;
    let sealed: Sealed | null = null;
    try {
      sealed = (await this.#o.apps.openSignIn(app.id)) as Sealed | null;
    } catch {}
    const own = app.transport.kind === 'account' ? app.transport.clientId : undefined;
    const kept = sealed?.client?.clientId === own ? (sealed?.client.clientSecret ?? null) : null;
    if (kept === null && this.#ownWay(app)?.secret === true) {
      throw new SignInError('wrongSecret', 'The app’s secret is needed again');
    }
    return kept;
  }

  // -------------------------------------------------------------- tokens

  #client(app: ConnectedApp): AppClient {
    let client = this.#clients.get(app.id);
    const mailbox = mailOf(app);
    if (client === undefined && mailbox !== null) {
      client = this.#mailClient(app.id, mailbox.address, mailbox.service);
      this.#clients.set(app.id, client);
    }
    if (client === undefined && feedOf(app) !== null) {
      client = this.#feed(() => this.#key(app.id));
      this.#clients.set(app.id, client);
    }
    const store = storeOf(app);
    if (client === undefined && store !== null) {
      client = this.#storeClient(app.id, store);
      this.#clients.set(app.id, client);
    }
    if (client === undefined) {
      const transport = app.transport;
      const options = {
        ...(this.#o.fetch === undefined ? {} : { fetch: this.#o.fetch }),
        now: this.#o.now,
      };
      client =
        transport.kind === 'key'
          ? new RemoteClient(
              transport.url,
              {
                token: () => this.#key(app.id),
                // A key is not renewed: refused once, it lapsed.
                renew: async () => {
                  throw new RemoteError('lapsed', 'The service refused the key');
                },
              },
              { ...options, header: { name: transport.header, prefix: transport.prefix } },
            )
          : transport.kind === 'account' && transport.open
            ? new RemoteClient(
                transport.url,
                {
                  // Nothing to send. A refusal means it asks for a sign-in now.
                  token: async () => '',
                  renew: async () => {
                    throw new RemoteError('lapsed', 'The service asks for a sign-in now');
                  },
                },
                options,
              )
            : new RemoteClient(
                transport.kind === 'account' ? transport.url : '',
                {
                  token: (signal) => this.#token(app.id, signal),
                  renew: (signal) => this.#renew(app.id, signal),
                },
                options,
              );
      this.#clients.set(app.id, client);
    }
    return client;
  }

  /** A store's connector, with what is sealed for it; a refusal of it lapses the store. */
  #storeClient(appId: string, domain: string): AppClient {
    const shop = this.#shop(domain, async () => {
      const key = await this.#key(appId);
      const now = this.#o.apps.get(appId);
      const clientId = now?.transport.kind === 'key' ? now.transport.clientId : undefined;
      return clientId === undefined ? { token: key } : { clientId, secret: key };
    });
    const said = (error: unknown): never => {
      if (error instanceof StoreError && STORE_LAPSES.has(error.reason)) {
        throw new RemoteError('lapsed', error.message);
      }
      // Anything else is said to the model as it is: a busy store, a scope it lacks.
      throw error instanceof StoreError ? new Error(error.message) : error;
    };
    return {
      tools: (signal, fresh) => shop.tools(signal, fresh).catch(said),
      call: (name, input, signal) => shop.call(name, input, signal).catch(said),
      reset: () => shop.reset(),
    };
  }

  /** A mailbox's connector, with its sealed app password; a refusal of it lapses the mailbox. */
  #mailClient(appId: string, address: string, service: string): AppClient {
    const mail = new MailClient(address, () => this.#key(appId), this.#mailServers(service));
    const said = (error: unknown): never => {
      if (error instanceof MailError && MAIL_LAPSES.has(error.reason)) {
        throw new RemoteError('lapsed', error.message);
      }
      // Anything else is said to the model as it is: a server busy or out of reach, a step refused.
      throw error;
    };
    return {
      tools: (signal, fresh) => mail.tools(signal, fresh).catch(said),
      call: (name, input, signal) => mail.call(name, input, signal).catch(said),
      reset: () => mail.reset(),
    };
  }

  /** A calendar's reader, at the private address kept as its key. */
  #feed(address: () => Promise<string>): FeedClient {
    return new FeedClient(address, {
      ...(this.#o.fetch === undefined ? {} : { fetch: this.#o.fetch }),
      now: this.#o.now,
      zone: systemTimeZone,
    });
  }

  #mailServers(service: string): MailServers {
    const servers = (this.#o.mailServers ?? serversOf)(service);
    if (servers === null) throw mailFailure('unreachable');
    return servers;
  }

  #shop(
    domain: string,
    credential: () => Promise<StoreCredential>,
    timeoutMs?: number,
  ): ShopifyClient {
    return new ShopifyClient(domain, credential, {
      ...(this.#o.fetch === undefined ? {} : { fetch: this.#o.fetch }),
      now: this.#o.now,
      ...(this.#o.storeOrigin === undefined ? {} : { origin: this.#o.storeOrigin }),
      ...(this.#o.storeSleep === undefined ? {} : { sleep: this.#o.storeSleep }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
  }

  /** An app's key, read from the OS store once. */
  async #key(appId: string): Promise<string> {
    const held = this.#keys.get(appId);
    if (held !== undefined) return held;
    let stored: unknown;
    try {
      stored = await this.#o.apps.openSignIn(appId);
    } catch {
      throw new RemoteError('lapsed', 'The key could not be read');
    }
    const key = (stored as { key?: unknown } | null)?.key;
    if (typeof key !== 'string' || key === '') {
      this.#lapse(appId, 'No key is stored', 'refused');
      throw new RemoteError('lapsed', 'No key is stored');
    }
    this.#keys.set(appId, key);
    return key;
  }

  /** Runs a call to the app, turning a lapsed sign-in into words the model can act on, once. */
  async #guard<T>(app: ConnectedApp, work: () => Promise<T>): Promise<T> {
    const current = this.#o.apps.get(app.id);
    if (current === null) throw new Error(`${app.name} is no longer connected`);
    const words = (): string =>
      mailOf(current) !== null
        ? mailLapsedWords(current.name)
        : storeOf(current) !== null
          ? storeLapsedWords(current.name)
          : feedOf(current) !== null
            ? feedLapsedWords(current.name)
            : current.transport.kind === 'key'
              ? keyLapsedWords(current.name)
              : lapsedWords(current.name);
    if (current.signIn?.state !== 'connected') throw new Error(words());
    try {
      return await work();
    } catch (error) {
      if (error instanceof RemoteError && error.reason === 'lapsed') {
        if (current.transport.kind === 'key') {
          this.#lapse(app.id, 'The service refused the key', 'refused');
          throw new Error(words());
        }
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

  #lapse(appId: string, detail: string, reason: AppSignReason = 'expired'): void {
    this.#open.delete(appId);
    this.#keys.delete(appId);
    this.#clients.get(appId)?.reset();
    const app = this.#o.apps.get(appId);
    if (app === null || app.signIn?.state === 'lapsed') return;
    this.#set(appId, 'lapsed', reason, detail);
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

/** What an agent's call reads when the app's key is no longer taken. */
export function keyLapsedWords(name: string): string {
  return `${name} no longer takes its key. Tell the person it needs a new key in Settings › Apps; until then ${name} cannot be used.`;
}

/** What an agent's call reads when a calendar no longer answers at its private address. */
export function feedLapsedWords(name: string): string {
  return `${name} no longer answers at the address the person gave. Tell the person to connect it again in Settings › Apps with its new address; until then ${name} cannot be read.`;
}

/** What an agent's call reads when a mailbox no longer takes its app password. */
export function mailLapsedWords(name: string): string {
  return `${name} no longer takes its app password. Tell the person to connect it again in Settings › Apps with a new app password; until then ${name} cannot be used.`;
}

/** What an agent's call reads when a store no longer lets the app in. */
export function storeLapsedWords(name: string): string {
  return `${name} no longer lets the app in. Tell the person it needs to be connected again in Settings › Apps; until then ${name} cannot be used.`;
}

/** Why a server did not take a key, for the interface to word. */
function keyFailure(error: unknown): AppKeyFailure {
  if (!(error instanceof RemoteError)) return 'unreachable';
  switch (error.reason) {
    case 'lapsed':
      return 'refused';
    case 'status':
      return error.status === 401 || error.status === 403 ? 'refused' : 'status';
    case 'timeout':
      return 'timeout';
    case 'protocol':
      return 'protocol';
    default:
      return 'unreachable';
  }
}

/** The server's own words for a failure, a detail only: never the key, even if it said it back. */
function keyDetail(error: unknown, key: string): string | null {
  if (error instanceof RemoteError && error.reason === 'status' && error.status !== null) {
    return String(error.status);
  }
  if (!(error instanceof RemoteError) || error.reason !== 'protocol') return null;
  const said = error.message.slice(0, 300);
  return key.length >= 4 ? said.split(key).join('…') : said;
}

function pick(discovery: Discovery): Sealed['discovery'] {
  return {
    resource: discovery.resource,
    server: discovery.server,
    scope: discovery.scope,
    hosts: discovery.hosts,
  };
}
