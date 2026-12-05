import type { Logger } from '../../node/log';
import type { MainToViews, ProfileId } from '../../shared/browser';
import type { BrowserEngine, EngineLocalEvent } from './engine';

/** At most this many frames a second reach a preview. */
const MAX_FPS = 8;
const FRAME_GAP_MS = 1000 / MAX_FPS;
const QUALITY = 60;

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
 */
export class Previews {
  readonly #engine: BrowserEngine;
  readonly #log: Logger;
  readonly #previews = new Map<string, Preview>();
  readonly #casts = new Map<string, Cast>();

  constructor(engine: BrowserEngine, log: Logger) {
    this.#engine = engine;
    this.#log = log;
    engine.listen((event) => this.#onEngine(event));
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

  /** Stops every preview a closed port opened. */
  stopAll(send: (message: MainToViews) => void): void {
    for (const preview of [...this.#previews.values()])
      if (preview.send === send) this.stop(preview.id);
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
        for (const preview of this.#previews.values()) {
          if (preview.tabId === event.tabId) this.#resolve(preview, false);
        }
        return;
      case 'tab':
        // A preview waiting for its profile's first tab picks it up.
        for (const preview of this.#previews.values()) {
          if (preview.tabId === null && preview.profile === event.tab.profile) {
            this.#resolve(preview, false);
          }
        }
        return;
      case 'action':
        for (const preview of this.#previews.values()) {
          if (preview.tabId === event.tabId) {
            preview.send({ type: 'action', previewId: preview.id, action: event.action });
          }
        }
        return;
      case 'cdp':
        if (event.method === 'Page.screencastFrame') this.#frame(event.tabId, event.params);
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
