import { join } from 'node:path';
import { WebContentsView } from 'electron';
import type { Logger } from '../../node/log';
import type { MainToViews } from '../../shared/browser';
import { LAYER_IPC, type LayerModel, layerPlace, parseLayerAct } from '../../shared/layer';
import type { BrowserEngine } from './engine';
import type { Tab } from './tab';

/** Unused this long, the layer's document goes: it costs a renderer process while it lives. */
const IDLE_MS = 60_000;

/**
 * The conversation layer over an agent's page, as main draws it: a small
 * native view of its own, stacked on the page inside the page's frame, so it
 * floats over the live page without cutting or resizing it. Its document
 * (`src/renderer/layer/`) draws the model the window's renderer sends; what the
 * person does in it (fold, move) goes back to that renderer, which keeps it.
 *
 * Folding waits for the document to have drawn its pill before the view
 * shrinks to it; opening grows the view before the panel is drawn: neither
 * shows a squeezed frame.
 */
export class StageLayer {
  readonly #engine: BrowserEngine;
  readonly #url: string;
  readonly #send: (message: MainToViews) => void;
  readonly #focusApp: () => void;
  readonly #log: Logger;
  #view: WebContentsView | null = null;
  #ready = false;
  #tab: Tab | null = null;
  #tabId: string | null = null;
  #model: LayerModel | null = null;
  /** The shape the view has now: folded only once the pill is drawn. */
  #folded = false;
  #pill: { width: number; height: number } | null = null;
  /** The radius of the open panel's surface, as its document draws it. */
  #radius = 0;
  #idle: ReturnType<typeof setTimeout> | undefined;
  #unlisten: (() => void) | null = null;

  constructor(options: {
    engine: BrowserEngine;
    /** The layer's document, beside the window's own. */
    url: string;
    send: (message: MainToViews) => void;
    /** The keyboard back to the window (its message field), after a press in the layer. */
    focusApp: () => void;
    log: Logger;
  }) {
    this.#engine = options.engine;
    this.#url = options.url;
    this.#send = options.send;
    this.#focusApp = options.focusApp;
    this.#log = options.log;
  }

  /** Shows `model` over the page of `tabId`; `null` takes the layer away. */
  update(tabId: string | null, model: LayerModel | null): void {
    if (tabId === null || model === null) {
      this.#detach();
      this.#model = null;
      this.#tabId = null;
      clearTimeout(this.#idle);
      this.#idle = setTimeout(() => this.destroy(), IDLE_MS);
      return;
    }
    clearTimeout(this.#idle);
    const before = this.#model;
    this.#model = model;
    if (this.#tabId !== tabId) {
      this.#detach();
      this.#tabId = tabId;
    }
    const view = this.#ensure();
    // Opening: the view grows first, so the panel is drawn at its size at once.
    const opening = !model.folded && this.#folded;
    if (opening) this.#folded = false;
    if (this.#ready) {
      this.#attach();
      if (opening || before?.side !== model.side || before?.watching !== model.watching) {
        this.#fit();
      }
    }
    view.webContents.send(LAYER_IPC.model, model);
  }

  destroy(): void {
    clearTimeout(this.#idle);
    this.#detach();
    this.#unlisten?.();
    this.#unlisten = null;
    const view = this.#view;
    this.#view = null;
    this.#ready = false;
    this.#folded = false;
    if (view !== null && !view.webContents.isDestroyed()) view.webContents.close();
  }

  #ensure(): WebContentsView {
    if (this.#view !== null && !this.#view.webContents.isDestroyed()) return this.#view;
    const view = new WebContentsView({
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/layer.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        // Off screen it draws nothing; on screen it is always seen with the page under it.
        backgroundThrottling: true,
      },
    });
    // Nothing of its own is painted before its document is: the page shows through its corners.
    view.setBackgroundColor('#00000000');
    const contents = view.webContents;
    contents.ipc.on(LAYER_IPC.act, (_event, raw: unknown) => this.#act(raw));
    // What was sent while it loaded was not heard: the latest model goes again.
    contents.on('did-finish-load', () => {
      if (this.#model !== null) contents.send(LAYER_IPC.model, this.#model);
    });
    contents.on('render-process-gone', () => {
      this.#log.warn('the layer document is gone');
      this.destroy();
    });
    // What the agent does on the page it floats over: the pointer shows it to the person watching.
    this.#unlisten = this.#engine.listen((event) => {
      if (event.type !== 'action' || event.tabId !== this.#tabId) return;
      if (this.#model?.watching !== true || contents.isDestroyed()) return;
      contents.send(LAYER_IPC.action, event.action);
    });
    this.#view = view;
    this.#ready = false;
    void contents.loadURL(this.#url).catch((error: unknown) => {
      this.#log.warn('the layer document did not load', { error });
    });
    return view;
  }

  #act(raw: unknown): void {
    const act = parseLayerAct(raw);
    if (act === null) {
      this.#log.warn('invalid layer message');
      return;
    }
    switch (act.type) {
      case 'ready':
        this.#ready = true;
        this.#attach();
        return;
      case 'size':
        this.#radius = act.radius;
        if (this.#model?.folded === true) {
          // The pill is drawn: the view takes its size now.
          this.#pill = { width: act.width, height: act.height };
          this.#folded = true;
        }
        this.#fit();
        return;
      case 'fold':
        this.#send({ type: 'layerAct', act });
        this.#focusApp();
        return;
      case 'side':
        this.#send({ type: 'layerAct', act });
        this.#focusApp();
        return;
      case 'back':
        this.#focusApp();
        return;
    }
  }

  #attach(): void {
    const view = this.#view;
    const tabId = this.#tabId;
    if (view === null || tabId === null || !this.#ready) return;
    const tab = this.#engine.find(tabId) ?? null;
    if (tab !== this.#tab) this.#detach();
    if (tab === null) return;
    this.#tab = tab;
    if (tab.overlay !== view) this.#fit();
  }

  /** Placed again over its page: its shape, side or the pill's size changed. */
  #fit(): void {
    const view = this.#view;
    const tab = this.#tab;
    const model = this.#model;
    if (view === null || tab === null || model === null) return;
    // Watched, the whole page: the pointer goes where the agent acts, the panel sits in its corner.
    if (model.watching) {
      view.setBorderRadius(0);
      tab.setOverlay(view, (size) => ({ x: 0, y: 0, width: size.width, height: size.height }));
      return;
    }
    const folded = this.#folded;
    const pill = this.#pill;
    view.setBorderRadius(folded ? Math.ceil((pill?.height ?? 0) / 2) : Math.round(this.#radius));
    tab.setOverlay(view, (size) => layerPlace(size, folded, model.side, pill));
  }

  #detach(): void {
    const tab = this.#tab;
    this.#tab = null;
    if (tab !== null && tab.overlay === this.#view) tab.setOverlay(null);
  }
}
