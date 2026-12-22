import type { ComponentType } from 'react';
import { deskPanelId } from '../../../shared/desk';
import type { Attachment } from '../../../shared/sessions';
import { createStore, useStore } from '../../lib/store';
import type { IconName } from '../../ui/Icon';

/**
 * The seam between the Code section's screens and what is mounted around
 * them: the git action in the header, the tabs of the side panel, anything that
 * adds to the message being written. The thread screen and the Terminals view
 * fill it; the rest only reads it. Nothing here knows how a thread or a panel
 * is stored.
 *
 * Extend it by adding; names in use are never changed.
 */

/**
 * The thread on screen and where it works; in the Terminals view, the project of the terminal
 * with the keys, under the id its side panel is kept by (`isDesk` tells the two apart).
 */
export interface ThreadContext {
  readonly threadId: string;
  /** The folder the thread works in. Null while its workspace is being prepared. */
  readonly cwd: string | null;
  readonly projectId: string | null;
  /** Whether `cwd` is inside a git repository. Git controls do not exist when it is not. */
  readonly repository: boolean;
}

const DESK = deskPanelId('');

/** A project in the Terminals view, not a thread: nothing that needs a conversation applies to it. */
export const isDesk = (context: ThreadContext): boolean => isDeskPanel(context.threadId);

/** The same, from the id a side panel is kept by. */
export const isDeskPanel = (threadId: string): boolean => threadId.startsWith(DESK);

/** Each view keeps its own; what is read is the one of the view of Code on screen. */
const ofChat = createStore<ThreadContext | null>(null);
const ofDesk = createStore<ThreadContext | null>(null);
const active = createStore<ThreadContext | null>(null);
let desk = false;
const sync = (): void => active.set((desk ? ofDesk : ofChat).get());

/** Null when no thread (in Terminals, no project) is on screen. */
export const activeThread = {
  get: active.get,
  /** Set by the thread screen. */
  set: (next: ThreadContext | null): void => {
    ofChat.set(next);
    sync();
  },
  /** Set by the Terminals view: the project of the terminal with the keys. */
  setDesk: (next: ThreadContext | null): void => {
    ofDesk.set(next);
    sync();
  },
  /** Which view of Code is on screen (`views.ts` says so); behind Agents, the one it was left on. */
  onDesk: (on: boolean): void => {
    desk = on;
    sync();
  },
  subscribe: active.subscribe,
};

export function useActiveThread(): ThreadContext | null {
  return useStore(active);
}

// ------------------------------------------------------------ add to message

/** The message being written in a thread: what "Add to message" reaches. */
export interface MessageTarget {
  /** Adds a chip: a file, a picture, or selected lines with an optional note. */
  add(attachment: Attachment): void;
  /** Inserts text at the caret, as if typed. */
  insertText(text: string): void;
  /** What adding to it is called, when it is not a message ("Add to the terminal"). */
  readonly words?: () => { readonly add: string };
  /** Sends a message as the person, at once (it queues while a turn runs). */
  send(text: string): void;
  focus(): void;
}

const targetMap = createStore<ReadonlyMap<string, MessageTarget>>(new Map());

/** Called by the thread screen for the composer it mounts. Returns the undo. */
export function registerMessageTarget(threadId: string, target: MessageTarget): () => void {
  targetMap.set((all) => new Map(all).set(threadId, target));
  return () => {
    if (targetMap.get().get(threadId) !== target) return;
    targetMap.set((all) => {
      const next = new Map(all);
      next.delete(threadId);
      return next;
    });
  };
}

/** Null when that thread has no composer on screen. */
export function messageTarget(threadId: string): MessageTarget | null {
  return targetMap.get().get(threadId) ?? null;
}

/** The same, followed: in the Terminals view it comes and goes with the terminal that has the keys. */
export function useMessageTarget(threadId: string): MessageTarget | null {
  return useStore(targetMap).get(threadId) ?? null;
}

// ------------------------------------------------------- a sub-agent's view

const subagentViews = new Map<string, (id: string) => void>();

/**
 * Called by the thread screen: how it shows one of its sub-agents, by the id of the call that
 * started it. Returns the undo.
 */
export function registerSubagentView(threadId: string, open: (id: string) => void): () => void {
  subagentViews.set(threadId, open);
  return () => {
    if (subagentViews.get(threadId) === open) subagentViews.delete(threadId);
  };
}

/** Shows a sub-agent of a thread. False when that thread is not on screen to show it. */
export function openSubagent(threadId: string, id: string): boolean {
  const open = subagentViews.get(threadId);
  if (open === undefined) return false;
  open(id);
  return true;
}

// --------------------------------------------------------------- the header

/** Something mounted in the thread header, right of the title. */
export interface HeaderItem {
  readonly id: string;
  /** Lower comes first. */
  readonly order: number;
  /** Renders nothing when it does not apply to this thread. */
  readonly Component: ComponentType<{ context: ThreadContext }>;
}

const headerItems = createStore<readonly HeaderItem[]>([]);

export function registerHeaderItem(item: HeaderItem): () => void {
  headerItems.set((items) =>
    [...items.filter((other) => other.id !== item.id), item].sort((a, b) => a.order - b.order),
  );
  return () => headerItems.set((items) => items.filter((other) => other !== item));
}

export function useHeaderItems(): readonly HeaderItem[] {
  return useStore(headerItems);
}

export function listHeaderItems(): readonly HeaderItem[] {
  return headerItems.get();
}

// ----------------------------------------------------------- the side panel

/**
 * A request to show something in the side panel. Known kinds:
 * `changes` ({ scope?: 'turn' | 'uncommitted' | 'branch', turnId?, path? }),
 * `file` ({ path, line?, column? }), `browser` ({ url? }),
 * `terminal` ({ sessionId? }), `pull-request`.
 */
export interface PanelRequest {
  readonly kind: string;
  readonly [detail: string]: unknown;
}

/** A kind of tab the side panel can show for a thread. */
export interface PanelTabKind {
  /** Also the `kind` of the requests it answers. */
  readonly id: string;
  /** Read while rendering, so it follows the language. */
  readonly title: () => string;
  readonly icon: IconName;
  /** Lower comes first. */
  readonly order: number;
  /** Absent means always. A kind that does not apply to a thread is not offered. */
  readonly when?: (context: ThreadContext) => boolean;
  /**
   * `active` is false while another tab is in front: render nothing costly then.
   * `request` is the latest request addressed to this kind, or null.
   */
  readonly Component: ComponentType<{
    context: ThreadContext;
    active: boolean;
    request: PanelRequest | null;
  }>;
}

const panelTabs = createStore<readonly PanelTabKind[]>([]);

export function registerPanelTab(kind: PanelTabKind): () => void {
  panelTabs.set((kinds) =>
    [...kinds.filter((other) => other.id !== kind.id), kind].sort((a, b) => a.order - b.order),
  );
  return () => panelTabs.set((kinds) => kinds.filter((other) => other !== kind));
}

export function usePanelTabs(): readonly PanelTabKind[] {
  return useStore(panelTabs);
}

export function listPanelTabs(): readonly PanelTabKind[] {
  return panelTabs.get();
}

/** Answers `false` when it has nothing to show for the request; anything else counts as answered. */
type PanelListener = (request: PanelRequest, context: ThreadContext) => boolean | void;
const panelListeners = new Set<PanelListener>();

/** The side panel: anything may ask it to show something for the thread on screen. */
export const panel = {
  /**
   * Returns false when there is no thread on screen, no panel to answer, or none that shows this.
   * `of`: whose panel, for one who knows (a tab that stands among the terminals of several
   * projects).
   */
  open(request: PanelRequest, of?: ThreadContext): boolean {
    const context = of ?? active.get();
    if (context === null || panelListeners.size === 0) return false;
    let answered = false;
    for (const listener of [...panelListeners]) {
      if (listener(request, context) !== false) answered = true;
    }
    return answered;
  },
  /** Called by the side panel's tab system. Returns the undo. */
  onOpen(listener: PanelListener): () => void {
    panelListeners.add(listener);
    return () => panelListeners.delete(listener);
  },
};

// ------------------------------------------------------- changes of a turn

/** The file changes of one turn, as the two git snapshots around it. */
export interface TurnSnapshots {
  readonly turnId: string;
  /** Taken before the turn started. */
  readonly before: string;
  /** Taken when it ended. Null while it runs: compare with the working tree as it is now. */
  readonly after: string | null;
  /** The undo that took the turn's changes back, while it holds. */
  readonly undone?: string | null;
}

/** Whoever records snapshots per turn (the thread screen's host side) answers through this. */
export interface TurnSnapshotsSource {
  /** Oldest first. Empty when the thread's folder is not a repository. */
  list(threadId: string): Promise<readonly TurnSnapshots[]>;
  /** Tells when a thread's list changed. Returns the undo. */
  subscribe(listener: (threadId: string) => void): () => void;
  /** The list as last read, without waiting; null when it was never read. */
  known?(threadId: string): readonly TurnSnapshots[] | null;
}

let snapshotsSource: TurnSnapshotsSource | null = null;

export function registerTurnSnapshots(source: TurnSnapshotsSource): () => void {
  snapshotsSource = source;
  return () => {
    if (snapshotsSource === source) snapshotsSource = null;
  };
}

/** Null when nothing records them: "changes of this turn" then does not exist. */
export function turnSnapshots(): TurnSnapshotsSource | null {
  return snapshotsSource;
}

// ------------------------------------------------ the panel filling the area

/**
 * Threads whose side panel takes the whole thread's area (a terminal at full size): the
 * conversation is hidden, not unmounted. Kept while the app runs, never across restarts.
 */
const fills = createStore<ReadonlySet<string>>(new Set());

export const panelFill = {
  has: (threadId: string): boolean => fills.get().has(threadId),
  set(threadId: string, on: boolean): void {
    if (fills.get().has(threadId) === on) return;
    fills.set((previous) => {
      const next = new Set(previous);
      if (on) next.add(threadId);
      else next.delete(threadId);
      return next;
    });
  },
};

export function usePanelFill(threadId: string | null): boolean {
  const set = useStore(fills);
  return threadId !== null && set.has(threadId);
}

// ------------------------------------------------- the side panel's body

/**
 * The body of the side panel: the tab system that shows the registered kinds
 * and answers `panel.open`. The thread screen mounts it inside the shell's
 * side-panel frame and builds no tab strip of its own. With none registered
 * the panel and its toggle do not exist.
 */
export type PanelHost = ComponentType<{ context: ThreadContext }>;

const panelHost = createStore<PanelHost | null>(null);

export function registerPanelHost(host: PanelHost): () => void {
  // Wrapped: a store would call a bare function as an updater.
  panelHost.set(() => host);
  return () => panelHost.set((current: PanelHost | null) => (current === host ? null : current));
}

export function usePanelHost(): PanelHost | null {
  return useStore(panelHost);
}

export function getPanelHost(): PanelHost | null {
  return panelHost.get();
}
