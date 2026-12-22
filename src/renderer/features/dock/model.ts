import type { DockLayout, DockTab } from '../../../shared/dock';

/**
 * The tabs of a thread's side panel as plain data, and every change the tab
 * system makes to them. Nothing here knows React, the host or a tab's content.
 */

/** What the tab system needs to know about a kind of tab. */
export interface KindInfo {
  readonly id: string;
  /** Lower comes first. */
  readonly order: number;
  /** One tab of it opens by itself in every thread it applies to, until the person closes it. */
  readonly home: boolean;
  /** Several tabs of it can be open (a file, a terminal, a page). */
  readonly multiple: boolean;
  /** It applies to the thread on screen. */
  readonly applies: boolean;
}

export const EMPTY_LAYOUT: DockLayout = {
  tabs: [],
  activeId: null,
  closed: [],
  width: null,
  open: null,
};

const kindOf = (kinds: readonly KindInfo[], id: string): KindInfo | undefined =>
  kinds.find((kind) => kind.id === id);

/** A home tab carries the id of its kind. */
const isHome = (tab: DockTab, kinds: readonly KindInfo[]): boolean =>
  tab.id === tab.kind && kindOf(kinds, tab.kind)?.home === true;

/**
 * Adds the home tabs a layout lacks: kinds registered since it was saved, or
 * that apply to the thread now. Each goes where its order puts it among the
 * home tabs. A kind the person closed here stays closed.
 */
export function reconcile(layout: DockLayout, kinds: readonly KindInfo[]): DockLayout {
  let tabs: DockTab[] | null = null;
  const sorted = [...kinds].sort((a, b) => a.order - b.order);
  for (const kind of sorted) {
    if (!kind.home || !kind.applies || layout.closed.includes(kind.id)) continue;
    const current: readonly DockTab[] = tabs ?? layout.tabs;
    if (current.some((tab) => tab.id === kind.id)) continue;
    const next: DockTab[] = [...current];
    let at = -1;
    let lastHome = -1;
    for (let index = 0; index < next.length; index++) {
      const tab = next[index] as DockTab;
      if (!isHome(tab, kinds)) continue;
      lastHome = index;
      const order = kindOf(kinds, tab.kind)?.order ?? 0;
      if (at < 0 && order > kind.order) at = index;
    }
    next.splice(at >= 0 ? at : lastHome + 1, 0, { id: kind.id, kind: kind.id, state: {} });
    tabs = next;
  }
  return tabs === null ? layout : { ...layout, tabs };
}

/**
 * The tabs the panel shows now: their kind is registered and applies to the thread, and they do
 * not stand among the terminals.
 */
export function visibleTabs(layout: DockLayout, kinds: readonly KindInfo[]): readonly DockTab[] {
  return layout.tabs.filter((tab) => tab.out !== true && kindOf(kinds, tab.kind)?.applies === true);
}

/** The tab in front: the remembered one while it can be shown, else the first that can. */
export function activeTab(layout: DockLayout, kinds: readonly KindInfo[]): DockTab | null {
  const visible = visibleTabs(layout, kinds);
  return visible.find((tab) => tab.id === layout.activeId) ?? visible[0] ?? null;
}

/** The id a new tab of a kind takes: the kind's own for its first home tab, then `kind:2`, `kind:3`… */
export function nextId(layout: DockLayout, kind: KindInfo): string {
  const taken = new Set(layout.tabs.map((tab) => tab.id));
  if (kind.home && !taken.has(kind.id)) return kind.id;
  for (let n = kind.home ? 2 : 1; ; n++) {
    const id = `${kind.id}:${n}`;
    if (!taken.has(id)) return id;
  }
}

export interface Added {
  readonly layout: DockLayout;
  readonly tab: DockTab;
}

/**
 * Opens a tab of a kind and brings it to the front. A kind that holds one tab
 * returns the one it has. `after` puts the new tab right after that one
 * (a file opened from another); otherwise it goes to the end.
 */
export function addTab(
  layout: DockLayout,
  kind: KindInfo,
  state: Readonly<Record<string, unknown>> = {},
  after?: string,
): Added {
  if (!kind.multiple) {
    const existing = layout.tabs.find((tab) => tab.kind === kind.id);
    if (existing !== undefined) return { layout: activate(layout, existing.id), tab: existing };
  }
  const tab: DockTab = { id: nextId(layout, kind), kind: kind.id, state };
  const closed = layout.closed.filter((id) => id !== kind.id);
  const base: DockLayout = closed.length === layout.closed.length ? layout : { ...layout, closed };
  const at = after === undefined ? -1 : base.tabs.findIndex((item) => item.id === after);
  const tabs =
    at < 0 ? [...base.tabs, tab] : [...base.tabs.slice(0, at + 1), tab, ...base.tabs.slice(at + 1)];
  return { layout: { ...base, tabs, activeId: tab.id }, tab };
}

export function activate(layout: DockLayout, tabId: string): DockLayout {
  if (layout.activeId === tabId) return layout;
  // One that stands among the terminals is brought forward there.
  if (!layout.tabs.some((tab) => tab.id === tabId && tab.out !== true)) return layout;
  return { ...layout, activeId: tabId };
}

/** The tab in front once this one is gone from the panel. */
function frontWithout(
  layout: DockLayout,
  tabId: string,
  kinds: readonly KindInfo[],
): string | null {
  if (activeTab(layout, kinds)?.id !== tabId) return layout.activeId;
  const visible = visibleTabs(layout, kinds);
  const at = visible.findIndex((item) => item.id === tabId);
  return (visible[at + 1] ?? visible[at - 1])?.id ?? null;
}

/** A tab leaves the panel for the terminals. It keeps all it holds. */
export function moveOut(layout: DockLayout, tabId: string, kinds: readonly KindInfo[]): DockLayout {
  const tab = layout.tabs.find((item) => item.id === tabId);
  if (tab === undefined || tab.out === true) return layout;
  return {
    ...layout,
    activeId: frontWithout(layout, tabId, kinds),
    tabs: layout.tabs.map((item) => (item === tab ? { ...item, out: true } : item)),
  };
}

/** A tab comes back from the terminals: last of the strip, and in front. */
export function moveIn(layout: DockLayout, tabId: string): DockLayout {
  const tab = layout.tabs.find((item) => item.id === tabId);
  if (tab?.out !== true) return layout;
  const { out: _, ...back } = tab;
  return {
    ...layout,
    activeId: tabId,
    tabs: [...layout.tabs.filter((item) => item !== tab), back],
  };
}

/**
 * Closes a tab. When it was in front, the tab that takes its place comes to
 * the front (the one before it when it was the last). A home tab that is
 * closed is remembered as closed, so it does not come back by itself.
 */
export function closeTab(
  layout: DockLayout,
  tabId: string,
  kinds: readonly KindInfo[],
): DockLayout {
  const tab = layout.tabs.find((item) => item.id === tabId);
  if (tab === undefined) return layout;
  const activeId = frontWithout(layout, tabId, kinds);
  const closed =
    isHome(tab, kinds) && !layout.closed.includes(tab.kind)
      ? [...layout.closed, tab.kind]
      : layout.closed;
  return { ...layout, tabs: layout.tabs.filter((item) => item.id !== tabId), activeId, closed };
}

/** Moves a tab to a place among the tabs that are shown (0 is the first). */
export function moveTab(
  layout: DockLayout,
  tabId: string,
  toIndex: number,
  kinds: readonly KindInfo[],
): DockLayout {
  const visible = visibleTabs(layout, kinds);
  const from = visible.findIndex((tab) => tab.id === tabId);
  if (from < 0) return layout;
  const to = Math.max(0, Math.min(visible.length - 1, toIndex));
  if (to === from) return layout;
  const moved = [...visible];
  const [tab] = moved.splice(from, 1);
  moved.splice(to, 0, tab as DockTab);
  // Tabs that cannot be shown now keep their slots; the shown ones fill the rest in the new order.
  let next = 0;
  const tabs = layout.tabs.map((item) =>
    visible.includes(item) ? (moved[next++] as DockTab) : item,
  );
  return { ...layout, tabs };
}

/** The tab after (or before) the one in front, around the ends. */
export function step(layout: DockLayout, kinds: readonly KindInfo[], delta: 1 | -1): DockLayout {
  const visible = visibleTabs(layout, kinds);
  const front = activeTab(layout, kinds);
  if (front === null || visible.length < 2) return layout;
  const at = visible.findIndex((tab) => tab.id === front.id);
  const next = visible[(at + delta + visible.length) % visible.length] as DockTab;
  return { ...layout, activeId: next.id };
}

/** Merges what a tab remembers. Returns the same layout when nothing changed. */
export function rememberInTab(
  layout: DockLayout,
  tabId: string,
  patch: Readonly<Record<string, unknown>>,
): DockLayout {
  const tab = layout.tabs.find((item) => item.id === tabId);
  if (tab === undefined) return layout;
  const keys = Object.keys(patch);
  if (keys.every((key) => Object.is(tab.state[key], patch[key]))) return layout;
  const state: Record<string, unknown> = { ...tab.state };
  for (const key of keys) {
    if (patch[key] === undefined) delete state[key];
    else state[key] = patch[key];
  }
  return {
    ...layout,
    tabs: layout.tabs.map((item) => (item.id === tabId ? { ...item, state } : item)),
  };
}

/**
 * Where a dragged tab lands: its place among the others, counted by how many
 * of their centers the pointer has passed. Measured against the other tabs
 * only, so tabs of different widths do not flicker back and forth.
 */
export function dropIndex(
  boxes: readonly { readonly left: number; readonly width: number }[],
  from: number,
  x: number,
): number {
  let index = 0;
  boxes.forEach((box, at) => {
    if (at !== from && x > box.left + box.width / 2) index++;
  });
  return index;
}
