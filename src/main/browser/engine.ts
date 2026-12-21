import { randomUUID } from 'node:crypto';
import { app, type BrowserWindow, type WebContents } from 'electron';
import type { Logger } from '../../node/log';
import type {
  BrowserEngineContract,
  DownloadEvent,
  EngineTab,
  HistoryAction,
  PreviewAction,
  ProfileId,
  TabMemory,
} from '../../shared/browser';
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

  constructor(options: EngineOptions) {
    this.#o = options;
    this.profiles = new Profiles({
      dataDir: options.dataDir,
      log: options.log.child('profiles'),
      tabOf: (contents) => this.#tabOfContents(contents)?.id ?? null,
      agentDriven: (tabId) => this.#tabs.get(tabId)?.driven ?? false,
      onDownload: (event: DownloadEvent) => options.emit('download', event),
    });
    this.#sleepTimer = setInterval(() => this.#sleepUnused(), SLEEP_CHECK_MS);
    this.#sleepTimer.unref();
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
    const ses = this.profiles.session(profile);
    const id = randomUUID().slice(0, 8);
    const tab = new Tab(id, profile, openedBy, openerId, {
      log: this.#o.log.child('tab'),
      session: ses,
      refusal: (target, isMainFrame) => this.profiles.refusal(target, isMainFrame),
      changed: (changed) => this.#changed(changed),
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
    });
    this.#tabs.set(id, tab);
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
    this.#o.emit('closed', { tabId, profile: tab.profile });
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
    clearInterval(this.#sleepTimer);
    for (const timer of this.#pending.values()) clearTimeout(timer);
    for (const tabId of [...this.#tabs.keys()]) this.close(tabId);
  }

  // ------------------------------------------------------------ internals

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

export type EngineLocalEvent =
  | { readonly type: 'tab'; readonly tab: EngineTab }
  | { readonly type: 'closed'; readonly tabId: string; readonly profile: ProfileId }
  | { readonly type: 'current'; readonly profile: ProfileId; readonly tabId: string }
  | { readonly type: 'action'; readonly tabId: string; readonly action: PreviewAction }
  | {
      readonly type: 'cdp';
      readonly tabId: string;
      readonly method: string;
      readonly params: unknown;
    };
