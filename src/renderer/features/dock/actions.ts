import type { DockLayout, DockTab } from '../../../shared/dock';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { getSetting, setSetting } from '../../lib/settings';
import { activeThread, type PanelRequest, panel, type ThreadContext } from '../code/workbench';
import { type DockKind, findKind, kindInfos, listKinds, type Route } from './kinds';
import {
  activate,
  activeTab,
  addTab,
  closeTab as closeInLayout,
  EMPTY_LAYOUT,
  moveTab,
  reconcile,
  rememberInTab,
  step,
  visibleTabs,
} from './model';
import {
  changeLayout,
  deliverRequest,
  dropRequest,
  getLayout,
  giveIntent,
  type Intent,
  loadLayout,
} from './store';

/**
 * What the tab system does: every way a tab opens, comes to the front, moves
 * or closes. Callable from anywhere (the strip, shortcuts, the palette, a
 * request through the seam); the panel does not have to be on screen.
 */

/** The thread's layout with its home tabs in place; undefined until it loaded. */
export function currentLayout(context: ThreadContext): DockLayout | undefined {
  const raw = getLayout(context.threadId);
  return raw === undefined ? undefined : reconcile(raw, kindInfos(listKinds(), context));
}

function edit(context: ThreadContext, change: (layout: DockLayout) => DockLayout): void {
  changeLayout(context.threadId, (raw) => change(reconcile(raw, kindInfos(listKinds(), context))));
}

export function openPanel(): void {
  if (!getSetting('workspace.panelOpen')) void setSetting('workspace.panelOpen', true);
}

/** Its layout with the panel open because the app opened it; as it was when it is open already. */
export function openedByItself(layout: DockLayout): DockLayout {
  return layout.open === true ? layout : { ...layout, open: true, byItself: true };
}

/** Its layout as the person leaves the panel: their choice from here on. */
function chosen(layout: DockLayout, open: boolean): DockLayout {
  if (layout.open === open) return layout;
  const { byItself: _, ...rest } = layout;
  return { ...rest, open };
}

/** Brings a tab to the front. */
export function showTab(
  context: ThreadContext,
  tabId: string,
  intent: Intent | null = 'ask',
): void {
  if (intent !== null) giveIntent(context.threadId, tabId, intent);
  edit(context, (layout) => activate(layout, tabId));
}

/** Opens a tab of a kind (or shows the one it has, for a kind with one tab) and brings it to the front. */
export function openTab(
  context: ThreadContext,
  kindId: string,
  state: Readonly<Record<string, unknown>> = {},
  options: { readonly after?: string; readonly intent?: Intent | null } = {},
): DockTab | null {
  const kinds = listKinds();
  const info = kindInfos(kinds, context).find((kind) => kind.id === kindId);
  const layout = currentLayout(context);
  if (info === undefined || !info.applies || layout === undefined) return null;
  const added = addTab(layout, info, state, options.after);
  const intent = options.intent === undefined ? 'ask' : options.intent;
  if (intent !== null) giveIntent(context.threadId, added.tab.id, intent);
  edit(context, () => added.layout);
  return added.tab;
}

/** Closes tabs, one by one: each kind is asked first, and says what would be lost. */
export async function closeTabs(context: ThreadContext, tabIds: readonly string[]): Promise<void> {
  for (const tabId of tabIds) {
    const kinds = listKinds();
    const tab = currentLayout(context)?.tabs.find((item) => item.id === tabId);
    if (tab === undefined) continue;
    const kind = findKind(kinds, tab.kind);
    try {
      if (kind?.extra?.beforeClose !== undefined) {
        // The kind asks by itself and names what would be lost (a command, unsaved edits).
        if (!(await kind.extra.beforeClose(tab, context))) return;
      }
    } catch (error) {
      reportError('error', error);
      return;
    }
    edit(context, (layout) => closeInLayout(layout, tabId, kindInfos(listKinds(), context)));
    dropRequest(context.threadId, tabId);
    try {
      kind?.extra?.afterClose?.(tab, context);
    } catch (error) {
      reportError('error', error);
    }
  }
}

export function closeTab(context: ThreadContext, tabId: string): Promise<void> {
  return closeTabs(context, [tabId]);
}

export function closeOtherTabs(context: ThreadContext, keepId: string): Promise<void> {
  const layout = currentLayout(context);
  if (layout === undefined) return Promise.resolve();
  const infos = kindInfos(listKinds(), context);
  return closeTabs(
    context,
    visibleTabs(layout, infos)
      .filter((tab) => tab.id !== keepId)
      .map((tab) => tab.id),
  );
}

export function moveTabTo(context: ThreadContext, tabId: string, index: number): void {
  edit(context, (layout) => moveTab(layout, tabId, index, kindInfos(listKinds(), context)));
}

/** The next (or previous) tab comes to the front and takes the focus. */
export function stepTabs(context: ThreadContext, delta: 1 | -1): void {
  const layout = currentLayout(context);
  if (layout === undefined) return;
  const next = step(layout, kindInfos(listKinds(), context), delta);
  if (next.activeId !== null && next !== layout) showTab(context, next.activeId, 'focus');
}

/** Keeps something for a tab (merged into its state). */
export function rememberTab(
  threadId: string,
  tabId: string,
  patch: Readonly<Record<string, unknown>>,
): void {
  changeLayout(threadId, (layout) => rememberInTab(layout, tabId, patch));
}

/** The tab in front of the thread on screen, when the panel knows it. */
export function frontTab(context: ThreadContext): DockTab | null {
  const layout = currentLayout(context);
  return layout === undefined ? null : activeTab(layout, kindInfos(listKinds(), context));
}

// ------------------------------------------------------------------ requests

function routeOf(
  kind: DockKind,
  request: PanelRequest,
  layout: DockLayout,
  context: ThreadContext,
): Route {
  const tabs = layout.tabs.filter((tab) => tab.kind === kind.seam.id);
  const chosen = kind.extra?.route?.(request, tabs, context);
  if (chosen != null) return chosen;
  const front = tabs.find((tab) => tab.id === layout.activeId) ?? tabs[0];
  return front === undefined ? { state: {} } : { tabId: front.id };
}

/**
 * The kind that answers a request for this thread. A kind nobody registered
 * (its lane is not here) that names a file is answered by the file viewer, so
 * asking for a file is never met with nothing.
 */
function kindFor(request: PanelRequest, context: ThreadContext): DockKind | undefined {
  const kinds = listKinds();
  const kind =
    findKind(kinds, request.kind) ??
    (typeof request.path === 'string' ? findKind(kinds, 'file') : undefined);
  if (kind === undefined) return undefined;
  if (kind.seam.when !== undefined && !kind.seam.when(context)) return undefined;
  return kind;
}

/** Whether the panel has a tab for a request: when not, the one who asked does what it did without a panel. */
export function canAnswer(request: PanelRequest, context: ThreadContext): boolean {
  return kindFor(request, context) !== undefined;
}

/** Answers `panel.open`: opens the panel, brings the right tab to the front and hands it the request. */
export async function answerRequest(request: PanelRequest, context: ThreadContext): Promise<void> {
  const kind = kindFor(request, context);
  if (kind === undefined) return;
  openPanel();
  await loadLayout(context.threadId);
  const layout = currentLayout(context);
  if (layout === undefined) return;
  const route = routeOf(kind, request, layout, context);
  let tabId: string;
  if ('tabId' in route) {
    tabId = route.tabId;
    const { remember } = route;
    // Through `edit`: a home tab nobody touched yet is only in the layout as it is drawn.
    if (remember !== undefined) edit(context, (now) => rememberInTab(now, tabId, remember));
    showTab(context, tabId, 'ask');
  } else {
    const tab = openTab(context, kind.seam.id, route.state);
    if (tab === null) return;
    tabId = tab.id;
  }
  deliverRequest(context.threadId, tabId, request);
}

/** Shows a kind for the thread on screen: the shortcut and palette entry of Files, Terminal and Browser. */
export function showKind(kindId: string): void {
  const context = activeThread.get();
  if (context === null) return;
  panel.open({ kind: kindId });
}

// -------------------------------------------------- open and width per thread

/**
 * A thread remembers whether its panel was open and how wide. The shell keeps
 * one open state and one width; this applies a thread's own when it comes on
 * screen and records what the person changes while it is there. A thread seen
 * for the first time takes the panel as the person has it, and remembers that:
 * one that opened by itself in the thread before (a preview) stays with that one.
 */
export function followThreads(): () => void {
  let current: string | null = activeThread.get()?.threadId ?? null;

  const apply = (threadId: string): void => {
    void loadLayout(threadId).then((layout) => {
      if (current !== threadId || getSetting('workspace.section') !== 'code') return;
      const open = layout.open ?? getSetting('workspace.panelOpen');
      const width = layout.width ?? getSetting('workspace.panelWidth');
      if (open !== getSetting('workspace.panelOpen')) void setSetting('workspace.panelOpen', open);
      if (width !== getSetting('workspace.panelWidth')) {
        void setSetting('workspace.panelWidth', width);
      }
      // Seen for the first time, it takes the panel as it is and keeps it: closing
      // the panel in another thread later must not close it here.
      if (layout.open === null || layout.width === null) {
        changeLayout(threadId, (now) => ({
          ...now,
          open: now.open ?? open,
          width: now.width ?? width,
        }));
      }
    });
  };

  const offThread = activeThread.subscribe(() => {
    const next = activeThread.get()?.threadId ?? null;
    if (next === current) return;
    const left = current === null ? undefined : getLayout(current);
    current = next;
    if (left?.byItself === true && getSetting('workspace.panelOpen')) {
      void setSetting('workspace.panelOpen', false);
    }
    if (next !== null) apply(next);
  });

  const offSettings = host.on('settings.changed', (change) => {
    const threadId = current;
    if (threadId === null) return;
    if (change.key === 'workspace.section') {
      if (change.value === 'code') apply(threadId);
      return;
    }
    if (getSetting('workspace.section') !== 'code') return;
    if (change.key === 'workspace.panelOpen') {
      const open = change.value;
      changeLayout(threadId, (layout) => chosen(layout, open));
    } else if (change.key === 'workspace.panelWidth') {
      const width = change.value;
      changeLayout(threadId, (layout) => (layout.width === width ? layout : { ...layout, width }));
    }
  });

  if (current !== null) apply(current);
  return () => {
    offThread();
    offSettings();
  };
}

export { EMPTY_LAYOUT };
