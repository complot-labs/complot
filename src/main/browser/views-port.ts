import type { MessagePortMain } from 'electron';
import type { Logger } from '../../node/log';
import { type MainToViews, parseProfile, type Rect, type ViewsToMain } from '../../shared/browser';
import { parseLayerModel } from '../../shared/layer';
import { isBinding } from '../../shared/shortcuts';
import type { BrowserEngine } from './engine';
import { StageLayer } from './layer';
import type { Previews } from './previews';

const MAX_COORD = 100_000;
const MAX_PREVIEW_PX = 4096;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Shortcuts of the window that work from inside one page. */
const MAX_KEYS = 32;
const isKeys = (value: unknown): boolean => typeof value === 'string' && isBinding(value);
/** Quality of the still image shown while an overlay covers a view. */
const STILL_QUALITY = 90;
/**
 * How long a covered live view waits for its still to be painted before it
 * gives way anyway. A still is painted in tens of milliseconds; one that fails,
 * hangs or is never painted must not leave the page over the app's surface.
 */
export const STILL_MS = 600;
/**
 * A page whose box went is hidden at once, and leaves the window this much later: one whose tab
 * only went to stand somewhere else is given its new box within the same moment, and taking it to
 * its hidden window and back costs more than everything else in the move.
 */
export const LINGER_MS = 120;

interface Cover {
  covered: boolean;
  token: number;
  /** While covered and not yet given way: when the live view gives way whatever happens. */
  deadline: ReturnType<typeof setTimeout> | null;
}

/**
 * One window's port for its browser views: where each view sits, the still
 * image swap under the app's own overlays, and live previews. Every message is
 * checked: the renderer is untrusted here like everywhere.
 */
export class ViewsPort {
  readonly #port: MessagePortMain;
  readonly #engine: BrowserEngine;
  readonly #previews: Previews;
  readonly #log: Logger;
  readonly #placed = new Set<string>();
  /** Tabs asked to take the keyboard before they were on screen. */
  readonly #focusWanted = new Set<string>();
  readonly #covers = new Map<string, Cover>();
  /** Pages without a box, hidden and about to leave the window. */
  readonly #leaving = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #send = (message: MainToViews): void => this.#port.postMessage(message);
  readonly #layer: StageLayer;
  /** The pointer over a Code thread's side panel page, and the page it is on. */
  readonly #sideLayer: StageLayer;
  #sideTab: string | null = null;
  readonly #offEngine: () => void;
  #closed = false;

  constructor(
    port: MessagePortMain,
    engine: BrowserEngine,
    previews: Previews,
    log: Logger,
    /** The window's renderer: its conversation layer's document is served beside it. */
    app: { readonly layerUrl: string; readonly focus: () => void },
  ) {
    this.#port = port;
    this.#engine = engine;
    this.#previews = previews;
    this.#log = log;
    this.#layer = new StageLayer({
      engine,
      acts: previews,
      url: app.layerUrl,
      send: this.#send,
      focusApp: app.focus,
      log: log.child('layer'),
    });
    this.#sideLayer = new StageLayer({
      engine,
      acts: previews,
      url: app.layerUrl,
      send: this.#send,
      focusApp: app.focus,
      log: log.child('side-layer'),
    });
    this.#offEngine = engine.listen((event) => {
      if (event.type === 'focused' && this.#placed.has(event.tabId)) {
        this.#send({ type: 'focused', tabId: event.tabId });
      }
      if (event.type === 'pressed' && this.#placed.has(event.tabId)) {
        // What it does is done with the keyboard back in the window: it may give it to another place.
        app.focus();
        this.#send({ type: 'pressed', tabId: event.tabId, binding: event.binding });
      }
    });
    port.on('message', (event) => this.#receive(event.data));
    port.on('close', () => this.close());
    port.start();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#offEngine();
    for (const cover of this.#covers.values()) clearDeadline(cover);
    this.#previews.stopAll(this.#send);
    this.#layer.dispose();
    this.#sideLayer.dispose();
    for (const timer of this.#leaving.values()) clearTimeout(timer);
    for (const tabId of [...this.#placed, ...this.#leaving.keys()]) {
      this.#engine.find(tabId)?.setLiveVisible(true);
      this.#engine.place(tabId, null);
    }
    this.#placed.clear();
    this.#leaving.clear();
    this.#focusWanted.clear();
    this.#port.close();
  }

  #receive(raw: unknown): void {
    const message = parse(raw);
    if (message === null) {
      this.#log.warn('invalid views message');
      return;
    }
    switch (message.type) {
      case 'place':
        this.#place(
          message.tabId,
          message.rect,
          message.covered,
          message.readOnly === true,
          message.rest === true,
          message.foot ?? 0,
          message.radius ?? 0,
        );
        this.#engine.find(message.tabId)?.setWindowKeys(message.keys ?? []);
        return;
      case 'stillShown':
        this.#giveWay(message.tabId, message.token);
        return;
      case 'preview':
        if (this.#engine.find(message.tabId ?? '') === undefined && message.tabId !== null) return;
        this.#previews.start(
          message.previewId,
          this.#send,
          message.profile,
          message.tabId,
          message.width,
          message.height,
        );
        return;
      case 'previewStop':
        this.#previews.stop(message.previewId);
        return;
      case 'focus':
        // Only a page on screen takes the keyboard: one not placed yet takes it when it is.
        if (this.#placed.has(message.tabId)) this.#engine.find(message.tabId)?.focus();
        else this.#focusWanted.add(message.tabId);
        return;
      case 'asked':
        this.#engine.find(message.tabId)?.asked();
        return;
      case 'thumb':
        if (this.#engine.find(message.tabId) === undefined) return;
        // A page kept from before a quit loads when its card is first seen.
        this.#engine.seen(message.tabId);
        this.#previews.thumb(
          message.thumbId,
          this.#send,
          message.tabId,
          message.width,
          message.height,
        );
        return;
      case 'thumbStop':
        this.#previews.thumbStop(message.thumbId);
        return;
      case 'layer':
        this.#layer.update(message.tabId, message.model);
        return;
      case 'sideLayer':
        // Another page's word does not take the pointer away from the page it is on.
        if (message.model !== null) this.#sideTab = message.tabId;
        else if (this.#sideTab !== message.tabId) return;
        else this.#sideTab = null;
        this.#sideLayer.update(this.#sideTab, message.model);
        return;
    }
  }

  #place(
    tabId: string,
    rect: Rect | null,
    covered: boolean,
    readOnly: boolean,
    rest: boolean,
    foot: number,
    radius: number,
  ): void {
    const tab = this.#engine.find(tabId);
    if (tab === undefined) return;
    if (rect !== null) tab.setRadius(radius);
    const had = this.#placed.has(tabId);
    if (rect === null) this.#placed.delete(tabId);
    else this.#placed.add(tabId);
    const focus = rect !== null && this.#focusWanted.delete(tabId);
    // Off screen nobody can act on it: the hold on the person's input goes with the place.
    tab.setReadOnly(rect !== null && readOnly);
    const leaving = this.#leaving.get(tabId);
    if (rect === null && !rest && (had || leaving !== undefined)) {
      if (leaving === undefined) this.#leave(tabId);
    } else {
      if (leaving !== undefined) {
        clearTimeout(leaving);
        this.#leaving.delete(tabId);
        tab.setLiveVisible(true);
      }
      this.#engine.place(tabId, rect, rest, foot);
    }
    if (focus) tab.focus();

    const cover = this.#covers.get(tabId) ?? { covered: false, token: 0, deadline: null };
    this.#covers.set(tabId, cover);
    const wantCover = rect !== null && covered;
    if (wantCover === cover.covered) return;
    cover.covered = wantCover;
    const token = ++cover.token;
    clearDeadline(cover);
    if (!wantCover) {
      if (rect !== null) tab.setLiveVisible(true);
      this.#send({ type: 'still', tabId, token, dataUrl: null });
      return;
    }
    // The live view stays until the renderer has painted the still in its place, and no longer
    // than `STILL_MS`. A picture that cannot be taken gives way at once: the box's own surface
    // (a phone's dark glass) shows under the app's surface, never the live page over it.
    cover.deadline = setTimeout(() => this.#giveWay(tabId, token), STILL_MS);
    void tab.capture().then((image) => {
      if (this.#closed || cover.token !== token) return;
      if (image === null) {
        this.#giveWay(tabId, token);
        return;
      }
      const dataUrl = `data:image/jpeg;base64,${image.toJPEG(STILL_QUALITY).toString('base64')}`;
      this.#send({ type: 'still', tabId, token, dataUrl });
    });
  }

  /** Its box went: nothing of it is seen from now on, and a moment later it leaves the window. */
  #leave(tabId: string): void {
    this.#engine.find(tabId)?.setLiveVisible(false);
    this.#leaving.set(
      tabId,
      setTimeout(() => {
        this.#leaving.delete(tabId);
        this.#engine.place(tabId, null);
        this.#engine.find(tabId)?.setLiveVisible(true);
      }, LINGER_MS),
    );
  }

  /** The covered live view gives way: its still is painted, or it is late or will never come. */
  #giveWay(tabId: string, token: number): void {
    const cover = this.#covers.get(tabId);
    if (this.#closed || cover === undefined || !cover.covered || cover.token !== token) return;
    clearDeadline(cover);
    this.#engine.find(tabId)?.setLiveVisible(false);
  }
}

function clearDeadline(cover: Cover): void {
  if (cover.deadline !== null) clearTimeout(cover.deadline);
  cover.deadline = null;
}

function parse(raw: unknown): ViewsToMain | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case 'place': {
      if (!isId(m.tabId) || typeof m.covered !== 'boolean') return null;
      if (m.readOnly !== undefined && typeof m.readOnly !== 'boolean') return null;
      if (m.rest !== undefined && typeof m.rest !== 'boolean') return null;
      const foot = m.foot;
      if (foot !== undefined && (typeof foot !== 'number' || !Number.isFinite(foot) || foot < 0)) {
        return null;
      }
      const rect = m.rect === null ? null : parseRect(m.rect);
      if (rect === undefined) return null;
      const radius = m.radius;
      if (
        radius !== undefined &&
        (typeof radius !== 'number' || !Number.isFinite(radius) || radius < 0 || radius > 400)
      ) {
        return null;
      }
      const keys = m.keys;
      if (
        keys !== undefined &&
        !(Array.isArray(keys) && keys.length <= MAX_KEYS && keys.every(isKeys))
      ) {
        return null;
      }
      return {
        type: 'place',
        tabId: m.tabId,
        rect,
        covered: m.covered,
        ...(m.readOnly === true ? { readOnly: true } : {}),
        ...(m.rest === true ? { rest: true } : {}),
        ...(typeof foot === 'number' && foot > 0 ? { foot } : {}),
        ...(typeof radius === 'number' && radius > 0 ? { radius } : {}),
        ...(keys === undefined ? {} : { keys: keys as string[] }),
      };
    }
    case 'focus':
      return isId(m.tabId) ? { type: 'focus', tabId: m.tabId } : null;
    case 'asked':
      return isId(m.tabId) ? { type: 'asked', tabId: m.tabId } : null;
    case 'stillShown':
      return isId(m.tabId) && Number.isInteger(m.token)
        ? { type: 'stillShown', tabId: m.tabId, token: m.token as number }
        : null;
    case 'preview': {
      const profile = parseProfile(m.profile);
      if (!isId(m.previewId) || profile === null) return null;
      if (m.tabId !== null && !isId(m.tabId)) return null;
      if (!isSize(m.width) || !isSize(m.height)) return null;
      return {
        type: 'preview',
        previewId: m.previewId,
        profile,
        tabId: m.tabId as string | null,
        width: Math.round(m.width as number),
        height: Math.round(m.height as number),
      };
    }
    case 'previewStop':
      return isId(m.previewId) ? { type: 'previewStop', previewId: m.previewId } : null;
    case 'thumb':
      if (!isId(m.thumbId) || !isId(m.tabId) || !isSize(m.width) || !isSize(m.height)) return null;
      return {
        type: 'thumb',
        thumbId: m.thumbId,
        tabId: m.tabId,
        width: Math.round(m.width as number),
        height: Math.round(m.height as number),
      };
    case 'thumbStop':
      return isId(m.thumbId) ? { type: 'thumbStop', thumbId: m.thumbId } : null;
    case 'layer': {
      if (m.tabId === null) return { type: 'layer', tabId: null, model: null };
      const model = parseLayerModel(m.model);
      return isId(m.tabId) && model !== null ? { type: 'layer', tabId: m.tabId, model } : null;
    }
    case 'sideLayer': {
      if (!isId(m.tabId)) return null;
      if (m.model === null) return { type: 'sideLayer', tabId: m.tabId, model: null };
      const model = parseLayerModel(m.model);
      return model === null ? null : { type: 'sideLayer', tabId: m.tabId, model };
    }
    default:
      return null;
  }
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

function isSize(value: unknown): boolean {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= 16 && value <= MAX_PREVIEW_PX
  );
}

function parseRect(value: unknown): Rect | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const r = value as Record<string, unknown>;
  const fields = [r.x, r.y, r.width, r.height];
  if (
    !fields.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= MAX_COORD)
  ) {
    return undefined;
  }
  if ((r.width as number) < 0 || (r.height as number) < 0) return undefined;
  return {
    x: r.x as number,
    y: r.y as number,
    width: r.width as number,
    height: r.height as number,
  };
}
