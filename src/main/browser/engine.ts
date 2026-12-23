import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app, type BrowserWindow, type WebContents } from 'electron';
import type { Logger } from '../../node/log';
import {
  type BrowserEngineContract,
  type DownloadEvent,
  type EngineTab,
  type HistoryAction,
  type KeptEntry,
  type KeptTab,
  type PreviewAction,
  type ProfileId,
  parseProfile,
  type TabMemory,
} from '../../shared/browser';
import { trimCaches } from './cache-trim';
import { Profiles } from './profiles';
import { clampZoom, Tab } from './tab';

type Events = BrowserEngineContract['engine']['events'];

export interface EngineOptions {
  readonly dataDir: string;
  readonly log: Logger;
  /** The window views are placed on. */
  readonly window: () => BrowserWindow | undefined;
  /** Minutes an unseen tab stays loaded; 0 keeps it. Read on every check. */
  readonly sleepAfterMinutes: () => number;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
}

/** How often unseen tabs are checked for sleep. */
const SLEEP_CHECK_MS = 60_000;
/** The agents' caches are first measured this long after the start, then this often. */
const TRIM_FIRST_MS = 12 * 60_000;
const TRIM_EVERY_MS = 6 * 60 * 60_000;
/** A tab id as the engine makes them, and as a kept one must be. */
const TAB_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The largest kept icon (a `data:` image) brought back with its tab. */
const FAVICON_KEPT_CHARS = 96 * 1024;
/** Protocol events kept in main (the preview) rather than sent to the host. */
const LOCAL_EVENTS = new Set(['Page.screencastFrame', 'Page.screencastVisibilityChanged']);

/**
 * The browser's tabs, in main: views, their profiles and their debuggers. The
 * host drives it (see the engine contract); the renderer places views on
 * screen through the views port. No business logic: what an agent may do is
 * decided in the host.
 */
export class BrowserEngine {
  readonly #o: EngineOptions;
  readonly profiles: Profiles;
  readonly #tabs = new Map<string, Tab>();
  readonly #byContents = new Map<number, Tab>();
  /** The tab each profile's agent drove last: what its preview shows. */
  readonly #current = new Map<ProfileId, string>();
  readonly #listeners = new Set<(event: EngineLocalEvent) => void>();
  readonly #pending = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #sleepTimer: ReturnType<typeof setInterval>;
  #trimTimer: ReturnType<typeof setTimeout> | undefined;
  /** The app is quitting: its pages close without anyone closing them. */
  #stopping = false;

  constructor(options: EngineOptions) {
    this.#o = options;
    this.profiles = new Profiles({
      dataDir: options.dataDir,
      log: options.log.child('profiles'),
      tabOf: (contents) => this.#tabOfContents(contents)?.id ?? null,
      agentDriven: (tabId) => this.#tabs.get(tabId)?.driven ?? false,
      remoteAt: (tabId) => {
        const tab = this.#tabs.get(tabId);
        return tab?.remote === true ? tab.landed : null;
      },
      onDownload: (event: DownloadEvent) => options.emit('download', event),
    });
    this.#sleepTimer = setInterval(() => this.#sleepUnused(), SLEEP_CHECK_MS);
    this.#sleepTimer.unref();
    this.#trimLater(TRIM_FIRST_MS);
  }

  /**
   * The agents' browser caches are held to their ceiling (`cache-trim.ts`): well after the
   * start, then a few times a day.
   */
  #trimLater(ms: number): void {
    this.#trimTimer = setTimeout(() => {
      void trimCaches({
        root: join(app.getPath('sessionData'), 'Partitions'),
        log: this.#o.log.child('caches'),
        use: (partition) => {
          const profile = parseProfile(`agent:${partition.slice('agent-'.length)}`);
          if (profile === null || this.#stopping) return 'busy';
          for (const tab of this.#tabs.values()) {
            if (tab.profile === profile && !tab.asleep) return 'busy';
          }
          return this.profiles.isOpen(profile) ? 'resting' : 'closed';
        },
        clear: async (partition) => {
          const profile = parseProfile(`agent:${partition.slice('agent-'.length)}`);
          if (profile !== null) await this.profiles.clearCaches(profile);
        },
      }).finally(() => {
        if (!this.#stopping) this.#trimLater(TRIM_EVERY_MS);
      });
    }, ms);
    this.#trimTimer.unref?.();
  }

  /** Local listeners (the previews): tab changes, screencast frames. */
  listen(listener: (event: EngineLocalEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  tab(tabId: string): Tab {
    const tab = this.#tabs.get(tabId);
    if (tab === undefined) throw new Error(`No tab ${tabId}`);
    return tab;
  }

  find(tabId: string): Tab | undefined {
    return this.#tabs.get(tabId);
  }

  tabs(): EngineTab[] {
    return [...this.#tabs.values()].map((tab) => tab.snapshot());
  }

  open(
    profile: ProfileId,
    url: string | null,
    openedBy: EngineTab['openedBy'],
    openerId: string | null,
  ): EngineTab {
    const id = randomUUID().slice(0, 8);
    const tab = this.#make(id, profile, openedBy, openerId);
    this.#tabs.set(id, tab);
    const opener = openerId === null ? undefined : this.#tabs.get(openerId);
    if (opener?.remote === true) tab.setRemoteFrom(opener);
    tab.wake();
    // An agent's tab, or a page an agent's tab opened, follows the agent's
    // navigation rules from its first load; the host lets go after a while.
    const byAgent =
      openedBy === 'agent' || (openerId !== null && this.#tabs.get(openerId)?.driven === true);
    if (byAgent) tab.setDriven(true);
    // A watch's page is looked at on its own clock: it never sleeps and is never slowed.
    if (openedBy === 'watch') tab.watch(1);
    if (url !== null && url !== 'about:blank') {
      const refused = this.profiles.refusal(url, true);
      if (refused !== null) throw new Error(refused);
      tab.load(url);
    }
    this.#o.log.info('tab opened', { tab: id, profile, openedBy });
    const snapshot = tab.snapshot();
    this.#o.emit('tab', snapshot);
    // The agent's previews follow it to the page it just opened.
    if (byAgent) {
      this.#current.set(profile, id);
      this.#local({ type: 'current', profile, tabId: id });
    }
    return snapshot;
  }

  close(tabId: string): void {
    const tab = this.#tabs.get(tabId);
    if (tab === undefined) return;
    this.#tabs.delete(tabId);
    for (const [id, owner] of this.#byContents) if (owner === tab) this.#byContents.delete(id);
    if (this.#current.get(tab.profile) === tabId) this.#current.delete(tab.profile);
    tab.destroy();
    this.#local({ type: 'closed', tabId, profile: tab.profile });
    // The app quitting closes every page, and none of them was closed by anyone: the host,
    // which keeps an agent's tabs across a quit, never hears of these.
    if (!this.#stopping) this.#o.emit('closed', { tabId, profile: tab.profile });
  }

  /**
   * What is kept of these tabs across a quit: an agent's own, with a web address. Asked shortly
   * after they change, so their profiles' sign-ins are written to disk then too.
   */
  kept(tabIds: readonly string[]): KeptTab[] {
    const kept: KeptTab[] = [];
    const profiles = new Set<ProfileId>();
    for (const id of tabIds) {
      const tab = this.#tabs.get(id);
      if (tab === undefined || !tab.profile.startsWith('agent:') || tab.openedBy === 'watch') {
        continue;
      }
      const history = webHistory(tab.history());
      if (history === null) continue;
      const snapshot = tab.snapshot();
      profiles.add(tab.profile);
      kept.push({
        id,
        profile: tab.profile,
        openedBy: tab.openedBy,
        openerId: tab.openerId,
        createdAt: tab.createdAt,
        title: snapshot.title,
        favicon: snapshot.favicon,
        entries: history.entries,
        index: history.index,
        front: false,
      });
    }
    for (const profile of profiles) this.profiles.flush(profile);
    return kept;
  }

  /**
   * The agents' tabs kept from before a quit, back in their order and asleep: no page loads and
   * no profile's storage opens until a tab is shown or used. A tab already open, of no agent, or
   * on an address the engine refuses is left out.
   */
  restore(kept: readonly KeptTab[]): EngineTab[] {
    const restored: EngineTab[] = [];
    const at = (item: KeptTab): number =>
      Number.isFinite(item.createdAt) ? item.createdAt : Date.now();
    for (const item of [...kept].sort((a, b) => at(a) - at(b))) {
      if (typeof item.id !== 'string' || !TAB_ID.test(item.id) || this.#tabs.has(item.id)) {
        continue;
      }
      if (parseProfile(item.profile) === null || !item.profile.startsWith('agent:')) continue;
      const history = webHistory(item, (url) => this.profiles.refusal(url, true) === null);
      if (history === null) continue;
      const openedBy =
        item.openedBy === 'agent' || item.openedBy === 'page' ? item.openedBy : 'person';
      // The tab that opened it may not have come back: it is not named.
      const tab = this.#make(item.id, item.profile, openedBy, null, at(item));
      tab.keep({
        ...history,
        title: typeof item.title === 'string' ? item.title.slice(0, 500) : '',
        favicon:
          typeof item.favicon === 'string' &&
          item.favicon.startsWith('data:image/') &&
          item.favicon.length <= FAVICON_KEPT_CHARS
            ? item.favicon
            : null,
      });
      this.#tabs.set(tab.id, tab);
      if (item.front === true) this.#current.set(tab.profile, tab.id);
      restored.push(tab.snapshot());
    }
    if (restored.length > 0) this.#o.log.info('tabs kept from before', { tabs: restored.length });
    return restored;
  }

  navigate(tabId: string, url: string): void {
    const tab = this.tab(tabId);
    const refused = this.profiles.refusal(url, true);
    if (refused !== null) throw new Error(refused);
    this.#remember(tab, tab.wake());
    tab.load(url);
  }

  go(tabId: string, action: HistoryAction): void {
    const tab = this.tab(tabId);
    const contents = tab.wake();
    this.#remember(tab, contents);
    const history = contents.navigationHistory;
    switch (action) {
      case 'back':
        if (history.canGoBack()) history.goBack();
        return;
      case 'forward':
        if (history.canGoForward()) history.goForward();
        return;
      case 'reload':
        contents.reload();
        return;
      case 'reloadHard':
        contents.reloadIgnoringCache();
        return;
      case 'stop':
        contents.stop();
        return;
    }
  }

  zoom(tabId: string, factor: number): number {
    const contents = this.tab(tabId).wake();
    const next = clampZoom(factor);
    contents.setZoomFactor(next);
    this.#changed(this.tab(tabId));
    return next;
  }

  devtools(tabId: string): void {
    const contents = this.tab(tabId).wake();
    contents.openDevTools({ mode: 'detach', activate: true });
  }

  wake(tabId: string): EngineTab {
    const tab = this.tab(tabId);
    this.#remember(tab, tab.wake());
    return tab.snapshot();
  }

  /**
   * A card shows a page kept from before a quit, for the first time since: its page loads now,
   * as its room is first shown. A page put to sleep for memory stays asleep.
   */
  seen(tabId: string): void {
    const tab = this.#tabs.get(tabId);
    if (tab?.untouched === true) this.#remember(tab, tab.wake());
  }

  async cdp(
    tabId: string,
    method: string,
    params: Record<string, unknown> | null,
    sessionId: string | null,
  ): Promise<unknown> {
    const tab = this.tab(tabId);
    this.#remember(tab, tab.wake());
    return tab.cdp(method, params, sessionId);
  }

  drive(tabId: string, active: boolean): void {
    const tab = this.tab(tabId);
    tab.setDriven(active);
    if (active && this.#current.get(tab.profile) !== tabId) {
      this.#current.set(tab.profile, tabId);
      this.#local({ type: 'current', profile: tab.profile, tabId });
    }
  }

  action(tabId: string, action: PreviewAction): void {
    this.#local({ type: 'action', tabId, action });
  }

  /** No tab is in a phone's hands any more. */
  releaseRemote(): void {
    for (const tab of this.#tabs.values()) tab.setRemote(false);
  }

  /** The tab a profile's preview shows: the one its agent drove last, else its newest. */
  currentOf(profile: ProfileId): Tab | null {
    const current = this.#current.get(profile);
    if (current !== undefined) {
      const tab = this.#tabs.get(current);
      if (tab !== undefined) return tab;
    }
    let newest: Tab | null = null;
    for (const tab of this.#tabs.values()) {
      if (tab.profile === profile && (newest === null || tab.createdAt >= newest.createdAt)) {
        newest = tab;
      }
    }
    return newest;
  }

  metrics(): TabMemory[] {
    const byPid = new Map(app.getAppMetrics().map((metric) => [metric.pid, metric]));
    return [...this.#tabs.values()].map((tab) => {
      const contents = tab.contents;
      const pid = contents === null ? null : contents.getOSProcessId();
      const metric = pid === null ? undefined : byPid.get(pid);
      return {
        tabId: tab.id,
        profile: tab.profile,
        pid: metric === undefined ? null : pid,
        workingSetMB:
          metric === undefined ? null : Math.round(metric.memory.workingSetSize / 102.4) / 10,
        cpuPercent: metric === undefined ? null : Math.round(metric.cpu.percentCPUUsage * 10) / 10,
        asleep: tab.asleep,
      };
    });
  }

  /**
   * Places a tab's view on the app window, or takes it off screen; `rest`
   * (off screen) gives an agent's page back the size the agent works at;
   * `foot` (on screen) is the height at the rect's foot that is not drawn.
   */
  place(tabId: string, rect: Electron.Rectangle | null, rest = false, foot = 0): void {
    const tab = this.#tabs.get(tabId);
    if (tab === undefined) return;
    const window = rect === null ? null : (this.#o.window() ?? null);
    const wasAsleep = tab.asleep;
    tab.place(window, rect, rest, foot);
    const contents = tab.contents;
    if (contents !== null) this.#byContents.set(contents.id, tab);
    if (wasAsleep && !tab.asleep) this.#changed(tab);
  }

  stop(): void {
    this.#stopping = true;
    clearInterval(this.#sleepTimer);
    clearTimeout(this.#trimTimer);
    for (const timer of this.#pending.values()) clearTimeout(timer);
    // What a sign-in stored a moment ago goes to disk before the pages close.
    this.profiles.flushAll();
    for (const tabId of [...this.#tabs.keys()]) this.close(tabId);
  }

  // ------------------------------------------------------------ internals

  #make(
    id: string,
    profile: ProfileId,
    openedBy: EngineTab['openedBy'],
    openerId: string | null,
    createdAt?: number,
  ): Tab {
    return new Tab(
      id,
      profile,
      openedBy,
      openerId,
      {
        log: this.#o.log.child('tab'),
        session: () => this.profiles.session(profile),
        refusal: (target, isMainFrame) => this.profiles.refusal(target, isMainFrame),
        changed: (changed) => this.#changed(changed),
        focused: (focused) => this.#local({ type: 'focused', tabId: focused.id }),
        pressed: (pressed, binding) => this.#local({ type: 'pressed', tabId: pressed.id, binding }),
        woke: (woken, contents) => this.#remember(woken, contents),
        openFromPage: (opener, target) => {
          // A watch's page reads one part of itself: what it would open is never a page of the agent.
          if (opener.openedBy === 'watch') return;
          const opened = this.open(opener.profile, target, 'page', opener.id);
          // Opened from a page that holds the keyboard (a link to a new tab the person pressed):
          // it takes the keyboard as it loads, as the page it came from would have.
          if (opener.contents?.isFocused() === true) this.#tabs.get(opened.id)?.asked();
        },
        cdpEvent: (source, method, params, sessionId) => {
          if (LOCAL_EVENTS.has(method)) {
            this.#local({ type: 'cdp', tabId: source.id, method, params });
            return;
          }
          this.#o.emit('cdp', { tabId: source.id, method, params, sessionId });
        },
        detached: (source, reason) => this.#o.emit('detached', { tabId: source.id, reason }),
      },
      createdAt,
    );
  }

  #remember(tab: Tab, contents: WebContents): void {
    this.#byContents.set(contents.id, tab);
  }

  #tabOfContents(contents: WebContents | null): Tab | undefined {
    if (contents === null) return undefined;
    return this.#byContents.get(contents.id);
  }

  /** Coalesces bursts of changes (loading, title, favicon) into one event per tab. */
  #changed(tab: Tab): void {
    if (this.#pending.has(tab.id)) return;
    this.#pending.set(
      tab.id,
      setTimeout(() => {
        this.#pending.delete(tab.id);
        if (this.#tabs.get(tab.id) !== tab) return;
        const contents = tab.contents;
        if (contents !== null) this.#byContents.set(contents.id, tab);
        const snapshot = tab.snapshot();
        this.#o.emit('tab', snapshot);
        this.#local({ type: 'tab', tab: snapshot });
      }, 16),
    );
  }

  #sleepUnused(): void {
    const minutes = this.#o.sleepAfterMinutes();
    if (minutes <= 0) return;
    const limit = Date.now() - minutes * 60_000;
    for (const tab of this.#tabs.values()) {
      if (tab.asleep || tab.onScreen || tab.driven || tab.watched) continue;
      if (tab.lastUsedAt < limit) tab.sleep();
    }
  }

  #local(event: EngineLocalEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }
}

/**
 * A tab's history with its web pages only (`allowed` may refuse more), the page shown kept in
 * its place; `null` when the page shown is not one of them.
 */
function webHistory(
  history: { readonly entries: readonly KeptEntry[]; readonly index: number },
  allowed: (url: string) => boolean = () => true,
): { entries: KeptEntry[]; index: number } | null {
  if (!Array.isArray(history.entries) || !Number.isInteger(history.index)) return null;
  const web = (entry: KeptEntry): boolean =>
    typeof entry?.url === 'string' &&
    entry.url.length <= 4096 &&
    /^https?:\/\//i.test(entry.url) &&
    allowed(entry.url);
  const shown = history.entries[history.index];
  if (shown === undefined || !web(shown)) return null;
  const entries = history.entries.filter(web);
  return {
    entries: entries.map((entry) => ({
      url: entry.url,
      title: typeof entry.title === 'string' ? entry.title.slice(0, 500) : '',
    })),
    index: entries.indexOf(shown),
  };
}

export type EngineLocalEvent =
  | { readonly type: 'tab'; readonly tab: EngineTab }
  | { readonly type: 'closed'; readonly tabId: string; readonly profile: ProfileId }
  | { readonly type: 'focused'; readonly tabId: string }
  | { readonly type: 'pressed'; readonly tabId: string; readonly binding: string }
  | { readonly type: 'current'; readonly profile: ProfileId; readonly tabId: string }
  | { readonly type: 'action'; readonly tabId: string; readonly action: PreviewAction }
  | {
      readonly type: 'cdp';
      readonly tabId: string;
      readonly method: string;
      readonly params: unknown;
    };
