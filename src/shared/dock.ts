import { flag, text } from './setting';

/**
 * The side panel of the Code section ("the dock"): what a thread's panel
 * looked like when the person left it, the pages visited in its browser (for
 * the address bar), and pictures captured for a message.
 */

/** The engine the address bar searches with until the person picks another: the first of `SEARCH_ENGINES`. */
export const DEFAULT_SEARCH_ENGINE = 'duckduckgo';

export const dockSettings = {
  /** The file viewer follows the file the agent is editing. */
  followAgent: flag(false),
  /** Search engine id from `SEARCH_ENGINES`; an id that is not there means the default one. */
  searchEngine: text(DEFAULT_SEARCH_ENGINE, 100),
  /** Long lines wrap in the file viewer. */
  wrapLines: flag(false),
  /** Web work a turn made or changed shows in the side panel by itself when the turn ends. */
  autoPreview: flag(true),
};

/** One tab of the side panel, as a thread remembers it. */
export interface DockTab {
  /** Unique within the thread. */
  readonly id: string;
  /** The tab kind that draws it (`files`, `file`, `terminal`, `browser`, `changes`…). */
  readonly kind: string;
  /** What the kind remembers for this tab: a path, a session, a page. JSON only. */
  readonly state: Readonly<Record<string, unknown>>;
  /** It stands among its project's terminals (a leaf `tab:…` of their screen), not in the panel. */
  readonly out?: true;
}

/** A thread's side panel as the person left it. */
export interface DockLayout {
  readonly tabs: readonly DockTab[];
  readonly activeId: string | null;
  /** Kinds that open by themselves and that the person closed here. */
  readonly closed: readonly string[];
  /** Panel width in pixels (0: the default share); null: never set in this thread. */
  readonly width: number | null;
  /** Whether the panel was open; null: never set in this thread. */
  readonly open: boolean | null;
  /** The app opened it (a preview at the end of a turn), not the person. */
  readonly byItself?: boolean;
}

export const DOCK_LIMITS = {
  tabs: 64,
  /** Characters of one tab's state, as JSON. */
  tabState: 8000,
  historyRows: 5000,
  /** Bytes of one stored picture. */
  capture: 24 * 1024 * 1024,
} as const;

/** A page visited in the side panel's browser. */
export interface HistoryEntry {
  readonly url: string;
  readonly title: string;
  readonly visits: number;
  readonly lastVisit: number;
}

export interface StoredCapture {
  /** Absolute path of the PNG. */
  readonly path: string;
  readonly name: string;
}

/** RPC contract of the dock domain. */
export interface DockDomain {
  methods: {
    /** The side panel as this thread left it; null for a thread never seen. */
    layout: { params: { readonly threadId: string }; result: DockLayout | null };
    saveLayout: {
      params: { readonly threadId: string; readonly layout: DockLayout };
      result: void;
    };
    /** Visited pages that match what was typed, best first. An empty query lists the latest. */
    history: {
      params: { readonly query: string; readonly limit?: number };
      result: readonly HistoryEntry[];
    };
    clearHistory: { params: undefined; result: void };
    /** Keeps a captured picture (a PNG `data:` URL) on disk so a message can carry it. */
    storeCapture: {
      params: { readonly dataUrl: string; readonly name: string };
      result: StoredCapture;
    };
  };
  events: Record<never, never>;
}

/** Reads a layout that crossed a process boundary or came from storage; null when it is not one. */
export function parseLayout(value: unknown): DockLayout | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.tabs) || raw.tabs.length > DOCK_LIMITS.tabs) return null;
  const tabs: DockTab[] = [];
  const seen = new Set<string>();
  for (const item of raw.tabs) {
    if (typeof item !== 'object' || item === null) return null;
    const tab = item as Record<string, unknown>;
    if (!isName(tab.id) || !isName(tab.kind) || seen.has(tab.id)) return null;
    const state = tab.state;
    if (typeof state !== 'object' || state === null || Array.isArray(state)) return null;
    let size: number;
    try {
      size = JSON.stringify(state).length;
    } catch {
      return null;
    }
    if (size > DOCK_LIMITS.tabState) return null;
    seen.add(tab.id);
    tabs.push({
      id: tab.id,
      kind: tab.kind,
      state: state as Record<string, unknown>,
      ...(tab.out === true ? { out: true } : {}),
    });
  }
  const activeId = raw.activeId ?? null;
  if (activeId !== null && (typeof activeId !== 'string' || !seen.has(activeId))) return null;
  const closed = raw.closed ?? [];
  if (!Array.isArray(closed) || closed.length > DOCK_LIMITS.tabs || !closed.every(isName)) {
    return null;
  }
  const width = raw.width ?? null;
  if (
    width !== null &&
    !(Number.isInteger(width) && (width as number) >= 0 && (width as number) <= 4096)
  ) {
    return null;
  }
  const open = raw.open ?? null;
  if (open !== null && typeof open !== 'boolean') return null;
  return {
    tabs,
    activeId: activeId as string | null,
    closed: closed as string[],
    width: width as number | null,
    open: open as boolean | null,
    ...(raw.byItself === true && open === true ? { byItself: true } : {}),
  };
}

function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200;
}

/** A search engine the address bar can send plain words to. `%s` is the query. */
export interface SearchEngine {
  readonly id: string;
  /** The engine's own name (never translated). */
  readonly name: string;
  readonly template: string;
}

/** The engines offered. The first is the default. Names and templates only: data, nothing else. */
export const SEARCH_ENGINES: readonly SearchEngine[] = [
  { id: 'duckduckgo', name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q=%s' },
  { id: 'google', name: 'Google', template: 'https://www.google.com/search?q=%s' },
  { id: 'bing', name: 'Bing', template: 'https://www.bing.com/search?q=%s' },
  { id: 'brave', name: 'Brave Search', template: 'https://search.brave.com/search?q=%s' },
  { id: 'startpage', name: 'Startpage', template: 'https://www.startpage.com/do/search?q=%s' },
];

export function searchEngine(id: string): SearchEngine {
  return SEARCH_ENGINES.find((engine) => engine.id === id) ?? (SEARCH_ENGINES[0] as SearchEngine);
}

/** The address a plain query opens with an engine. */
export function searchUrl(engine: SearchEngine, query: string): string {
  return engine.template.replace('%s', encodeURIComponent(query.trim()));
}
