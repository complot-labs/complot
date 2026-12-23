import { createContext, useEffect, useState } from 'react';
import { BROWSER_PORT_MESSAGE } from '../../../shared/bridge';
import type { BrowserTab, MainToViews, ViewsToMain } from '../../../shared/browser';
import { bridge } from '../../lib/bridge';
import { host } from '../../lib/host';
import { parseBinding } from '../../lib/shortcuts';
import { createStore, useStore } from '../../lib/store';

type StillMessage = Extract<MainToViews, { type: 'still' }>;
/** A card's picture of its page, and the agent's acts on that page (its pointer). */
export type ThumbMessage = Extract<MainToViews, { type: 'thumbShot' | 'thumbAct' }>;
type LayerActMessage = Extract<MainToViews, { type: 'layerAct' }>;
type FocusedMessage = Extract<MainToViews, { type: 'focused' }>;
type PressedMessage = Extract<MainToViews, { type: 'pressed' }>;
type PreviewMessage = Exclude<
  MainToViews,
  StillMessage | ThumbMessage | LayerActMessage | FocusedMessage | PressedMessage
>;

/**
 * The window's own shortcuts that work from inside the pages drawn here, as the settings write
 * them. A page keeps every other key typed into it.
 */
export const WindowKeys = createContext<readonly string[]>([]);

/** A shortcut pressed in a page, as if it had been pressed in the window: where its keys are. */
function pressInWindow(binding: string): void {
  const { ctrl, shift, alt, meta } = parseBinding(binding);
  const key = binding.endsWith('++') ? '+' : (binding.split('+').at(-1) ?? '');
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      ctrlKey: ctrl,
      shiftKey: shift,
      altKey: alt,
      metaKey: meta,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/**
 * The window's port to the browser views in main: where each view sits, the
 * still image under overlays, live previews and the thumbnails of pages.
 * Opened on first use.
 */
class ViewsClient {
  #port: MessagePort | null = null;
  #requested = false;
  readonly #queue: ViewsToMain[] = [];
  readonly #stills = new Map<string, Set<(message: StillMessage) => void>>();
  readonly #previews = new Map<string, (message: PreviewMessage) => void>();
  readonly #thumbs = new Map<string, (message: ThumbMessage) => void>();
  readonly #layerActs = new Set<(act: LayerActMessage['act']) => void>();
  readonly #focused = new Set<(tabId: string) => void>();

  send(message: ViewsToMain): void {
    if (this.#port !== null) {
      this.#port.postMessage(message);
      return;
    }
    // Only the latest placement of a tab, and the latest layer, matter while the port is on its way.
    if (message.type === 'place') {
      const index = this.#queue.findIndex((m) => m.type === 'place' && m.tabId === message.tabId);
      if (index >= 0) this.#queue.splice(index, 1);
    }
    if (message.type === 'layer') {
      const index = this.#queue.findIndex((m) => m.type === 'layer');
      if (index >= 0) this.#queue.splice(index, 1);
    }
    if (message.type === 'sideLayer') {
      const index = this.#queue.findIndex(
        (m) => m.type === 'sideLayer' && m.tabId === message.tabId,
      );
      if (index >= 0) this.#queue.splice(index, 1);
    }
    this.#queue.push(message);
    this.#connect();
  }

  onStill(tabId: string, listener: (message: StillMessage) => void): () => void {
    let set = this.#stills.get(tabId);
    if (set === undefined) {
      set = new Set();
      this.#stills.set(tabId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.#stills.delete(tabId);
    };
  }

  onPreview(previewId: string, listener: (message: PreviewMessage) => void): () => void {
    this.#previews.set(previewId, listener);
    return () => {
      if (this.#previews.get(previewId) === listener) this.#previews.delete(previewId);
    };
  }

  onThumb(thumbId: string, listener: (message: ThumbMessage) => void): () => void {
    this.#thumbs.set(thumbId, listener);
    return () => {
      if (this.#thumbs.get(thumbId) === listener) this.#thumbs.delete(thumbId);
    };
  }

  /** What the person does in the conversation layer over an agent's page. */
  onLayerAct(listener: (act: LayerActMessage['act']) => void): () => void {
    this.#layerActs.add(listener);
    return () => {
      this.#layerActs.delete(listener);
    };
  }

  /** The keyboard went into a page on screen. */
  onFocused(listener: (tabId: string) => void): () => void {
    this.#focused.add(listener);
    return () => {
      this.#focused.delete(listener);
    };
  }

  #connect(): void {
    if (this.#requested) return;
    this.#requested = true;
    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown } | null;
      const port = event.ports[0];
      if (data?.type !== BROWSER_PORT_MESSAGE || port === undefined) return;
      this.#port?.close();
      this.#port = port;
      port.onmessage = (message: MessageEvent<unknown>) => this.#receive(message.data);
      for (const queued of this.#queue.splice(0)) port.postMessage(queued);
    });
    bridge.browser.requestPort();
  }

  #receive(raw: unknown): void {
    const message = raw as MainToViews;
    if (message.type === 'still') {
      for (const listener of [...(this.#stills.get(message.tabId) ?? [])]) listener(message);
      return;
    }
    if (message.type === 'focused') {
      for (const listener of [...this.#focused]) listener(message.tabId);
      return;
    }
    if (message.type === 'pressed') {
      pressInWindow(message.binding);
      return;
    }
    if (message.type === 'layerAct') {
      for (const listener of [...this.#layerActs]) listener(message.act);
      return;
    }
    if (message.type === 'thumbShot' || message.type === 'thumbAct') {
      this.#thumbs.get(message.thumbId)?.(message);
      return;
    }
    this.#previews.get(message.previewId)?.(message);
  }
}

export const views = new ViewsClient();

// ------------------------------------------------------------------ covers

const covers = createStore(0);

/**
 * Something of the app's own (a menu, a dialog, a popover) is about to cover
 * browser views: they swap to a still image so it can draw over them. Call
 * the returned function when it closes.
 */
export function coverBrowserViews(): () => void {
  covers.set((n) => n + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    covers.set((n) => Math.max(0, n - 1));
  };
}

export function useViewsCovered(): boolean {
  return useStore(covers) > 0;
}

// ------------------------------------------------------------------ moves

const movers = new Set<() => void>();

/**
 * What holds a page was moved by a script, which nothing in the document tells of: every page
 * looks where its box is now, and keeps looking for a moment.
 */
export function pagesMoved(): void {
  for (const look of [...movers]) look();
}

export function onPagesMoved(look: () => void): () => void {
  movers.add(look);
  return () => movers.delete(look);
}

// ----------------------------------------------------------------- stills

/** Pictures kept at once: the pages of a screen or two. */
const KEPT_STILLS = 6;
const stills = new Map<string, string>();

/** The last picture of a page, kept so that one brought in by a movement is not an empty box. */
export function keepStill(tabId: string, dataUrl: string): void {
  stills.delete(tabId);
  stills.set(tabId, dataUrl);
  for (const oldest of stills.keys()) {
    if (stills.size <= KEPT_STILLS) break;
    stills.delete(oldest);
  }
}

export const lastStill = (tabId: string): string | null => stills.get(tabId) ?? null;

// ------------------------------------------------------------------- tabs

const tabs = createStore<ReadonlyMap<string, BrowserTab>>(new Map());
let tabsWired = false;

function wireTabs(): void {
  if (tabsWired) return;
  tabsWired = true;
  host.on('browser.tabChanged', (tab) => {
    tabs.set((previous) => new Map(previous).set(tab.id, tab));
  });
  host.on('browser.tabClosed', ({ tabId }) => {
    stills.delete(tabId);
    tabs.set((previous) => {
      if (!previous.has(tabId)) return previous;
      const next = new Map(previous);
      next.delete(tabId);
      return next;
    });
  });
}

/** A tab as the host reports it, kept current; `undefined` while loading, `null` when gone. */
export function useBrowserTab(tabId: string): BrowserTab | null | undefined {
  wireTabs();
  const all = useStore(tabs);
  const [fetched, setFetched] = useState<'pending' | 'done'>('pending');
  useEffect(() => {
    let live = true;
    setFetched('pending');
    void host
      .call('browser.tab', { tabId })
      .then((tab) => {
        if (!live) return;
        if (tab !== null) tabs.set((previous) => new Map(previous).set(tab.id, tab));
        setFetched('done');
      })
      .catch(() => {
        if (live) setFetched('done');
      });
    return () => {
      live = false;
    };
  }, [tabId]);
  const tab = all.get(tabId);
  if (tab !== undefined) return tab;
  return fetched === 'pending' ? undefined : null;
}
