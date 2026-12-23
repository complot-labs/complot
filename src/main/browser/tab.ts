import {
  BaseWindow,
  type BrowserWindow,
  type NavigationEntry,
  type Session,
  View,
  WebContentsView,
} from 'electron';
import type { Logger } from '../../node/log';
import type { EngineTab, KeptEntry, LoadError, ProfileId, Rect } from '../../shared/browser';
import { matchesBinding } from '../binding';
import { keepOwnNavigationRules } from '../security';
import { LoadKeys } from './load-keys';

/** The viewport an agent's tab has before anyone shows it: also its screenshot size. */
export const AGENT_VIEWPORT = { width: 1280, height: 800 } as const;
const FAVICON_MAX_BYTES = 64 * 1024;
/** Chromium's "aborted" load error: a navigation replaced by another; not a failure. */
const ERR_ABORTED = -3;

export interface TabHooks {
  readonly log: Logger;
  /** Its profile's storage, made on first use: a tab kept asleep makes none. */
  readonly session: () => Session;
  /** Why a navigation to this URL is refused, or `null`. */
  readonly refusal: (url: string, isMainFrame: boolean) => string | null;
  readonly changed: (tab: Tab) => void;
  /** The keyboard went into its page. */
  readonly focused: (tab: Tab) => void;
  /** One of the window's own shortcuts was pressed in its page, which does not hear it. */
  readonly pressed: (tab: Tab, binding: string) => void;
  /** The tab has a new web contents (first use, or waking from sleep). */
  readonly woke: (tab: Tab, contents: Electron.WebContents) => void;
  /** The page asked for a new window. */
  readonly openFromPage: (opener: Tab, url: string) => void;
  /** A protocol event from the tab's debugger. */
  readonly cdpEvent: (tab: Tab, method: string, params: unknown, sessionId: string | null) => void;
  readonly detached: (tab: Tab, reason: string) => void;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

interface Placement {
  readonly window: BrowserWindow;
  rect: Rect;
  /** Of the rect's height, how much at its foot is not drawn: something of the app floats there. */
  foot: number;
}

/**
 * One tab: a sandboxed view of its profile's partition, with no preload of its
 * own (its session's one script runs before each page: `src/preload/page.ts`). On
 * screen it is a child of the app window; off screen it waits in its own
 * hidden window so it can still be driven and captured. Asleep, it has no
 * view at all and keeps only its history.
 */
export class Tab {
  readonly id: string;
  readonly profile: ProfileId;
  readonly openedBy: EngineTab['openedBy'];
  readonly openerId: string | null;
  readonly createdAt: number;
  readonly #hooks: TabHooks;
  /** Brought back from before a quit and not shown or used since: nothing of it is loaded yet. */
  #untouched = false;
  #view: WebContentsView | null = null;
  /**
   * What holds the view on the app window: it cuts what is drawn of the page
   * (its foot, while something of the app floats there) without resizing it.
   */
  #frame: View | null = null;
  /**
   * A view of the app's own drawn over the page inside its frame (the
   * conversation layer of Agents): it moves, cuts and hides with the page, and
   * the page keeps its whole size under it. `place` says where, from the page's size.
   */
  #overlay: { view: View; place: (size: Size) => Rect | null } | null = null;
  #liveVisible = true;
  /** The page's corner radius where it is shown (a phone's screen); 0 is square. */
  #radius = 0;
  /** The device the page was told it is on (its CSS size and its shrink), while the debugger holds it. */
  #emulated: { width: number; height: number; scale: number } | null = null;
  #home: BaseWindow | null = null;
  #placement: Placement | null = null;
  #size: { width: number; height: number } = { ...AGENT_VIEWPORT };
  #state = {
    url: 'about:blank',
    title: '',
    favicon: null as string | null,
    loading: false,
    crashed: false,
    error: null as LoadError | null,
    find: null as EngineTab['find'],
  };
  #history: { entries: NavigationEntry[]; index: number } | null = null;
  #debuggerOn = false;
  #driven = false;
  /**
   * In a phone's hands: what the page does stays in the page (no download, no file asked for, no
   * other address of this computer).
   */
  #remote = false;
  /** The last page it was really on: an address that failed or was refused is not one. */
  #landed = '';
  /** The person watches: their mouse and keys are held back from the page. */
  #readOnly = false;
  #windowKeys: readonly string[] = [];
  /** Input the agent is sending through the debugger right now: it passes the hold. */
  #synthetic = 0;
  #watched = 0;
  /** Last time the tab was on screen, driven or watched. */
  lastUsedAt = Date.now();
  #faviconUrl: string | null = null;
  #findText = '';
  /** When a load takes the keyboard: one the person asked for, or one begun in it (`load-keys.ts`). */
  readonly #keys = new LoadKeys();

  constructor(
    id: string,
    profile: ProfileId,
    openedBy: EngineTab['openedBy'],
    openerId: string | null,
    hooks: TabHooks,
    createdAt = Date.now(),
  ) {
    this.id = id;
    this.profile = profile;
    this.openedBy = openedBy;
    this.openerId = openerId;
    this.#hooks = hooks;
    this.createdAt = createdAt;
  }

  /**
   * Comes back as it was kept before a quit, asleep: its address, title and icon are known and
   * its history waits for the first time it is shown or used, which loads its page.
   */
  keep(kept: {
    readonly entries: readonly KeptEntry[];
    readonly index: number;
    readonly title: string;
    readonly favicon: string | null;
  }): void {
    const entry = kept.entries[kept.index];
    if (this.#view !== null || entry === undefined) return;
    this.#history = {
      entries: kept.entries.map(({ url, title }) => ({ url, title })),
      index: kept.index,
    };
    this.#state.url = entry.url;
    this.#state.title = kept.title;
    this.#state.favicon = kept.favicon;
    this.#untouched = true;
  }

  /** Kept from before a quit and not loaded since. */
  get untouched(): boolean {
    return this.#untouched;
  }

  /** Its history as it is kept across a quit: addresses and titles only, never a page's state. */
  history(): { entries: KeptEntry[]; index: number } {
    const contents = this.contents;
    const source =
      contents === null
        ? this.#history
        : {
            entries: contents.navigationHistory.getAllEntries(),
            index: contents.navigationHistory.getActiveIndex(),
          };
    if (source === null || source.entries.length === 0) return { entries: [], index: 0 };
    return {
      entries: source.entries.map((entry) => ({ url: entry.url, title: entry.title })),
      index: Math.min(Math.max(0, source.index), source.entries.length - 1),
    };
  }

  get contents(): Electron.WebContents | null {
    const view = this.#view;
    return view === null || view.webContents.isDestroyed() ? null : view.webContents;
  }

  /** How much smaller than its own pixels a page told it is a device is drawn (1 for any other). */
  get shrink(): number {
    return this.#emulated?.scale ?? 1;
  }

  get asleep(): boolean {
    return this.#view === null;
  }

  get onScreen(): boolean {
    return this.#placement !== null;
  }

  get driven(): boolean {
    return this.#driven;
  }

  get remote(): boolean {
    return this.#remote;
  }

  setRemote(on: boolean): void {
    this.#remote = on;
  }

  /** Where it is, whatever address it tried since; a page just opened: where its opener is. */
  get landed(): string {
    return this.#landed;
  }

  /** Opened by a tab in a phone's hands: it is in them too, from its first load. */
  setRemoteFrom(opener: Tab): void {
    this.#remote = true;
    this.#landed = opener.landed;
  }

  /** The size its page has now, in its own pixels. */
  get size(): Size {
    return this.#size;
  }

  get watched(): boolean {
    return this.#watched > 0;
  }

  snapshot(): EngineTab {
    const contents = this.contents;
    const history = contents?.navigationHistory;
    return {
      id: this.id,
      profile: this.profile,
      url: this.#state.url,
      title: this.#state.title,
      favicon: this.#state.favicon,
      loading: this.#state.loading,
      canGoBack: history?.canGoBack() ?? (this.#history !== null && this.#history.index > 0),
      canGoForward:
        history?.canGoForward() ??
        (this.#history !== null && this.#history.index < this.#history.entries.length - 1),
      zoom: contents?.getZoomFactor() ?? 1,
      crashed: this.#state.crashed,
      asleep: this.asleep,
      error: this.#state.error,
      find: this.#state.find,
      openerId: this.openerId,
      openedBy: this.openedBy,
      createdAt: this.createdAt,
    };
  }

  /** Creates the view (first use, or waking from sleep). */
  wake(): Electron.WebContents {
    const current = this.contents;
    if (current !== null) return current;
    this.#untouched = false;
    const view = new WebContentsView({
      webPreferences: {
        session: this.#hooks.session(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        navigateOnDragDrop: false,
        safeDialogs: true,
        spellcheck: false,
        backgroundThrottling: true,
        // A load never takes the keyboard by itself: see `#keys`.
        focusOnNavigation: false,
      },
    });
    keepOwnNavigationRules(view.webContents);
    this.#view = view;
    if (this.#radius > 0) view.setBorderRadius(this.#radius);
    this.#hooks.woke(this, view.webContents);
    this.#wire(view.webContents);
    this.#mount();
    const history = this.#history;
    this.#history = null;
    if (history !== null && history.entries.length > 0) {
      void view.webContents.navigationHistory
        .restore({ entries: history.entries, index: history.index })
        .catch(() => undefined);
    }
    this.#hooks.changed(this);
    return view.webContents;
  }

  load(url: string): void {
    const contents = this.wake();
    this.#state.error = null;
    this.#state.crashed = false;
    void contents.loadURL(url).catch(() => undefined);
  }

  /** Unloads the page, keeping its history. */
  sleep(): void {
    const view = this.#view;
    if (view === null || this.#driven || this.#watched > 0 || this.#placement !== null) return;
    const contents = view.webContents;
    if (!contents.isDestroyed()) {
      this.#history = {
        entries: contents.navigationHistory.getAllEntries(),
        index: contents.navigationHistory.getActiveIndex(),
      };
      this.#unmount();
      contents.close();
    }
    this.#view = null;
    this.#debuggerOn = false;
    this.#emulated = null;
    this.#state.loading = false;
    this.#hooks.log.info('tab asleep', { tab: this.id });
    this.#hooks.changed(this);
  }

  /**
   * Puts the view on the app window at `rect`, or takes it off screen (`null`).
   * Off screen it keeps the size it was shown at, unless `rest`: an agent's
   * page goes back to the size the agent works at. On screen, `foot` is the
   * height at the rect's foot that is not drawn: the page keeps the whole
   * rect's size, so nothing in it moves.
   */
  place(window: BrowserWindow | null, rect: Rect | null, rest = false, foot = 0): void {
    if (window === null || rect === null || window.isDestroyed()) {
      const resized =
        rest &&
        (this.#size.width !== AGENT_VIEWPORT.width || this.#size.height !== AGENT_VIEWPORT.height);
      if (resized) this.#size = { ...AGENT_VIEWPORT };
      if (this.#placement === null) {
        // Already off screen at another size: its hidden home takes the agent's size now.
        if (resized) this.#mount();
        return;
      }
      // Taken off screen with the keyboard in it: the keyboard goes back to the app itself,
      // which would otherwise stay without it (and its own views without focus).
      const held = this.#placement.window;
      if (this.contents?.isFocused() === true && !held.isDestroyed()) held.webContents.focus();
      this.#placement = null;
      this.lastUsedAt = Date.now();
      this.#mount();
      return;
    }
    const bounds = roundRect(rect);
    if (bounds.width > 0 && bounds.height > 0)
      this.#size = { width: bounds.width, height: bounds.height };
    const same = this.#placement?.window === window;
    const cut = Math.max(0, Math.min(bounds.height, Math.round(foot)));
    this.#placement = { window, rect: bounds, foot: cut };
    this.lastUsedAt = Date.now();
    const view = this.#view;
    if (view === null) {
      this.wake();
      return;
    }
    if (!same) this.#mount();
    else this.#fit(view);
    if (this.#keys.placed()) this.#takeKeys();
  }

  /** Rounds the page's corners where it is shown (a phone's screen of the Device tab); 0, square. */
  setRadius(radius: number): void {
    if (this.#radius === radius) return;
    this.#radius = radius;
    this.#view?.setBorderRadius(radius);
  }

  /** Hides or shows the live view where it is placed (the still-image swap). */
  setLiveVisible(visible: boolean): void {
    this.#liveVisible = visible;
    this.#view?.setVisible(visible);
    // Over the still image the app draws its own things: nothing native stays over them.
    this.#overlay?.view.setVisible(visible);
  }

  /**
   * Draws `view` over the page, inside its frame, where `place` says from the
   * page's size (`null`: not drawn); `null` takes the one it holds away. Set
   * again to move it: the page is not touched.
   */
  setOverlay(view: View | null, place?: (size: Size) => Rect | null): void {
    const before = this.#overlay?.view ?? null;
    if (before !== null && before !== view) this.#frame?.removeChildView(before);
    if (view === null || place === undefined) {
      this.#overlay = null;
      return;
    }
    this.#overlay = { view, place };
    const frame = this.#frame;
    // Added after the page, it is drawn over it.
    if (frame !== null && !frame.children.includes(view)) frame.addChildView(view);
    this.#fitOverlay();
  }

  /** The overlay this tab holds now. */
  get overlay(): View | null {
    return this.#overlay?.view ?? null;
  }

  /**
   * Captures what the view shows now, as its pixels on screen: a page told it
   * is a device too, whose screen comes out shrunk exactly as it is drawn. Not
   * through the page's debugger: that shot draws the page again for the
   * picture, ten times slower, and the swap would wait for it.
   */
  async capture(): Promise<Electron.NativeImage | null> {
    const contents = this.contents;
    if (contents === null) return null;
    try {
      const image = await contents.capturePage();
      return image.isEmpty() ? null : image;
    } catch {
      return null;
    }
  }

  /** The window's own shortcuts that are taken from its page. */
  setWindowKeys(keys: readonly string[]): void {
    this.#windowKeys = keys;
  }

  /**
   * While on, the person's mouse and keys do not reach the page: it is shown
   * to be watched while an agent drives it. The agent's own input (sent
   * through the debugger) still does.
   */
  setReadOnly(on: boolean): void {
    this.#readOnly = on;
  }

  /** The keyboard goes to the page, once it is on screen. */
  focus(): void {
    const contents = this.contents;
    if (contents !== null && !contents.isDestroyed()) contents.focus();
  }

  /**
   * The person asked for what the page loads now (its address, its tab, its own buttons, a
   * link they pressed): it takes the keyboard as it commits, as a page they open does. A word
   * that comes after the commit acts at once; one that comes when nothing loads does nothing.
   */
  asked(): void {
    const contents = this.contents;
    if (contents !== null && this.#keys.asked(contents.isLoading())) this.#takeKeys();
  }

  /** The page takes the keyboard: now if it is on screen and the window is in front. */
  #takeKeys(): void {
    const contents = this.contents;
    const window = this.#placement?.window;
    if (contents === null) return;
    if (window === undefined) {
      this.#keys.waitForPlace();
      return;
    }
    // Focusing a page brings its window to the front on Windows: never while the person is elsewhere.
    if (!window.isDestroyed() && window.isFocused()) contents.focus();
  }

  get readOnly(): boolean {
    return this.#readOnly;
  }

  setDriven(active: boolean): void {
    if (this.#driven === active) return;
    this.#driven = active;
    this.lastUsedAt = Date.now();
    this.#throttle();
  }

  watch(delta: 1 | -1): void {
    this.#watched = Math.max(0, this.#watched + delta);
    this.lastUsedAt = Date.now();
    this.#throttle();
  }

  async cdp(method: string, params: Record<string, unknown> | null, sessionId: string | null) {
    const contents = this.contents ?? this.wake();
    const dbg = contents.debugger;
    if (!this.#debuggerOn || !dbg.isAttached()) {
      try {
        dbg.attach('1.3');
      } catch (error) {
        throw new Error(
          contents.isDevToolsOpened()
            ? 'The developer tools are open on this tab; close them to let the agent drive it'
            : `The page cannot be driven: ${error instanceof Error ? error.message : 'attach failed'}`,
        );
      }
      this.#debuggerOn = true;
    }
    if (sessionId === null) this.#noteEmulation(method, params);
    if (!method.startsWith('Input.')) {
      return dbg.sendCommand(method, params ?? undefined, sessionId ?? undefined);
    }
    // The page's mouse events from the debugger pass the same gate as the person's: they are
    // let through while this command is being handled.
    this.#synthetic += 1;
    try {
      return await dbg.sendCommand(method, params ?? undefined, sessionId ?? undefined);
    } finally {
      this.#synthetic -= 1;
    }
  }

  /** The device size and shrink the page was told: how much smaller it is drawn (`shrink`). */
  #noteEmulation(method: string, params: Record<string, unknown> | null): void {
    if (method === 'Emulation.clearDeviceMetricsOverride') this.#emulated = null;
    if (method !== 'Emulation.setDeviceMetricsOverride' || params === null) return;
    const { width, height, scale } = params;
    this.#emulated =
      typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0
        ? { width, height, scale: typeof scale === 'number' && scale > 0 ? scale : 1 }
        : null;
  }

  find(text: string, forward: boolean, next: boolean): void {
    const contents = this.contents;
    if (contents === null) return;
    if (text === '') {
      this.stopFind();
      return;
    }
    const again = next && text === this.#findText;
    this.#findText = text;
    contents.findInPage(text, { forward, findNext: !again });
  }

  stopFind(): void {
    this.contents?.stopFindInPage('keepSelection');
    this.#findText = '';
    this.#state.find = null;
    this.#hooks.changed(this);
  }

  destroy(): void {
    const view = this.#view;
    if (view !== null) {
      this.#unmount();
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    // The overlay is the app's own: it outlives the page and goes over another one.
    this.setOverlay(null);
    this.#view = null;
    this.#frame = null;
    this.#placement = null;
    if (this.#home !== null && !this.#home.isDestroyed()) this.#home.destroy();
    this.#home = null;
  }

  // ------------------------------------------------------------ internals

  /** Attaches the view where it belongs now: the app window, or its hidden home. */
  #mount(): void {
    const view = this.#view;
    if (view === null) return;
    const placement = this.#placement;
    if (placement !== null && !placement.window.isDestroyed()) {
      if (this.#home !== null && !this.#home.isDestroyed()) {
        this.#home.contentView.removeChildView(view);
      }
      this.#frame ??= new View();
      const frame = this.#frame;
      for (const window of windowsHolding(frame)) {
        if (window !== placement.window) window.contentView.removeChildView(frame);
      }
      if (!frame.children.includes(view)) frame.addChildView(view, 0);
      const overlay = this.#overlay?.view;
      if (overlay !== undefined && !frame.children.includes(overlay)) frame.addChildView(overlay);
      // Added again it comes on top of the window's other views, as a page brought on screen does.
      placement.window.contentView.addChildView(frame);
      this.#fit(view);
      return;
    }
    const home = this.#homeWindow();
    this.#unmount();
    home.setContentSize(this.#size.width, this.#size.height);
    home.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: this.#size.width, height: this.#size.height });
  }

  /** The frame shows the rect but its foot; the page inside it keeps the whole rect's size. */
  #fit(view: WebContentsView): void {
    const placement = this.#placement;
    const frame = this.#frame;
    if (placement === null || frame === null) return;
    const { rect, foot } = placement;
    frame.setBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height - foot });
    view.setBounds({ x: 0, y: 0, width: rect.width, height: rect.height });
    this.#fitOverlay();
  }

  /** The overlay where its place says, over the page as it is placed now. */
  #fitOverlay(): void {
    const overlay = this.#overlay;
    const placement = this.#placement;
    if (overlay === null || placement === null) return;
    const at = overlay.place({ width: placement.rect.width, height: placement.rect.height });
    if (at === null) {
      overlay.view.setVisible(false);
      return;
    }
    overlay.view.setBounds(at);
    overlay.view.setVisible(this.#liveVisible);
  }

  #unmount(): void {
    const frame = this.#frame;
    if (frame !== null) {
      for (const window of windowsHolding(frame)) window.contentView.removeChildView(frame);
    }
    const view = this.#view;
    if (view === null) return;
    if (frame?.children.includes(view) === true) frame.removeChildView(view);
    for (const window of windowsHolding(view)) window.contentView.removeChildView(view);
  }

  #homeWindow(): BaseWindow {
    if (this.#home !== null && !this.#home.isDestroyed()) return this.#home;
    this.#home = new BaseWindow({
      show: false,
      width: this.#size.width,
      height: this.#size.height,
      useContentSize: true,
      frame: false,
      skipTaskbar: true,
      focusable: false,
    });
    return this.#home;
  }

  #throttle(): void {
    const contents = this.contents;
    // Off screen, a tab runs at full speed only while an agent drives it or someone watches it.
    contents?.setBackgroundThrottling(!(this.#driven || this.#watched > 0));
  }

  #wire(contents: Electron.WebContents): void {
    const hooks = this.#hooks;
    const changed = () => hooks.changed(this);
    contents.setWindowOpenHandler(({ url }) => {
      if (hooks.refusal(url, true) === null && url !== 'about:blank') hooks.openFromPage(this, url);
      return { action: 'deny' };
    });
    const guard = (event: Electron.Event<Electron.WebContentsWillFrameNavigateEventParams>) => {
      const refused = hooks.refusal(event.url, event.isMainFrame);
      if (refused !== null) {
        event.preventDefault();
        hooks.log.info('navigation refused', { tab: this.id, refused });
      }
    };
    contents.on('will-frame-navigate', guard);
    contents.on('will-redirect', (event) => {
      if (hooks.refusal(event.url, event.isMainFrame) !== null) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    // Watched, not held: the person's pointer and keys stop here. (Measured: the debugger's
    // mouse events pass this gate too, its keys do not; see `#synthetic`.)
    contents.on('before-mouse-event', (event) => {
      if (this.#readOnly && this.#synthetic === 0) event.preventDefault();
    });
    contents.on('before-input-event', (event, input) => {
      if (this.#readOnly && this.#synthetic === 0) {
        event.preventDefault();
        return;
      }
      if (input.type !== 'keyDown' || this.#windowKeys.length === 0) return;
      const binding = this.#windowKeys.find((one) => matchesBinding(one, input));
      if (binding === undefined) return;
      event.preventDefault();
      if (!input.isAutoRepeat) hooks.pressed(this, binding);
    });
    contents.on('login', (event, _details, _auth, callback) => {
      event.preventDefault();
      callback();
    });
    contents.on('focus', () => hooks.focused(this));
    contents.on('did-start-loading', () => {
      this.#state.loading = true;
      changed();
    });
    contents.on('did-stop-loading', () => {
      this.#state.loading = false;
      this.#keys.stopped();
      changed();
    });
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        this.#state.error = null;
        this.#state.crashed = false;
        // A page that holds the keyboard keeps it into the page it goes to (a link pressed in it).
        this.#keys.started(contents.isFocused());
      }
    });
    const committed = (): void => {
      if (this.#keys.committed()) this.#takeKeys();
    };
    const navigated = (url: string) => {
      this.#state.url = url;
      changed();
    };
    contents.on('did-navigate', (_event, url) => {
      this.#landed = url;
      this.#state.favicon = null;
      this.#faviconUrl = null;
      committed();
      navigated(url);
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) navigated(url);
    });
    contents.on('page-title-updated', (_event, title) => {
      this.#state.title = title;
      changed();
    });
    contents.on('page-favicon-updated', (_event, favicons) => {
      const first = favicons.find((icon) => /^(https?|data):/.test(icon));
      if (first !== undefined) void this.#loadFavicon(first);
    });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === ERR_ABORTED) return;
      // An address that fails shows its error page: it is what was asked for.
      committed();
      this.#state.error = { code, description, url };
      this.#state.url = url;
      changed();
    });
    contents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit') return;
      hooks.log.warn('page process gone', { tab: this.id, reason: details.reason });
      this.#state.crashed = true;
      this.#state.loading = false;
      this.#debuggerOn = false;
      this.#emulated = null;
      changed();
    });
    contents.on('found-in-page', (_event, result) => {
      if (!result.finalUpdate) return;
      this.#state.find = {
        text: this.#findText,
        matches: result.matches,
        active: result.activeMatchOrdinal,
      };
      changed();
    });
    contents.on('zoom-changed', (_event, direction) => {
      const factor = contents.getZoomFactor();
      contents.setZoomFactor(clampZoom(direction === 'in' ? factor + 0.1 : factor - 0.1));
      changed();
    });
    contents.debugger.on('message', (_event, method, params, sessionId) => {
      hooks.cdpEvent(this, method, params, sessionId === '' ? null : (sessionId ?? null));
    });
    contents.debugger.on('detach', (_event, reason) => {
      this.#debuggerOn = false;
      this.#emulated = null;
      hooks.detached(this, reason);
    });
  }

  async #loadFavicon(url: string): Promise<void> {
    if (url === this.#faviconUrl) return;
    this.#faviconUrl = url;
    try {
      if (url.startsWith('data:')) {
        if (url.length <= FAVICON_MAX_BYTES * 1.4) this.#state.favicon = url;
      } else {
        const response = await this.#hooks.session().fetch(url, { credentials: 'include' });
        const type = response.headers.get('content-type') ?? 'image/x-icon';
        const body = Buffer.from(await response.arrayBuffer());
        if (!response.ok || !type.startsWith('image/') || body.length > FAVICON_MAX_BYTES) return;
        if (this.#faviconUrl !== url) return;
        this.#state.favicon = `data:${type.split(';')[0]};base64,${body.toString('base64')}`;
      }
      this.#hooks.changed(this);
    } catch {
      // No icon: the tab shows its default glyph.
    }
  }
}

export function clampZoom(factor: number): number {
  return Math.round(Math.min(3, Math.max(0.3, factor)) * 100) / 100;
}

function roundRect(rect: Rect): Rect {
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  return {
    x,
    y,
    width: Math.max(0, Math.round(rect.x + rect.width) - x),
    height: Math.max(0, Math.round(rect.y + rect.height) - y),
  };
}

/** Every window whose content view holds the view directly (at most one in practice). */
function windowsHolding(view: View): BaseWindow[] {
  return BaseWindow.getAllWindows().filter(
    (window) => !window.isDestroyed() && window.contentView.children.includes(view),
  );
}
