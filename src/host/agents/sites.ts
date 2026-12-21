/**
 * Sites signed in to on an agent's computer. For a service whose own tool
 * server lets no app in, the person signs in themselves, in that agent's own
 * browser (its `agent:<id>` storage), with the page in their hands: the app
 * never types, reads, fills or keeps a password, a code or a cookie. A listed
 * service that names its signed-in address decides from the address its page
 * shows; any other site, and a listed one that names none, is signed in when
 * the person says so as they hand the page back.
 * Sign out erases that site's storage from that agent's browser only.
 *
 * A watch over such a site looks, once a minute, at something cheap the
 * service answers a signed-in browser (an unread-mail feed), through that
 * agent's own network stack: nothing is drawn and no turn is spent until
 * something is new.
 */
import type { Logger } from '../../node/log';
import type {
  AppSignIn,
  AppSignReason,
  AppSignState,
  AppTransport,
  ConnectedApp,
  SiteSignInStart,
} from '../../shared/agents';
import { APP_CATALOG, type SiteService, signedInAt } from '../../shared/app-catalog';
import { agentProfile, type BrowserTab, type ProfileId, webOrigin } from '../../shared/browser';
import type { BrowserService, BrowserTabEvent } from '../browser/service';
import { AppError, type AppStore } from './apps';
import type { Found } from './watches';

type SiteTransport = Extract<AppTransport, { kind: 'site' }>;

/** A listed service signed in to on an agent's computer, with its own page. */
export interface ListedSite {
  readonly id: string;
  readonly name: string;
  /** The service's own page. */
  readonly url: string;
  readonly site: SiteService;
}

/** Why a look at a site failed: signed out, no answer, or nothing to look at. */
export class SiteError extends Error {
  override readonly name = 'SiteError';
  readonly reason: 'lapsed' | 'unreachable' | 'noFeed';

  constructor(reason: SiteError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

export interface SitesOptions {
  readonly apps: AppStore;
  readonly browser: () => BrowserService | null;
  readonly log: Logger;
  readonly now: () => number;
  /** A listed service's site (tests point it at a stand-in). */
  readonly listed: (service: string) => ListedSite | null;
  /** A site's sign-in changed state (`before`: what it was). */
  readonly changed: (app: ConnectedApp, before: AppSignState | null) => void;
}

/** The listed services signed in to on an agent's computer, as the catalogue gives them. */
export function catalogSite(service: string): ListedSite | null {
  const listed = APP_CATALOG.find((app) => app.id === service);
  if (listed?.site === undefined) return null;
  return { id: listed.id, name: listed.name, url: listed.url, site: listed.site };
}

/** Whether an address is on one of a site's own domains or origins. */
export function onSite(
  transport: Pick<SiteTransport, 'origins' | 'domains'>,
  url: string,
): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const origin = webOrigin(url);
  if (origin !== null && transport.origins.includes(origin)) return true;
  return transport.domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export class SiteSignIns {
  readonly #o: SitesOptions;
  /** Pages the person signs in on, by tab: the app they are for. */
  readonly #pending = new Map<string, string>();
  #offs: (() => void)[] = [];

  constructor(options: SitesOptions) {
    this.#o = options;
  }

  /** Follows the agents' pages, and tells the browser which pages are on a signed-in site. */
  start(): void {
    // A page a previous host left in the person's hands is not followed any more.
    for (const app of this.#o.apps.list()) {
      if (app.transport.kind === 'site' && app.signIn?.state === 'signingIn') {
        this.#set(app.id, 'failed', 'cancelled');
      }
    }
    const browser = this.#o.browser();
    if (browser === null) return;
    this.#offs.push(browser.subscribe((event) => this.#onTab(event)));
    this.#offs.push(browser.setSignedIn((profile, url) => this.signedIn(profile, url)));
  }

  stop(): void {
    for (const off of this.#offs) off();
    this.#offs = [];
    this.#pending.clear();
  }

  /**
   * Opens an agent's computer at a listed service's sign-in page, in the
   * person's hands. One app per agent and service: a second sign-in reuses it.
   */
  async begin(agentId: string, service: string): Promise<SiteSignInStart> {
    const listed = this.#o.listed(service);
    if (listed === null)
      throw new AppError(`${service} is not signed in to on an agent’s computer`);
    const existing = this.#o.apps.sitesOf(agentId, service)[0];
    const app =
      existing ??
      this.#o.apps.addSite(
        listed.name,
        {
          kind: 'site',
          agentId,
          service,
          url: listed.url,
          signIn: listed.site.signIn,
          origins: [...listed.site.origins],
          domains: [...listed.site.domains],
        },
        this.#signIn('signingIn', null, null, hostsOf(listed.site.origins)),
        this.#o.now(),
      );
    return this.#open(app);
  }

  /** Opens the sign-in page of a site again (signed out, failed, or to sign in once more). */
  async again(appId: string): Promise<SiteSignInStart> {
    return this.#open(this.#site(appId));
  }

  /**
   * The person hands back a page they were asked to sign in on. A listed
   * service is signed in when its page showed it; any other site when the
   * person says so. Returns the app that changed, if any.
   */
  finish(tabId: string, signedIn: boolean): ConnectedApp | null {
    const browser = this.#o.browser();
    const tab = browser?.tab(tabId) ?? null;
    const pending = this.#pending.get(tabId);
    this.#pending.delete(tabId);
    let app: ConnectedApp | null = pending === undefined ? null : this.#o.apps.get(pending);
    if (app !== null) {
      const transport = app.transport as SiteTransport;
      const listed = transport.service === null ? null : this.#o.listed(transport.service);
      if (app.signIn?.state !== 'connected') {
        // A listed service that names its signed-in address is decided by its page; any other
        // site, and a listed one that names none, by the person.
        const shown = listed !== null && tab !== null && signedInAt(listed.site.signedIn, tab.url);
        const byPerson = listed === null || listed.site.signedIn === null;
        app =
          shown || (byPerson && signedIn)
            ? this.#set(app.id, 'connected', null)
            : this.#set(app.id, 'failed', 'cancelled');
      }
    } else if (signedIn && tab !== null) {
      app = this.#record(tab);
    }
    if (tab !== null) browser?.handBack(tabId);
    return app;
  }

  /** Erases a site's sign-in from its agent's browser; the app stays, signed out. */
  async signOut(appId: string): Promise<ConnectedApp> {
    const app = this.#site(appId);
    await this.#clear(app);
    return this.#set(app.id, 'lapsed', 'signedOut');
  }

  /** The app is being removed: its sign-in goes from the agent's browser first. */
  async forget(appId: string): Promise<void> {
    const app = this.#o.apps.get(appId);
    if (app?.transport.kind !== 'site') return;
    for (const [tabId, id] of this.#pending) if (id === appId) this.#pending.delete(tabId);
    await this.#clear(app).catch((error: unknown) =>
      this.#o.log.warn('a site’s sign-in was not cleared', { error }),
    );
  }

  /** Whether a page of this browser is on a site the person signed in to there. */
  signedIn(profile: ProfileId, url: string): boolean {
    if (!profile.startsWith('agent:')) return false;
    const agentId = profile.slice(6);
    return this.#o.apps
      .sitesOf(agentId)
      .some(
        (app) => app.signIn?.state === 'connected' && onSite(app.transport as SiteTransport, url),
      );
  }

  /**
   * One look at a signed-in site for a watch: its unread-mail feed, read in
   * the agent's own browser storage. When the feed is not there, whether the
   * site is still signed in is read the way the sign-in was, from the address
   * its own page lands on: signed out, the app says so once; still signed in,
   * the site gives this browser no feed, and the watch says that instead.
   */
  async look(app: ConnectedApp, signal: AbortSignal): Promise<Found[]> {
    if (app.transport.kind !== 'site') throw new SiteError('noFeed', 'Not a site');
    const transport = app.transport;
    const listed = transport.service === null ? null : this.#o.listed(transport.service);
    const feed = listed?.site.feed ?? null;
    if (feed === null) throw new SiteError('noFeed', `${app.name} has nothing a watch can read`);
    const browser = this.#o.browser();
    if (browser === null || !browser.available) {
      throw new SiteError('unreachable', 'The browser runs only inside the app');
    }
    let response: Awaited<ReturnType<BrowserService['fetchIn']>>;
    try {
      response = await abortable(browser.fetchIn(agentProfile(transport.agentId), feed), signal);
    } catch (error) {
      throw new SiteError('unreachable', error instanceof Error ? error.message : String(error));
    }
    const entries =
      response.status === 200 && sameHost(response.url, feed) ? parseFeed(response.body) : null;
    if (entries === null && listed !== null) {
      if (response.status >= 500) throw new SiteError('unreachable', String(response.status));
      let landed: string;
      try {
        landed = (
          await abortable(browser.fetchIn(agentProfile(transport.agentId), listed.url), signal)
        ).url;
      } catch (error) {
        throw new SiteError('unreachable', error instanceof Error ? error.message : String(error));
      }
      if (!signedInAt(listed.site.signedIn, landed)) {
        this.#lapse(app.id);
        throw new SiteError('lapsed', `${app.name} is signed out on this computer`);
      }
      throw new SiteError('noFeed', `${app.name} gives this browser no list of unread mail`);
    }
    if (entries === null) throw new SiteError('noFeed', 'Nothing a watch can read');
    return entries.map((entry) => ({ id: entry.id, data: JSON.stringify(entry.shown) }));
  }

  // ------------------------------------------------------------ internals

  async #open(app: ConnectedApp): Promise<SiteSignInStart> {
    const transport = app.transport as SiteTransport;
    const browser = this.#o.browser();
    if (browser === null || !browser.available) {
      throw new AppError('The agent’s computer runs only inside the app');
    }
    // Only one page at a time asks the person to sign in to this app.
    for (const [tabId, id] of this.#pending) {
      if (id === app.id) {
        this.#pending.delete(tabId);
        await browser.close(tabId);
      }
    }
    const tab = await browser.openHeld(agentProfile(transport.agentId), transport.signIn);
    this.#pending.set(tab.id, app.id);
    const started = this.#set(app.id, 'signingIn', null, tab.id);
    // Already signed in (Sign in again while it still was): the page goes straight there.
    this.#detect(tab);
    return { app: this.#o.apps.get(app.id) ?? started, tabId: tab.id };
  }

  /** Any other site, signed in on a page an agent asked the person to sign in on. */
  #record(tab: BrowserTab): ConnectedApp | null {
    if (!tab.profile.startsWith('agent:')) return null;
    const origin = webOrigin(tab.url);
    if (origin === null) return null;
    const agentId = tab.profile.slice(6);
    // A listed service's page (its sign-in page is one of its sites) is that service.
    const service = APP_CATALOG.find(
      (entry) =>
        entry.site !== undefined && this.#o.listed(entry.id)?.site.origins.includes(origin),
    );
    if (service !== undefined) {
      const listed = this.#o.listed(service.id);
      const existing = this.#o.apps.sitesOf(agentId, service.id)[0];
      // The person said they signed in: a listed service that names no signed-in address takes
      // their word, one that names it is decided by its page.
      const signed =
        listed !== null &&
        (listed.site.signedIn === null || signedInAt(listed.site.signedIn, tab.url));
      if (listed !== null && signed) {
        if (existing !== undefined) return this.#set(existing.id, 'connected', null);
        const app = this.#o.apps.addSite(
          listed.name,
          {
            kind: 'site',
            agentId,
            service: service.id,
            url: listed.url,
            signIn: listed.site.signIn,
            origins: [...listed.site.origins],
            domains: [...listed.site.domains],
          },
          this.#signIn('signingIn', null, null, hostsOf(listed.site.origins)),
          this.#o.now(),
        );
        return this.#set(app.id, 'connected', null);
      }
      return null;
    }
    const host = new URL(origin).hostname.toLowerCase();
    const existing = this.#o.apps
      .sitesOf(agentId, null)
      .find((app) => (app.transport as SiteTransport).origins.includes(origin));
    if (existing !== undefined) return this.#set(existing.id, 'connected', null);
    const app = this.#o.apps.addSite(
      siteName(host),
      {
        kind: 'site',
        agentId,
        service: null,
        url: tab.url,
        signIn: tab.url,
        origins: [origin],
        domains: [host],
      },
      this.#signIn('signingIn', null, null, [host]),
      this.#o.now(),
    );
    return this.#set(app.id, 'connected', null);
  }

  #onTab(event: BrowserTabEvent): void {
    if (!this.#pending.has(event.tabId)) this.#notice(event.tab);
    const appId = this.#pending.get(event.tabId) ?? this.#adopt(event.tab);
    if (appId === undefined) return;
    const app = this.#o.apps.get(appId);
    if (app === null) {
      this.#pending.delete(event.tabId);
      return;
    }
    if (event.tab === null) {
      // The page closed in the person's hands: not signed in, unless it already showed it.
      this.#pending.delete(event.tabId);
      if (app.signIn?.state === 'signingIn') this.#set(app.id, 'failed', 'cancelled');
      return;
    }
    this.#detect(event.tab);
    if (!event.tab.held && event.tab.signIn !== true) {
      // Handed back without saying: a listed service has decided already; anything else did not finish.
      this.#pending.delete(event.tabId);
      const now = this.#o.apps.get(appId);
      if (now?.signIn?.state === 'signingIn') this.#set(appId, 'failed', 'cancelled');
    }
  }

  /**
   * An agent asked the person to sign in, and the page in their hands is a listed service's:
   * that sign-in is followed as one started from Settings is (the same pill, decided by the
   * page). The app is that agent's for that service, made when it has none.
   */
  #adopt(tab: BrowserTab | null): string | undefined {
    if (!tab?.held || tab.signIn !== true || !tab.profile.startsWith('agent:')) {
      return undefined;
    }
    const agentId = tab.profile.slice(6);
    for (const entry of APP_CATALOG) {
      if (entry.site === undefined) continue;
      const listed = this.#o.listed(entry.id);
      if (listed === null || !onSite(listed.site, tab.url)) continue;
      const app =
        this.#o.apps.sitesOf(agentId, entry.id)[0] ??
        this.#o.apps.addSite(
          listed.name,
          {
            kind: 'site',
            agentId,
            service: entry.id,
            url: listed.url,
            signIn: listed.site.signIn,
            origins: [...listed.site.origins],
            domains: [...listed.site.domains],
          },
          this.#signIn('signingIn', null, null, hostsOf(listed.site.origins)),
          this.#o.now(),
        );
      this.#pending.set(tab.id, app.id);
      this.#set(app.id, 'signingIn', null, tab.id);
      return app.id;
    }
    return undefined;
  }

  /**
   * Any page of an agent's browser that shows a listed service signed in (its own signed-in
   * address, as a sign-in is decided): that agent has the site, with nothing pressed, whoever
   * signed in and however the page got there. Only the address is read.
   */
  #notice(tab: BrowserTab | null | undefined): void {
    // Not every tab event carries the tab (a closed one does not).
    if (tab === null || tab === undefined || tab.loading || !tab.profile.startsWith('agent:'))
      return;
    const agentId = tab.profile.slice(6);
    for (const entry of APP_CATALOG) {
      const listed = entry.site === undefined ? null : this.#o.listed(entry.id);
      if (listed === null || !signedInAt(listed.site.signedIn, tab.url)) continue;
      if (this.#o.apps.sitesOf(agentId, entry.id)[0]?.signIn?.state === 'connected') return;
      this.#record(tab);
      return;
    }
  }

  /** A listed service's page shows it is signed in: connected, as soon as it shows. */
  #detect(tab: BrowserTab): void {
    const appId = this.#pending.get(tab.id);
    const app = appId === undefined ? null : this.#o.apps.get(appId);
    if (app === null || app.transport.kind !== 'site' || app.transport.service === null) return;
    const listed = this.#o.listed(app.transport.service);
    if (listed === null || app.signIn?.state === 'connected') return;
    if (signedInAt(listed.site.signedIn, tab.url)) this.#set(app.id, 'connected', null, tab.id);
  }

  #lapse(appId: string): void {
    const app = this.#o.apps.get(appId);
    if (app === null || app.signIn?.state === 'lapsed') return;
    this.#set(appId, 'lapsed', 'expired');
  }

  async #clear(app: ConnectedApp): Promise<void> {
    const transport = app.transport as SiteTransport;
    const browser = this.#o.browser();
    if (browser === null) return;
    const profile = agentProfile(transport.agentId);
    // Its pages close first: a page still open would keep showing the signed-in site.
    for (const tab of browser.tabs(profile)) {
      if (onSite(transport, tab.url)) await browser.close(tab.id);
    }
    await browser.clearSite(profile, transport.origins, transport.domains);
  }

  #site(appId: string): ConnectedApp {
    const app = this.#o.apps.get(appId);
    if (app === null || app.transport.kind !== 'site') throw new AppError(`No site ${appId}`);
    return app;
  }

  #signIn(
    state: AppSignState,
    reason: AppSignReason | null,
    tabId: string | null,
    hosts: readonly string[],
  ): AppSignIn {
    return { state, reason, detail: null, at: this.#o.now(), hosts, tabId };
  }

  #set(
    appId: string,
    state: AppSignState,
    reason: AppSignReason | null,
    tabId: string | null = null,
  ): ConnectedApp {
    const before = this.#o.apps.get(appId);
    const hosts = before?.signIn?.hosts ?? [];
    const app = this.#o.apps.setSignIn(
      appId,
      this.#signIn(
        state,
        reason,
        state === 'signingIn' || state === 'connected' ? tabId : null,
        hosts,
      ),
      this.#o.now(),
    );
    this.#o.changed(app, before?.signIn?.state ?? null);
    return app;
  }
}

// ------------------------------------------------------------------- feed

/** One unread message as a feed lists it, and what the agent is told of it. */
export interface FeedEntry {
  readonly id: string;
  readonly shown: {
    readonly from: string;
    readonly subject: string;
    readonly summary: string;
    readonly received: string;
  };
}

const FEED_ENTRIES = 50;
const FIELD_LIMIT = 300;

/** The entities of a feed's text, after its markup went: what is left is text, never markup. */
function decode(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeChar(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeChar(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function safeChar(code: number): string {
  return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
}

function field(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  if (match === null) return '';
  const raw = match[1] ?? '';
  // Markup in a section of plain text (CDATA) goes too; an encoded "<" stays a "<".
  const text = raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) => inner.replace(/<[^>]*>/g, ' '))
    .replace(/<[^>]*>/g, ' ');
  return decode(text).replace(/\s+/g, ' ').trim().slice(0, FIELD_LIMIT);
}

/**
 * The entries of an Atom feed (the unread mail it lists), or `null` when the
 * text is not a feed (a sign-in page came back instead).
 */
export function parseFeed(xml: string): FeedEntry[] | null {
  if (!/<feed[\s>]/i.test(xml)) return null;
  const entries: FeedEntry[] = [];
  for (const match of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) {
    if (entries.length >= FEED_ENTRIES) break;
    const body = match[1] ?? '';
    const id = field(body, 'id');
    if (id === '') continue;
    const author = /<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/i.exec(body)?.[1] ?? '';
    const name = field(author, 'name');
    const email = field(author, 'email');
    entries.push({
      id,
      shown: {
        from: name !== '' && email !== '' ? `${name} <${email}>` : name || email,
        subject: field(body, 'title'),
        summary: field(body, 'summary'),
        received: field(body, 'issued') || field(body, 'modified') || field(body, 'updated'),
      },
    });
  }
  return entries;
}

// ---------------------------------------------------------------- helpers

function hostsOf(origins: readonly string[]): string[] {
  return origins.flatMap((origin) => {
    try {
      return [new URL(origin).host];
    } catch {
      return [];
    }
  });
}

function sameHost(a: string, b: string): boolean {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

/** A site's name as the app writes it: its host, without `www.`, in the characters a name may hold. */
function siteName(host: string): string {
  const name = host
    .replace(/^www\./, '')
    .replace(/[^A-Za-z0-9 ._-]/g, '-')
    .slice(0, 64);
  return /^[A-Za-z0-9]/.test(name) ? name : `site ${name}`.slice(0, 64);
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('Cancelled'));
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
