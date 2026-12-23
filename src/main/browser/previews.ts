import type { Logger } from '../../node/log';
import type { MainToViews, PreviewAction, ProfileId } from '../../shared/browser';
import { onScreen } from '../../shared/layer';
import type { BrowserEngine, EngineLocalEvent } from './engine';
import { type Shot, type ThumbSink, Thumbs } from './thumbs';

/** At most this many frames a second reach a preview. */
const MAX_FPS = 8;
const FRAME_GAP_MS = 1000 / MAX_FPS;
const QUALITY = 60;
/** Of the one picture a page at rest is shown by on a phone: its text is read there. */
const STILL_QUALITY = 82;

interface Preview {
  readonly id: string;
  readonly send: (message: MainToViews) => void;
  readonly profile: ProfileId;
  /** A fixed tab, or `null` to follow the tab the profile's agent drives. */
  readonly pinned: string | null;
  width: number;
  height: number;
  /** The tab shown now. */
  tabId: string | null;
}

interface Cast {
  readonly tabId: string;
  readonly watchers: Set<string>;
  width: number;
  height: number;
  lastFrameAt: number;
  ackTimer: ReturnType<typeof setTimeout> | null;
  started: boolean;
}

/**
 * Live previews of agents' tabs. A tab streams frames only while at least one
 * preview on screen shows it: the screencast starts with the first watcher and
 * stops with the last, and frames are paced by when they are acknowledged, so
 * a page that does not change sends nothing.
 *
 * Thumbnails of the same tabs (the cards of an agent's Browser tab) come from
 * the same engine, one still capture of the page at a time: only while a card
 * shows it, only after the page changed, at a low rate (see {@link Thumbs}).
 */
export class Previews {
  readonly #engine: BrowserEngine;
  readonly #log: Logger;
  readonly #previews = new Map<string, Preview>();
  readonly #casts = new Map<string, Cast>();
  readonly #thumbs: Thumbs;
  /** One sink per port, so a closed port stops every card it watched for. */
  readonly #sinks = new WeakMap<(message: MainToViews) => void, ThumbSink>();
  /** The cards on screen, by id: the agent's acts on their page go to them too. */
  readonly #cards = new Map<string, { tabId: string; send: (message: MainToViews) => void }>();
  /** Each page's latest act, on screen pixels: a pointer that comes to the page late starts there. */
  readonly #acts = new Map<string, PreviewAction>();
  /** When each page's latest act came (`Date.now()`). */
  readonly #actAt = new Map<string, number>();
  readonly #actListeners = new Set<(tabId: string, action: PreviewAction) => void>();

  constructor(engine: BrowserEngine, log: Logger) {
    this.#engine = engine;
    this.#log = log;
    this.#thumbs = new Thumbs({
      capture: (tabId, width, height) => this.#shoot(tabId, width, height),
    });
    engine.listen((event) => this.#onEngine(event));
  }

  /** A card shows the tab on screen: its thumbnail now, and again after the page changed. */
  thumb(
    id: string,
    send: (message: MainToViews) => void,
    tabId: string,
    width: number,
    height: number,
  ): void {
    const before = this.#cards.get(id);
    this.#cards.set(id, { tabId, send });
    this.#thumbs.watch(id, tabId, width, height, this.#sinkOf(send));
    // A card that comes on screen while the agent works shows its pointer where it acted last.
    const last = this.#acts.get(tabId);
    if (last !== undefined && before?.tabId !== tabId) {
      send({ type: 'thumbAct', thumbId: id, tabId, action: { ...last, replay: true } });
    }
  }

  thumbStop(id: string): void {
    this.#cards.delete(id);
    this.#thumbs.unwatch(id);
  }

  /** The latest act of the agent's on a page, on screen pixels, and when it came; `null` before any. */
  lastAct(tabId: string): { readonly action: PreviewAction; readonly at: number } | null {
    const action = this.#acts.get(tabId);
    return action === undefined ? null : { action, at: this.#actAt.get(tabId) ?? 0 };
  }

  /** Every act of an agent's on a page, on screen pixels (the page's zoom applied). */
  onAct(listener: (tabId: string, action: PreviewAction) => void): () => void {
    this.#actListeners.add(listener);
    return () => {
      this.#actListeners.delete(listener);
    };
  }

  start(
    id: string,
    send: (message: MainToViews) => void,
    profile: ProfileId,
    pinned: string | null,
    width: number,
    height: number,
  ): void {
    const existing = this.#previews.get(id);
    if (existing !== undefined && (existing.profile !== profile || existing.pinned !== pinned)) {
      this.stop(id);
    }
    const preview = this.#previews.get(id) ?? {
      id,
      send,
      profile,
      pinned,
      width,
      height,
      tabId: null,
    };
    preview.width = width;
    preview.height = height;
    this.#previews.set(id, preview);
    this.#resolve(preview, true);
  }

  stop(id: string): void {
    const preview = this.#previews.get(id);
    if (preview === undefined) return;
    this.#previews.delete(id);
    if (preview.tabId !== null) this.#unwatch(preview.tabId, id);
  }

  /** Stops every preview and every thumbnail a closed port opened. */
  stopAll(send: (message: MainToViews) => void): void {
    for (const preview of [...this.#previews.values()])
      if (preview.send === send) this.stop(preview.id);
    for (const [id, card] of [...this.#cards]) if (card.send === send) this.#cards.delete(id);
    this.#thumbs.unwatchAll(this.#sinkOf(send));
  }

  #sinkOf(send: (message: MainToViews) => void): ThumbSink {
    let sink = this.#sinks.get(send);
    if (sink === undefined) {
      sink = (thumbId, tabId, shot) => send({ type: 'thumbShot', thumbId, tabId, ...shot });
      this.#sinks.set(send, sink);
    }
    return sink;
  }

  /**
   * One still picture of a page, no larger than asked. It never wakes a page
   * that sleeps, and it keeps an unseen page hidden while it is taken.
   */
  async #shoot(tabId: string, width: number, height: number): Promise<Shot | null> {
    const contents = this.#engine.find(tabId)?.contents ?? null;
    if (contents === null || contents.isDestroyed()) return null;
    try {
      const image = await contents.capturePage(undefined, { stayHidden: true });
      if (image.isEmpty()) return null;
      const size = image.getSize();
      // The page is drawn at the screen's density, scaled down with the best filter until it
      // covers the box asked for (never up), cut to that box from its top left, and kept without
      // loss (PNG): one pixel of the picture is one pixel of the screen, and text keeps its edges.
      const scale = Math.min(1, Math.max(width / size.width, height / size.height));
      const resized =
        scale < 1
          ? image.resize({
              width: Math.max(1, Math.round(size.width * scale)),
              height: Math.max(1, Math.round(size.height * scale)),
              quality: 'best',
            })
          : image;
      const full = resized.getSize();
      const small =
        full.width > width || full.height > height
          ? resized.crop({
              x: 0,
              y: 0,
              width: Math.min(width, full.width),
              height: Math.min(height, full.height),
            })
          : resized;
      const shown = small.getSize();
      return {
        data: small.toPNG().toString('base64'),
        width: shown.width,
        height: shown.height,
        // Drawn at the screen's density, so one on-screen pixel of the page is `scale` of the
        // card's: the pointer over the card goes where the agent acted.
        scale: full.width / size.width,
      };
    } catch (error) {
      this.#log.debug('thumbnail failed', { tab: tabId, error });
      return null;
    }
  }

  /**
   * One good picture of a page, no wider than that, with what it shows in the page's own pixels:
   * for a phone, once the page rests. It never wakes a page nor brings it on screen.
   */
  async still(
    tabId: string,
    width: number,
  ): Promise<{ tabId: string; data: string; width: number; height: number } | null> {
    const tab = this.#engine.find(tabId);
    const contents = tab?.contents ?? null;
    if (tab === undefined || contents === null || contents.isDestroyed()) return null;
    try {
      const image = await contents.capturePage(undefined, { stayHidden: true });
      if (image.isEmpty()) return null;
      const small =
        image.getSize().width > width ? image.resize({ width, quality: 'best' }) : image;
      return {
        tabId,
        data: small.toJPEG(STILL_QUALITY).toString('base64'),
        width: tab.size.width,
        height: tab.size.height,
      };
    } catch (error) {
      this.#log.debug('still failed', { tab: tabId, error });
      return null;
    }
  }

  #onEngine(event: EngineLocalEvent): void {
    switch (event.type) {
      case 'current':
        for (const preview of this.#previews.values()) {
          if (preview.pinned === null && preview.profile === event.profile) {
            this.#resolve(preview, false);
          }
        }
        return;
      case 'closed':
        this.#acts.delete(event.tabId);
        this.#actAt.delete(event.tabId);
        this.#thumbs.closed(event.tabId);
        for (const preview of this.#previews.values()) {
          if (preview.tabId === event.tabId) this.#resolve(preview, false);
        }
        return;
      case 'tab':
        // Loaded, titled, woken or put to sleep: its card's picture is taken again.
        this.#thumbs.changed(event.tab.id);
        // A preview waiting for its profile's first tab picks it up.
        for (const preview of this.#previews.values()) {
          if (preview.tabId === null && preview.profile === event.tab.profile) {
            this.#resolve(preview, false);
          }
        }
        return;
      case 'action': {
        this.#thumbs.changed(event.tabId);
        for (const preview of this.#previews.values()) {
          if (preview.tabId === event.tabId) {
            preview.send({ type: 'action', previewId: preview.id, action: event.action });
          }
        }
        // The pointer is drawn over the page as the screen shows it: at its zoom, and shrunk as
        // a page told it is a device is (the Device tab's phone).
        const tab = this.#engine.find(event.tabId);
        const zoom = (tab?.contents?.getZoomFactor() ?? 1) * (tab?.shrink ?? 1);
        const action = onScreen(event.action, zoom);
        this.#acts.set(event.tabId, action);
        this.#actAt.set(event.tabId, Date.now());
        for (const [thumbId, card] of this.#cards) {
          if (card.tabId === event.tabId) {
            card.send({ type: 'thumbAct', thumbId, tabId: event.tabId, action });
          }
        }
        for (const listener of [...this.#actListeners]) listener(event.tabId, action);
        return;
      }
      case 'cdp':
        if (event.method === 'Page.screencastFrame') {
          this.#thumbs.changed(event.tabId);
          this.#frame(event.tabId, event.params);
        }
        return;
    }
  }

  /** Points a preview at the tab it should show now. */
  #resolve(preview: Preview, sizeChanged: boolean): void {
    const target =
      preview.pinned !== null
        ? (this.#engine.find(preview.pinned) ?? null)
        : this.#engine.currentOf(preview.profile);
    const tabId = target?.id ?? null;
    if (tabId === preview.tabId) {
      if (sizeChanged && tabId !== null) this.#resize(tabId);
      return;
    }
    if (preview.tabId !== null) this.#unwatch(preview.tabId, preview.id);
    preview.tabId = tabId;
    preview.send({ type: 'previewTab', previewId: preview.id, tabId });
    if (tabId !== null) this.#watch(tabId, preview.id);
  }

  #watch(tabId: string, previewId: string): void {
    let cast = this.#casts.get(tabId);
    if (cast === undefined) {
      cast = {
        tabId,
        watchers: new Set(),
        width: 0,
        height: 0,
        lastFrameAt: 0,
        ackTimer: null,
        started: false,
      };
      this.#casts.set(tabId, cast);
      this.#engine.find(tabId)?.watch(1);
    }
    cast.watchers.add(previewId);
    this.#resize(tabId);
  }

  #unwatch(tabId: string, previewId: string): void {
    const cast = this.#casts.get(tabId);
    if (cast === undefined) return;
    cast.watchers.delete(previewId);
    if (cast.watchers.size > 0) {
      this.#resize(tabId);
      return;
    }
    this.#casts.delete(tabId);
    if (cast.ackTimer !== null) clearTimeout(cast.ackTimer);
    const tab = this.#engine.find(tabId);
    if (tab === undefined) return;
    tab.watch(-1);
    if (cast.started) void tab.cdp('Page.stopScreencast', null, null).catch(() => undefined);
  }

  /** (Re)starts the screencast at the largest size any watcher needs. */
  #resize(tabId: string): void {
    const cast = this.#casts.get(tabId);
    const tab = this.#engine.find(tabId);
    if (cast === undefined || tab === undefined) return;
    let width = 0;
    let height = 0;
    for (const id of cast.watchers) {
      const preview = this.#previews.get(id);
      if (preview === undefined) continue;
      width = Math.max(width, preview.width);
      height = Math.max(height, preview.height);
    }
    if (cast.started && width === cast.width && height === cast.height) return;
    cast.width = width;
    cast.height = height;
    cast.started = true;
    const restart = async () => {
      await tab.cdp('Page.stopScreencast', null, null).catch(() => undefined);
      if (this.#casts.get(tabId) !== cast) return;
      await tab.cdp(
        'Page.startScreencast',
        { format: 'jpeg', quality: QUALITY, maxWidth: width, maxHeight: height, everyNthFrame: 1 },
        null,
      );
    };
    restart().catch((error: unknown) => {
      this.#log.warn('screencast failed', { tab: tabId, error });
    });
  }

  #frame(tabId: string, params: unknown): void {
    const cast = this.#casts.get(tabId);
    const frame = params as {
      data?: string;
      sessionId?: number;
      metadata?: { deviceWidth?: number; deviceHeight?: number };
    };
    if (typeof frame.data !== 'string' || typeof frame.sessionId !== 'number') return;
    const ack = () => {
      if (cast !== undefined) cast.ackTimer = null;
      void this.#engine
        .find(tabId)
        ?.cdp('Page.screencastFrameAck', { sessionId: frame.sessionId }, null)
        .catch(() => undefined);
    };
    if (cast === undefined) {
      ack();
      return;
    }
    const now = Date.now();
    for (const id of cast.watchers) {
      const preview = this.#previews.get(id);
      preview?.send({
        type: 'frame',
        previewId: id,
        tabId,
        data: frame.data,
        viewportWidth: frame.metadata?.deviceWidth ?? 0,
        viewportHeight: frame.metadata?.deviceHeight ?? 0,
      });
    }
    // The next frame comes only after the acknowledgement: pace it.
    const wait = Math.max(0, FRAME_GAP_MS - (now - cast.lastFrameAt));
    cast.lastFrameAt = now + wait;
    if (cast.ackTimer !== null) clearTimeout(cast.ackTimer);
    cast.ackTimer = setTimeout(ack, wait);
  }
}
