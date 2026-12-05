import { existsSync, mkdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { app, type Session, session, type WebContents } from 'electron';
import type { Logger } from '../../node/log';
import {
  addressKind,
  type DownloadEvent,
  type ProfileId,
  partitionOf,
  webOrigin,
} from '../../shared/browser';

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
    const name = profile === 'person' ? 'person' : `agent-${profile.slice(6)}`;
    return join(this.#o.dataDir, 'browser', 'downloads', name);
  }

  #harden(profile: ProfileId, ses: Session): void {
    const log = this.#o.log;
    ses.setUserAgent(this.#userAgent);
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
    ses.on('will-download', (_event, item, contents) => {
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
    const agent = profile !== 'person' || (tabId !== null && this.#o.agentDriven(tabId));
    if (!agent) return null;
    const host = new URL(url).hostname;
    const kind = addressKind(host);
    if (kind === 'loopback' || kind === 'public') return null;
    if (kind === 'private') return 'private network addresses are not opened by agents';
    try {
      const resolved = await ses.resolveHost(host);
      const addresses = resolved.endpoints.map((endpoint) => endpoint.address);
      if (addresses.every((address) => addressKind(address) === 'loopback')) return null;
      if (addresses.some((address) => addressKind(address) !== 'public')) {
        return 'this name points to a private network';
      }
    } catch {
      // Unresolvable: the load fails on its own with a clear error.
    }
    return null;
  }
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
