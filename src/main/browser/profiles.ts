import { existsSync, mkdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { app, net, type Session, session, type WebContents } from 'electron';
import type { Logger } from '../../node/log';
import {
  addressKind,
  type DownloadEvent,
  type ProfileId,
  partitionOf,
  SITE_BODY_LIMIT,
  type SiteResponse,
  webOrigin,
} from '../../shared/browser';

/** How long one look in a profile may take, and how many redirects it follows. */
/** Runs before every page of the browser's tabs (`src/preload/page.ts`). */
const PAGE_PRELOAD = join(import.meta.dirname, '../preload/page.cjs');
const FETCH_MS = 20_000;
const FETCH_REDIRECTS = 5;
/** The least time between two writes of one profile's storage to disk. */
const FLUSH_GAP_MS = 5000;
/** What a sign-in may have stored for a site, besides its cookies. */
const SITE_DATA = [
  'localStorage',
  'indexedDB',
  'serviceWorkers',
  'cache',
  'fileSystems',
  'webSQL',
] as const;

const OWN_COMPUTER = 'a phone does not open addresses of this computer';

/** Schemes a browser page may navigate to. Everything else is refused. */
const WEB_SCHEMES = new Set(['http:', 'https:']);
const FRAME_SCHEMES = new Set(['http:', 'https:', 'about:', 'data:', 'blob:']);

export interface ProfilesOptions {
  readonly dataDir: string;
  readonly log: Logger;
  /** The tab id of a page's web contents, if it is one of ours. */
  readonly tabOf: (contents: WebContents | null) => string | null;
  /** True while an agent drives the tab: private networks are then refused. */
  readonly agentDriven: (tabId: string) => boolean;
  /** Where a tab in a phone's hands is now; null for any other. */
  readonly remoteAt: (tabId: string) => string | null;
  readonly onDownload: (event: DownloadEvent) => void;
}

interface Rules {
  allow: Set<string>;
  deny: Set<string>;
}

/**
 * One storage partition per profile, each locked down the same way: every
 * permission refused, devices refused, downloads saved to the profile's own
 * folder and never opened, only web schemes reachable, and private networks
 * refused to agents unless the person allowed the site.
 */
export class Profiles {
  readonly #o: ProfilesOptions;
  readonly #sessions = new Map<ProfileId, Session>();
  readonly #rules = new Map<ProfileId, Rules>();
  readonly #flushes = new Map<
    ProfileId,
    { at: number; timer: ReturnType<typeof setTimeout> | null }
  >();
  readonly #userAgent: string;

  constructor(options: ProfilesOptions) {
    this.#o = options;
    // The default agent string names the app and its runtime; pages expect a plain browser's.
    const own = `${app.getName()}/`;
    this.#userAgent = session.defaultSession
      .getUserAgent()
      .split(' ')
      .filter((token) => !token.startsWith('Electron/') && !token.startsWith(own))
      .join(' ');
  }

  session(profile: ProfileId): Session {
    const existing = this.#sessions.get(profile);
    if (existing !== undefined) return existing;
    const ses = session.fromPartition(partitionOf(profile));
    this.#harden(profile, ses);
    this.#sessions.set(profile, ses);
    return ses;
  }

  /** The profile's storage was opened in this run. */
  isOpen(profile: ProfileId): boolean {
    return this.#sessions.has(profile);
  }

  /**
   * Clears what an open profile keeps only to be faster: the pages it downloaded and their
   * compiled code. Never its cookies nor what its sites stored (`clearCache` holds neither).
   */
  async clearCaches(profile: ProfileId): Promise<void> {
    const ses = this.#sessions.get(profile);
    if (ses === undefined) return;
    await ses.clearCache();
    await ses.clearCodeCaches({});
  }

  /**
   * Writes what a profile's pages stored (cookies, site storage) to disk now rather than when
   * the engine gets round to it, at most every few seconds: a sign-in made a moment ago is still
   * there after a crash or a forced close. A profile with no storage open has nothing to write.
   */
  flush(profile: ProfileId): void {
    const ses = this.#sessions.get(profile);
    if (ses === undefined) return;
    const state = this.#flushes.get(profile) ?? { at: 0, timer: null };
    this.#flushes.set(profile, state);
    if (state.timer !== null) return;
    const run = (): void => {
      state.timer = null;
      state.at = Date.now();
      writeOut(ses);
    };
    const wait = state.at + FLUSH_GAP_MS - Date.now();
    if (wait <= 0) run();
    else state.timer = setTimeout(run, wait);
  }

  /** Every open profile's storage to disk now: the app is quitting. */
  flushAll(): void {
    for (const state of this.#flushes.values()) {
      if (state.timer !== null) clearTimeout(state.timer);
      state.timer = null;
    }
    for (const ses of this.#sessions.values()) writeOut(ses);
  }

  setRules(profile: ProfileId, allow: readonly string[], deny: readonly string[]): void {
    this.#rules.set(profile, { allow: new Set(allow), deny: new Set(deny) });
  }

  /** Why a top-level or frame navigation is refused, or `null` when it may go. */
  refusal(url: string, isMainFrame: boolean): string | null {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return 'invalid address';
    }
    const allowed = isMainFrame ? WEB_SCHEMES : FRAME_SCHEMES;
    if (parsed.href === 'about:blank') return null;
    return allowed.has(parsed.protocol) ? null : `${parsed.protocol} addresses are not opened`;
  }

  downloadsDir(profile: ProfileId): string {
    const name = profile.startsWith('agent:') ? `agent-${profile.slice(6)}` : profile;
    return join(this.#o.dataDir, 'browser', 'downloads', name);
  }

  /**
   * Erases one site's sign-in from an agent's profile: the cookies of these
   * domains and their subdomains, and what these origins stored. Cookies are
   * matched by their domain and removed by name; their values are not read.
   * Returns how many cookies went.
   */
  async clearSite(
    profile: ProfileId,
    origins: readonly string[],
    domains: readonly string[],
  ): Promise<number> {
    if (!profile.startsWith('agent:')) throw new Error("Only an agent's browser is cleared here");
    const ses = this.session(profile);
    const wanted = domains.map((domain) => domain.toLowerCase().replace(/^\./, ''));
    let removed = 0;
    for (const cookie of await ses.cookies.get({})) {
      const domain = (cookie.domain ?? '').toLowerCase().replace(/^\./, '');
      if (!wanted.some((d) => domain === d || domain.endsWith(`.${d}`))) continue;
      const scheme = cookie.secure === true ? 'https' : 'http';
      await ses.cookies.remove(`${scheme}://${domain}${cookie.path ?? '/'}`, cookie.name);
      removed++;
    }
    await ses.cookies.flushStore();
    const sites = origins.filter((origin) => webOrigin(origin) === origin);
    if (sites.length > 0) await ses.clearData({ origins: sites, dataTypes: [...SITE_DATA] });
    return removed;
  }

  /**
   * One GET in an agent's profile, with its own sign-ins and through its own
   * network stack; nothing is drawn. Only an https address, or this
   * computer's own; every hop passes the profile's navigation rules (a site
   * the person blocked, a private network); the body is bounded.
   */
  async fetchIn(profile: ProfileId, url: string): Promise<SiteResponse> {
    if (!profile.startsWith('agent:')) throw new Error("Only an agent's browser is read here");
    const ses = this.session(profile);
    const allowed = async (address: string): Promise<void> => {
      const parsed = new URL(address);
      const local = addressKind(parsed.hostname) === 'loopback';
      if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
        throw new Error('Only https addresses are read');
      }
      const refused = await this.#check(profile, ses, address, null);
      if (refused !== null) throw new Error(refused);
    };
    await allowed(url);
    return new Promise<SiteResponse>((resolve, reject) => {
      let current = url;
      let hops = 0;
      let settled = false;
      const done = (error: Error | null, value?: SiteResponse): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error !== null) {
          request.abort();
          reject(error);
        } else resolve(value as SiteResponse);
      };
      const request = net.request({
        method: 'GET',
        url,
        session: ses,
        useSessionCookies: true,
        redirect: 'manual',
        cache: 'no-store',
      });
      const timer = setTimeout(() => done(new Error('The site did not answer in time')), FETCH_MS);
      request.on('redirect', (_status, _method, next) => {
        hops++;
        if (hops > FETCH_REDIRECTS) {
          done(new Error('The site redirected too many times'));
          return;
        }
        allowed(next).then(
          () => {
            current = next;
            if (!settled) request.followRedirect();
          },
          (error: unknown) => done(error instanceof Error ? error : new Error(String(error))),
        );
      });
      request.on('response', (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          if (size >= SITE_BODY_LIMIT * 4) return;
          size += chunk.length;
          chunks.push(chunk);
        });
        response.on('end', () => {
          const type = response.headers['content-type'];
          done(null, {
            status: response.statusCode,
            url: current,
            contentType: (Array.isArray(type) ? type[0] : type) ?? null,
            body: Buffer.concat(chunks).toString('utf8').slice(0, SITE_BODY_LIMIT),
          });
        });
        response.on('error', () => done(new Error('The answer was cut short')));
      });
      request.on('error', (error) => done(error));
      request.end();
    });
  }

  #harden(profile: ProfileId, ses: Session): void {
    const log = this.#o.log;
    ses.setUserAgent(this.#userAgent);
    // Before every page: a quiet passkey request no longer brings up the system's dialog.
    ses.registerPreloadScript({ type: 'frame', id: 'complot-page', filePath: PAGE_PRELOAD });
    ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
      log.info('permission refused', {
        profile,
        permission,
        origin: webOrigin(details.requestingUrl),
      });
      callback(false);
    });
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
    ses.on('select-hid-device', (event, _details, callback) => {
      event.preventDefault();
      callback('');
    });
    ses.on('select-serial-port', (event, _ports, _contents, callback) => {
      event.preventDefault();
      callback('');
    });
    ses.on('select-usb-device', (event, _details, callback) => {
      event.preventDefault();
      callback('');
    });
    ses.on('will-download', (event, item, contents) => {
      const from = this.#o.tabOf(contents ?? null);
      if (from !== null && this.#o.remoteAt(from) !== null) {
        event.preventDefault();
        log.info('download refused', { tab: from });
        return;
      }
      const dir = this.downloadsDir(profile);
      mkdirSync(dir, { recursive: true });
      const file = uniquePath(dir, item.getFilename());
      item.setSavePath(file);
      const tabId = this.#o.tabOf(contents ?? null);
      const report = (state: DownloadEvent['state']) =>
        this.#o.onDownload({
          profile,
          tabId,
          file: basename(file),
          state,
          bytes: item.getReceivedBytes(),
        });
      report('started');
      item.once('done', (_e, state) => report(state === 'completed' ? 'completed' : state));
    });

    ses.webRequest.onBeforeRequest(
      { urls: ['<all_urls>'], types: ['mainFrame', 'subFrame'] },
      (details, callback) => {
        void this.#check(profile, ses, details.url, details.webContents ?? null).then(
          (refused) => {
            if (refused !== null) {
              log.info('navigation refused', { profile, origin: webOrigin(details.url), refused });
            }
            callback({ cancel: refused !== null });
          },
          () => callback({ cancel: true }),
        );
      },
    );
  }

  async #check(
    profile: ProfileId,
    ses: Session,
    url: string,
    contents: WebContents | null,
  ): Promise<string | null> {
    const origin = webOrigin(url);
    if (origin === null) return null;
    const rules = this.#rules.get(profile);
    if (rules?.deny.has(origin)) return 'the person blocked this site';
    if (rules?.allow.has(origin)) return null;
    const tabId = this.#o.tabOf(contents);
    const remoteAt = tabId === null ? null : this.#o.remoteAt(tabId);
    // From a phone, an address of this computer is reached only on the site it is on already.
    const away = remoteAt !== null && webOrigin(remoteAt) !== origin;
    const agent = profile.startsWith('agent:') || (tabId !== null && this.#o.agentDriven(tabId));
    if (!agent) return null;
    const host = new URL(url).hostname;
    const kind = addressKind(host);
    if (kind === 'loopback') return away ? OWN_COMPUTER : null;
    if (kind === 'public') return null;
    if (kind === 'private') return 'private network addresses are not opened by agents';
    try {
      const resolved = await ses.resolveHost(host);
      const addresses = resolved.endpoints.map((endpoint) => endpoint.address);
      if (addresses.every((address) => addressKind(address) === 'loopback')) {
        return away ? OWN_COMPUTER : null;
      }
      if (addresses.some((address) => addressKind(address) !== 'public')) {
        return 'this name points to a private network';
      }
    } catch {
      // Unresolvable: the load fails on its own with a clear error.
    }
    return null;
  }
}

/** A profile's cookies and site storage, written to its folder on disk. */
function writeOut(ses: Session): void {
  void ses.cookies.flushStore().catch(() => undefined);
  ses.flushStorageData();
}

function uniquePath(dir: string, name: string): string {
  const safe =
    basename(name)
      .replace(/[<>:"/\\|?*]/g, '_')
      .slice(0, 180) || 'download';
  const ext = extname(safe);
  const stem = safe.slice(0, safe.length - ext.length);
  let candidate = join(dir, safe);
  for (let n = 1; existsSync(candidate); n++) candidate = join(dir, `${stem} (${n})${ext}`);
  return candidate;
}
