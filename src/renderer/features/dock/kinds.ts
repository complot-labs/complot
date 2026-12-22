import type { ComponentType, ReactNode } from 'react';
import type { DockTab } from '../../../shared/dock';
import { createStore, useStore } from '../../lib/store';
import type { ShortcutId } from '../../registries/shortcuts';
import type { IconName } from '../../ui/Icon';
import {
  listPanelTabs,
  type PanelRequest,
  type PanelTabKind,
  registerPanelTab,
  type ThreadContext,
  usePanelTabs,
} from '../code/workbench';
import type { KindInfo } from './model';

/**
 * The kinds of tab the side panel shows. Every kind is registered through the
 * Code section's seam (`registerPanelTab`); a kind that opens several tabs,
 * guards its closing or names its tabs itself adds the extras below with
 * `registerDockKind`.
 */

/** A small state sign on a tab: something runs, is unsaved, ended well or badly, or is new and unseen. */
export type TabMark = 'busy' | 'dirty' | 'ok' | 'bad' | 'new' | null;

/** How a tab looks in the strip. */
export interface TabLook {
  readonly title: string;
  /**
   * The title is the name of what the tab holds now (a page) and changes by itself while the
   * person is in it. Such tabs share one width, so a name that changes moves none of the others.
   */
  readonly named?: boolean;
  readonly icon: IconName;
  /** A picture instead of the icon (a page's own icon). */
  readonly leading?: ReactNode;
  readonly mark?: TabMark;
  /** The whole name when the title is cut, or what the mark means. */
  readonly tip?: string;
}

export interface DockTabProps {
  readonly tab: DockTab;
  readonly context: ThreadContext;
  /** The latest request addressed to this tab, or null. A new object each time. */
  readonly request: PanelRequest | null;
  /** Keeps something for this tab across threads and restarts (merged into `tab.state`; JSON only). */
  readonly remember: (patch: Readonly<Record<string, unknown>>) => void;
}

/** Which tab answers a request: one that is open, or what a new one starts with. */
export type Route =
  | { readonly tabId: string; readonly remember?: Readonly<Record<string, unknown>> }
  | { readonly state: Readonly<Record<string, unknown>> };

export interface DockKindExtra {
  /** Several tabs of this kind can be open. Default: one. */
  readonly multiple?: boolean;
  /**
   * One tab opens by itself in every thread, until the person closes it. Default: true.
   * A function decides per thread (the Device tab: only in an app's folder); the kind
   * registers itself again when its answer changes, so every panel reads it anew.
   */
  readonly home?: boolean | ((context: ThreadContext) => boolean);
  /** Listed in the `+` menu. Default: true. */
  readonly addable?: boolean;
  /** The body of one tab. Mounted only while the tab is in front. */
  readonly Component: ComponentType<DockTabProps>;
  /** The tab's look in the strip; a hook, called for every tab of the kind whether in front or not. */
  readonly useLook?: (tab: DockTab, context: ThreadContext) => TabLook;
  /** Picks the tab for a request. Without it, a kind with one tab uses that tab. */
  readonly route?: (
    request: PanelRequest,
    tabs: readonly DockTab[],
    context: ThreadContext,
  ) => Route | null;
  /** Asked before a tab closes. False keeps it open. It must say what would be lost. */
  readonly beforeClose?: (tab: DockTab, context: ThreadContext) => Promise<boolean> | boolean;
  /** After a tab closed: let go of what it held (a shell, a page). */
  readonly afterClose?: (tab: DockTab, context: ThreadContext) => void;
  /** The shortcut that shows this kind; listed beside it in menus and tooltips. */
  readonly shortcut?: ShortcutId;
  /**
   * Its body shows a native view (a web page): nothing the app draws can go
   * over it, so the strip's tooltips go above the strip while it is in front.
   */
  readonly nativeView?: boolean;
}

export interface DockKind {
  readonly seam: PanelTabKind;
  readonly extra: DockKindExtra | null;
}

const extras = createStore<ReadonlyMap<string, DockKindExtra>>(new Map());

/**
 * Registers a kind with the seam and with the tab system's extras. `kind.Component`
 * may be omitted: the seam then gets a bridge that draws the kind's home tab.
 */
export function registerDockKind(
  kind: Omit<PanelTabKind, 'Component'>,
  extra: DockKindExtra,
  bridge: PanelTabKind['Component'],
): () => void {
  extras.set((previous) => new Map(previous).set(kind.id, extra));
  const offSeam = registerPanelTab({ ...kind, Component: bridge });
  return () => {
    offSeam();
    extras.set((previous) => {
      if (previous.get(kind.id) !== extra) return previous;
      const next = new Map(previous);
      next.delete(kind.id);
      return next;
    });
  };
}

function merge(
  seam: readonly PanelTabKind[],
  more: ReadonlyMap<string, DockKindExtra>,
): readonly DockKind[] {
  return seam.map((kind) => ({ seam: kind, extra: more.get(kind.id) ?? null }));
}

export function listKinds(): readonly DockKind[] {
  return merge(listPanelTabs(), extras.get());
}

let cache: { seam: unknown; more: unknown; kinds: readonly DockKind[] } | null = null;

export function useKinds(): readonly DockKind[] {
  const seam = usePanelTabs();
  const more = useStore(extras);
  if (cache === null || cache.seam !== seam || cache.more !== more) {
    cache = { seam, more, kinds: merge(seam, more) };
  }
  return cache.kinds;
}

export function findKind(kinds: readonly DockKind[], id: string): DockKind | undefined {
  return kinds.find((kind) => kind.seam.id === id);
}

/** What the tab model needs to know about each kind, for a thread. */
export function kindInfos(kinds: readonly DockKind[], context: ThreadContext): KindInfo[] {
  return kinds.map(({ seam, extra }) => ({
    id: seam.id,
    order: seam.order,
    home: typeof extra?.home === 'function' ? extra.home(context) : (extra?.home ?? true),
    multiple: extra?.multiple ?? false,
    applies: seam.when === undefined || seam.when(context),
  }));
}
