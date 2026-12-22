import type { DockLayout, DockTab } from '../../../../shared/dock';
import type { PreviewChange, PreviewTarget } from '../../../../shared/preview';
import { host } from '../../../lib/host';
import { getSetting } from '../../../lib/settings';
import {
  currentLayout,
  frontTab,
  openedByItself,
  openPanel,
  rememberTab,
  showTab,
} from '../../dock/actions';
import { readState } from '../../dock/browser/address';
import { forgetPage, liveUrl } from '../../dock/browser/pages';
import { keysOf } from '../../dock/keys';
import { addTab, type KindInfo } from '../../dock/model';
import { changeLayout, getLayout, giveIntent, loadLayout } from '../../dock/store';
import { activeThread, type ThreadContext } from '../workbench';
import { loadPreview, noteTarget, previewOf, setClosed, setMarked } from './store';
import { readPreviewTab } from './tab-state';

/**
 * How the preview reaches the side panel: one page tab per thread, used
 * again by every later turn, brought to the front when a turn ends with
 * something new, and never in a way that takes what the person is typing.
 */

/** What becomes of the preview's tab, by what happened and what the person is doing. */
export type ShowWay = 'front' | 'quiet' | 'none';

export interface ShowInput {
  readonly phase: PreviewChange['phase'];
  /** The turn made something new to see. */
  readonly news: boolean;
  /** The setting that shows previews by themselves. */
  readonly auto: boolean;
  /** The person closed the preview in this thread. */
  readonly closed: boolean;
  /** The person is typing in another tab of the panel (a terminal, a page's field). */
  readonly typing: boolean;
}

/**
 * The preview's rule: closed by the person or switched off, nothing comes by
 * itself; while a turn works, the tab may be there without coming forward;
 * at the end of a turn with something new it comes to the front, unless the
 * person is typing in another tab of the panel: then it only gets a mark.
 */
export function showWay(input: ShowInput): ShowWay {
  if (input.closed || !input.auto || !input.news) return 'none';
  if (input.phase === 'progress') return 'quiet';
  return input.typing ? 'quiet' : 'front';
}

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/**
 * Whether the person is typing in the side panel now: the keyboard is in a
 * field of the panel (a terminal's input, an address field), or it left the
 * app's own page for the live page in front of the panel (a page's field).
 * The message box is never in the panel: typing there lets the preview come.
 */
export function typingInPanel(doc: Document, frontIsLivePage: boolean): boolean {
  const active = doc.activeElement;
  const inPanel =
    active !== null &&
    (active.closest('.shell-panel') ?? active.closest('[data-dock-panel]')) !== null;
  if (inPanel && active.matches(EDITABLE)) return true;
  return frontIsLivePage && !doc.hasFocus();
}

/** The page tab kind, as the tab model needs it to add one. */
const PAGE_KIND: KindInfo = {
  id: 'browser',
  order: 40,
  home: true,
  multiple: true,
  applies: true,
};

/** The thread's preview tab in its layout. */
export function previewTabIn(layout: DockLayout): DockTab | null {
  return layout.tabs.find((tab) => readPreviewTab(tab.state).preview) ?? null;
}

/** An empty page tab ("New page" with nothing loaded) the preview may take over. */
function emptyPageTab(layout: DockLayout): DockTab | null {
  return (
    layout.tabs.find((tab) => {
      if (tab.kind !== 'browser') return false;
      const state = readState(tab.state);
      return state.url === null && state.tabId === null && !readPreviewTab(tab.state).preview;
    }) ?? null
  );
}

/** What the tab remembers for a target. */
function stateFor(target: PreviewTarget): Readonly<Record<string, unknown>> {
  return target.kind === 'start'
    ? {
        preview: true,
        url: undefined,
        title: undefined,
        previewStart: {
          root: target.root,
          name: target.name,
          script: target.script,
          command: target.command,
        },
      }
    : { preview: true, url: target.url, title: undefined, previewStart: undefined };
}

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};
const withoutHash = (url: string): string => url.replace(/[?#].*$/, '');

/**
 * The page the tab should show moved: another server, another port, another
 * page file. Within the same server the person's own page stays.
 */
export function moved(shown: string, target: PreviewTarget): boolean {
  if (target.kind === 'start') return false;
  if (target.kind === 'file') return withoutHash(shown) !== withoutHash(target.url);
  return originOf(shown) !== originOf(target.url);
}

/**
 * Makes the thread's preview tab hold the target, without bringing it to the
 * front: adds it (taking over an empty page tab first), follows a new address,
 * loads the page again when asked. Returns the tab.
 */
async function hold(threadId: string, target: PreviewTarget, reload: boolean): Promise<DockTab> {
  await loadLayout(threadId);
  const layout = getLayout(threadId) as DockLayout;
  const existing = previewTabIn(layout) ?? emptyPageTab(layout);
  if (existing === null) {
    const added: { tab: DockTab | null } = { tab: null };
    changeLayout(threadId, (now) => {
      const result = addTab(now, PAGE_KIND, stateFor(target));
      added.tab = result.tab;
      // Added quietly: the tab in front stays in front.
      return { ...result.layout, activeId: now.activeId };
    });
    return added.tab ?? { id: PAGE_KIND.id, kind: 'browser', state: stateFor(target) };
  }
  const page = readState(existing.state);
  const live = page.tabId === null ? null : liveUrl(page.tabId);
  if (target.kind === 'start') {
    // No server: the page that showed it goes, and the tab offers the one press.
    if (page.tabId !== null) {
      forgetPage(page.tabId);
      void host.call('browser.close', { tabId: page.tabId }).catch(() => undefined);
    }
    rememberTab(threadId, existing.id, { ...stateFor(target), tabId: undefined });
    return existing;
  }
  const shown = live ?? page.url;
  if (shown === null || shown === '' || moved(shown, target)) {
    rememberTab(threadId, existing.id, stateFor(target));
    // A page on screen goes to the new address itself; one not loaded opens there when shown.
    if (live !== null && page.tabId !== null) {
      void host
        .call('browser.navigate', { tabId: page.tabId, url: target.url })
        .catch(() => undefined);
    }
  } else {
    rememberTab(threadId, existing.id, { preview: true, previewStart: undefined });
    if (reload && live !== null && page.tabId !== null) {
      void host.call('browser.go', { tabId: page.tabId, action: 'reload' }).catch(() => undefined);
    }
  }
  return existing;
}

/** The front tab of the thread on screen is a page that is loaded. */
function frontIsLivePage(context: ThreadContext): boolean {
  const front = frontTab(context);
  if (front?.kind !== 'browser') return false;
  const { tabId } = readState(front.state);
  return tabId !== null && liveUrl(tabId) !== null;
}

/** The thread is the one on screen in Code. */
function onScreen(threadId: string): ThreadContext | null {
  const context = activeThread.get();
  return context?.threadId === threadId && getSetting('workspace.section') === 'code'
    ? context
    : null;
}

/** Brings the tab to the front: the panel opens; a thread not on screen finds it so. */
export function bringForward(threadId: string, tab: DockTab, byItself: boolean): void {
  const context = onScreen(threadId);
  setMarked(threadId, false);
  // One that stands among the terminals is where the person put it: it comes forward when asked.
  if (tab.out === true) {
    giveIntent(threadId, tab.id, 'show');
    if (!byItself && context !== null) showTab(context, tab.id, null);
    return;
  }
  if (context !== null) {
    if (byItself && !getSetting(keysOf(context).open)) changeLayout(threadId, openedByItself);
    openPanel(context);
    showTab(context, tab.id, 'show');
    return;
  }
  // Seen later: the panel is open on it, and its page loads when it is drawn.
  giveIntent(threadId, tab.id, 'show');
  changeLayout(threadId, (layout) => ({
    ...(byItself ? openedByItself(layout) : { ...layout, open: true }),
    activeId: tab.id,
  }));
}

/** Two changes for one thread that waited while the window was hidden, as one. */
export function mergeChanges(
  earlier: PreviewChange | undefined,
  later: PreviewChange,
): PreviewChange {
  if (earlier === undefined) return later;
  return {
    ...later,
    phase: earlier.phase === 'end' || later.phase === 'end' ? 'end' : 'progress',
    news: earlier.news || later.news,
    reload: earlier.reload || later.reload,
  };
}

/** What a change from the host does in this window. `hidden`: the window is not on screen. */
export async function applyChange(change: PreviewChange): Promise<void> {
  const { threadId, target } = change;
  await loadPreview(threadId);
  noteTarget(threadId, target, change.turnId);
  const preview = previewOf(threadId) ?? { closed: false };
  const context = onScreen(threadId);
  const way = showWay({
    phase: change.phase,
    news: change.news,
    auto: getSetting('dock.autoPreview'),
    closed: preview.closed,
    typing:
      context !== null &&
      typeof document !== 'undefined' &&
      typingInPanel(document, frontIsLivePage(context)),
  });
  if (way === 'none') {
    // Nothing comes forward; a preview tab that is open still follows its address.
    await loadLayout(threadId);
    const layout = getLayout(threadId);
    if (layout !== undefined && previewTabIn(layout) !== null) {
      await hold(threadId, target, change.reload);
    }
    return;
  }
  const tab = await hold(threadId, target, change.reload);
  if (way === 'quiet') {
    if (change.phase === 'end') setMarked(threadId, true);
    return;
  }
  bringForward(threadId, tab, true);
}

/** The person asked for the preview (the turn footer's "Preview"): it comes back and to the front. */
export async function revealPreview(threadId: string): Promise<void> {
  const preview = previewOf(threadId) ?? (await loadPreview(threadId));
  if (preview.target !== null) await showTarget(threadId, preview.target);
}

/** The person asked for this one: its tab comes back, holds it, and comes to the front. */
export async function showTarget(threadId: string, target: PreviewTarget): Promise<void> {
  const preview = previewOf(threadId) ?? (await loadPreview(threadId));
  if (preview.closed) setClosed(threadId, false);
  noteTarget(threadId, target, null);
  bringForward(threadId, await hold(threadId, target, false), false);
}

/** Whether the preview tab is in front of the panel the person sees now. */
export function previewInFront(context: ThreadContext): boolean {
  if (!getSetting(keysOf(context).open)) return false;
  const layout = currentLayout(context);
  const front = frontTab(context);
  return layout !== undefined && front !== null && previewTabIn(layout)?.id === front.id;
}
