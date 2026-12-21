/**
 * An agent's browser kept across a quit, like its conversation: each tab's address and title,
 * its back and forward, its place among the others and which one is in front. Written as it
 * changes (a navigation, a tab opened or closed, the agent moving to another page), shortly
 * after, so a crash or a forced close loses nothing that matters; read once when the browser
 * starts, to bring the tabs back asleep.
 *
 * What is never kept: a page's own state (what was typed in it), and an address that carries a
 * one-time secret (a sign-in's code or token, a signed link, a payment step): such a page comes
 * back at its site's plain address. A page the person blocked, or a private network address an
 * agent may not open, does not come back at all.
 */
import type { Logger } from '../../node/log';
import {
  addressKind,
  type BrowserTab,
  type KeptEntry,
  type KeptTab,
  type ProfileId,
  parseProfile,
  webOrigin,
} from '../../shared/browser';
import { type Database, transaction } from '../kernel/database';

/** How long after a change it is written: a burst of changes (a page loading) is one write. */
export const KEEP_DELAY_MS = 1000;
/** The most pages of one tab's history kept, around the page shown. */
const MOST_ENTRIES = 50;
/** How long quitting waits for the last change to be written. */
const LAST_WRITE_MS = 1500;

/**
 * Names in an address's query or fragment that carry a one-time secret: a sign-in's code or
 * token, a password, a signed link's signature, a session.
 */
const SECRET_NAMES = new Set([
  'code',
  'token',
  'access_token',
  'id_token',
  'refresh_token',
  'auth_token',
  'authtoken',
  'oauth_token',
  'oauth_verifier',
  'ticket',
  'otp',
  'password',
  'passwd',
  'pwd',
  'secret',
  'client_secret',
  'signature',
  'sig',
  'samlresponse',
  'samlrequest',
  'assertion',
  'session',
  'sessionid',
  'session_id',
  'sid',
  'jwt',
  'key',
  'apikey',
  'api_key',
  'magic',
  'nonce',
  'auth',
  'authorization',
  'credential',
]);
/** A name that ends so carries one too: `reset_token`, `X-Amz-Signature`, `login_code`. */
const SECRET_ENDING =
  /(?:^|[_.-])(?:token|secret|password|passwd|signature|verifier|otp|credential)$|(?:^|[_.-])(?:auth|verification|verify|access|login|otp|security|reset|confirmation|one[_-]?time|sms|email)[_-]?code$/i;
/** A signed token (a JWT) is a secret whatever its name. */
const SIGNED_TOKEN = /^eyJ[\w-]{6,}\.[\w-]{6,}\./;
/** A step of a sign-in handing its result back, or of a payment: never loaded twice. */
const ONE_TIME_PATH =
  /\/(?:oauth2?|openid|saml2?|sso|callback|authorize|authorise|signin-oidc|checkout|pay|payment|3ds|threeds)(?:[/._-]|$)/i;

/**
 * The address was a one-time step: it carries a secret (in its query, its fragment or its
 * credentials) or it is the step of a sign-in or a payment that only works once.
 */
export function oneTimeStep(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.username !== '' || parsed.password !== '') return true;
  if (ONE_TIME_PATH.test(parsed.pathname)) return true;
  const fragment = parsed.hash.slice(1);
  const lists = [parsed.searchParams];
  if (fragment.includes('=')) {
    lists.push(new URLSearchParams(fragment));
    const query = fragment.indexOf('?');
    if (query >= 0) lists.push(new URLSearchParams(fragment.slice(query + 1)));
  }
  for (const list of lists) {
    for (const [name, value] of list) {
      const lower = name.toLowerCase();
      if (SECRET_NAMES.has(lower) || SECRET_ENDING.test(lower) || SIGNED_TOKEN.test(value)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The address a page is kept at: its own; its site's plain address after a one-time step;
 * `null` when it is not a web page.
 */
export function keptAddress(url: string): string | null {
  const origin = webOrigin(url);
  if (origin === null) return null;
  return oneTimeStep(url) ? `${origin}/` : url;
}

/**
 * A tab's history as it may be kept: one-time steps behind or ahead of the page shown left out,
 * the page shown at its site's plain address if it was one, refused pages left out; `null` when
 * the page shown cannot come back.
 */
export function keptHistory(
  entries: readonly KeptEntry[],
  index: number,
  refused: (url: string) => boolean,
): { entries: KeptEntry[]; index: number } | null {
  const out: KeptEntry[] = [];
  let at = -1;
  entries.forEach((entry, position) => {
    const shown = position === index;
    const url = typeof entry?.url === 'string' ? keptAddress(entry.url) : null;
    if (url === null || refused(url)) return;
    const cut = url !== entry.url;
    if (cut && !shown) return;
    // The page that was there is not: its title is the site's to say again.
    const page = { url, title: cut ? '' : String(entry.title ?? '').slice(0, 500) };
    if (out.at(-1)?.url === page.url) out[out.length - 1] = page;
    else out.push(page);
    if (shown) at = out.length - 1;
  });
  if (at < 0) return null;
  const from = Math.max(0, Math.min(at - (MOST_ENTRIES - 10), out.length - MOST_ENTRIES));
  return { entries: out.slice(from, from + MOST_ENTRIES), index: at - from };
}

export interface KeptTabsOptions {
  readonly db: Database;
  readonly log: Logger;
  /** What the engine keeps of these tabs now (`engine.kept`). */
  readonly read: (tabIds: readonly string[]) => Promise<readonly KeptTab[]>;
  /** The page in front of a profile now. */
  readonly front: (profile: ProfileId) => string | null;
  /** The tab is still open. */
  readonly open: (tabId: string) => boolean;
  /** The person blocked this site in this profile. */
  readonly blocked: (profile: ProfileId, origin: string) => boolean;
  /** The person allowed this site in this profile (a private network address may then open). */
  readonly allowed: (profile: ProfileId, origin: string) => boolean;
  readonly delayMs?: number;
}

interface Row {
  readonly tab_id: string;
  readonly profile: string;
  readonly opened_by: string;
  readonly opener_id: string | null;
  readonly created_at: number;
  readonly title: string;
  readonly favicon: string | null;
  readonly entries: string;
  readonly entry_index: number;
  readonly front: number;
}

export class KeptTabs {
  readonly #o: KeptTabsOptions;
  /** What was last heard of each agent's tab: a change is what differs from it. */
  readonly #heard = new Map<string, string>();
  readonly #dirty = new Set<string>();
  /** Removed agents: a write already on its way does not bring their tabs back. */
  readonly #forgotten = new Set<ProfileId>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #writing: Promise<void> | null = null;
  /** The tabs from before are back: changes are written from now on. */
  #started = false;
  #stopped = false;

  constructor(options: KeptTabsOptions) {
    this.#o = options;
  }

  /**
   * The tabs to bring back, oldest first, except those open already. A kept tab that can no
   * longer come back (a site blocked since) is forgotten.
   */
  toRestore(open: ReadonlySet<string>): KeptTab[] {
    const rows = this.#o.db
      .prepare('SELECT * FROM browser_kept_tabs ORDER BY created_at, tab_id')
      .all() as unknown as Row[];
    const tabs: KeptTab[] = [];
    const gone: string[] = [];
    for (const row of rows) {
      if (open.has(row.tab_id)) continue;
      const tab = this.#fromRow(row);
      if (tab === null) gone.push(row.tab_id);
      else tabs.push(tab);
    }
    if (gone.length > 0) this.#delete(gone);
    return tabs;
  }

  /** The tabs from before are back (or there were none): changes are written from now on. */
  start(): void {
    this.#started = true;
    if (this.#dirty.size > 0) this.#schedule();
  }

  /** A tab changed (`tab`) or closed (`null`), as the interface hears it. */
  observe(tabId: string, profile: ProfileId, tab: BrowserTab | null): void {
    if (this.#stopped || !profile.startsWith('agent:') || this.#forgotten.has(profile)) return;
    if (tab === null) {
      this.#heard.delete(tabId);
      this.#dirty.delete(tabId);
      this.#delete([tabId]);
      return;
    }
    if (tab.openedBy === 'watch') return;
    const heard = signature(tab);
    if (this.#heard.get(tabId) === heard) return;
    this.#heard.set(tabId, heard);
    // Before the tabs from before are back, what is heard is them coming back.
    if (!this.#started) return;
    this.#dirty.add(tabId);
    this.#schedule();
  }

  /** A removed agent's tabs go with it. */
  forget(profile: ProfileId): void {
    this.#forgotten.add(profile);
    for (const id of this.#ids(profile)) {
      this.#heard.delete(id);
      this.#dirty.delete(id);
    }
    this.#o.db.prepare('DELETE FROM browser_kept_tabs WHERE profile = ?').run(profile);
  }

  /** What changed last is written now (the app is quitting), bounded; then nothing more. */
  async stop(): Promise<void> {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#started && !this.#stopped) {
      const last = this.#write();
      await Promise.race([last, new Promise((resolve) => setTimeout(resolve, LAST_WRITE_MS))]);
    }
    this.#stopped = true;
  }

  // ------------------------------------------------------------ internals

  #schedule(): void {
    if (this.#timer !== null || this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#write();
    }, this.#o.delayMs ?? KEEP_DELAY_MS);
  }

  #write(): Promise<void> {
    // One write at a time; what changes meanwhile is written after it.
    const previous = this.#writing ?? Promise.resolve();
    const next = previous.then(() => this.#writeNow());
    this.#writing = next;
    void next.finally(() => {
      if (this.#writing === next) this.#writing = null;
    });
    return next;
  }

  async #writeNow(): Promise<void> {
    const ids = [...this.#dirty];
    this.#dirty.clear();
    if (ids.length === 0 || this.#stopped) return;
    let read: readonly KeptTab[];
    try {
      read = await this.#o.read(ids);
    } catch (error) {
      // Written with the next change instead.
      for (const id of ids) this.#dirty.add(id);
      this.#o.log.warn('browser tabs not kept', { error });
      return;
    }
    if (this.#stopped) return;
    const byId = new Map(read.map((tab) => [tab.id, tab]));
    const insert = this.#o.db.prepare(
      `INSERT INTO browser_kept_tabs
         (tab_id, profile, opened_by, opener_id, created_at, title, favicon, entries, entry_index, front, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tab_id) DO UPDATE SET
         profile = excluded.profile, opened_by = excluded.opened_by, opener_id = excluded.opener_id,
         created_at = excluded.created_at, title = excluded.title, favicon = excluded.favicon,
         entries = excluded.entries, entry_index = excluded.entry_index, front = excluded.front,
         updated_at = excluded.updated_at`,
    );
    const remove = this.#o.db.prepare('DELETE FROM browser_kept_tabs WHERE tab_id = ?');
    const fronts = new Set<string>();
    transaction(this.#o.db, () => {
      for (const id of ids) {
        const tab = byId.get(id);
        // Closed meanwhile, its agent removed, or no web page in it now: nothing of it is kept.
        const clean =
          tab === undefined || !this.#o.open(id) || this.#forgotten.has(tab.profile)
            ? null
            : this.#clean(tab);
        if (clean === null) {
          remove.run(id);
          continue;
        }
        const front = this.#o.front(clean.profile) === clean.id;
        if (front) fronts.add(clean.profile);
        insert.run(
          clean.id,
          clean.profile,
          clean.openedBy,
          clean.openerId,
          clean.createdAt,
          clean.title,
          clean.favicon,
          JSON.stringify(clean.entries),
          clean.index,
          front ? 1 : 0,
          Date.now(),
        );
      }
      // One page in front per browser.
      const others = this.#o.db.prepare(
        'UPDATE browser_kept_tabs SET front = 0 WHERE profile = ? AND tab_id <> ?',
      );
      for (const profile of fronts) others.run(profile, this.#o.front(profile as ProfileId) ?? '');
    });
  }

  /** A tab as it may be kept, or `null` when it may not. */
  #clean(tab: KeptTab): KeptTab | null {
    const profile = parseProfile(tab.profile);
    if (profile === null || !profile.startsWith('agent:')) return null;
    const history = keptHistory(tab.entries, tab.index, (url) => this.#refused(profile, url));
    if (history === null) return null;
    const shown = history.entries[history.index];
    const original = tab.entries[tab.index];
    // A page cut to its site's address keeps no title of the page that was there.
    const cut = shown?.url !== original?.url;
    return {
      id: tab.id,
      profile,
      openedBy: tab.openedBy === 'agent' || tab.openedBy === 'page' ? tab.openedBy : 'person',
      openerId: typeof tab.openerId === 'string' ? tab.openerId : null,
      createdAt: Number.isFinite(tab.createdAt) ? tab.createdAt : Date.now(),
      title: cut ? '' : String(tab.title ?? '').slice(0, 500),
      favicon:
        typeof tab.favicon === 'string' && tab.favicon.startsWith('data:image/')
          ? tab.favicon
          : null,
      entries: history.entries,
      index: history.index,
      front: tab.front === true,
    };
  }

  /** A page that may not come back in this profile: a site the person blocked, a private network. */
  #refused(profile: ProfileId, url: string): boolean {
    const origin = webOrigin(url);
    if (origin === null) return true;
    if (this.#o.blocked(profile, origin)) return true;
    const kind = addressKind(new URL(url).hostname);
    return kind === 'private' && !this.#o.allowed(profile, origin);
  }

  #fromRow(row: Row): KeptTab | null {
    let entries: unknown;
    try {
      entries = JSON.parse(row.entries);
    } catch {
      return null;
    }
    if (!Array.isArray(entries)) return null;
    return this.#clean({
      id: row.tab_id,
      profile: row.profile as ProfileId,
      openedBy: row.opened_by as KeptTab['openedBy'],
      openerId: row.opener_id,
      createdAt: row.created_at,
      title: row.title,
      favicon: row.favicon,
      entries: entries as KeptEntry[],
      index: row.entry_index,
      front: row.front === 1,
    });
  }

  #ids(profile: ProfileId): string[] {
    return (
      this.#o.db
        .prepare('SELECT tab_id FROM browser_kept_tabs WHERE profile = ?')
        .all(profile) as unknown as { tab_id: string }[]
    ).map((row) => row.tab_id);
  }

  #delete(ids: readonly string[]): void {
    const remove = this.#o.db.prepare('DELETE FROM browser_kept_tabs WHERE tab_id = ?');
    for (const id of ids) remove.run(id);
  }
}

/** What of a tab, as the interface hears it, is kept: a change elsewhere is not written. */
function signature(tab: BrowserTab): string {
  return [
    tab.url,
    tab.title,
    tab.favicon?.length ?? 0,
    tab.canGoBack,
    tab.canGoForward,
    tab.front === true,
  ].join('\n');
}
