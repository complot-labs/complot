/**
 * The seams the sections plug into, so notifications, the tray and the
 * palette can reach what they show without knowing how they store it.
 *
 *   - What is on screen: the Code section already publishes its thread
 *     (`activeThread` in `features/code/workbench.ts`); the Agents section
 *     calls `setVisibleAgent(agentId | null)` when an agent's conversation
 *     comes on or leaves the screen, and `setVisibleRoom(roomId | null)` for a room.
 *   - Opening: each section registers how it opens its own things
 *     (`registerOpener('thread', ({ threadId }) => openThread(threadId))`,
 *     `registerOpener('agent', ({ agentId, threadId }) => …)`,
 *     `registerOpener('newThread', ({ projectId }) => …)`). Until one does,
 *     opening shows the section and keeps the request for its opener.
 */
import type { NotifyTarget } from '../../../shared/notify';
import { createStore, useStore } from '../../lib/store';
import { activeThread, panel } from '../code/workbench';
import { shell } from '../shell';

// ------------------------------------------------------------ the agent on screen

const agentOnScreen = createStore<string | null>(null);

/** Called by the Agents section: the agent whose conversation is on screen, or null. */
export function setVisibleAgent(agentId: string | null): void {
  agentOnScreen.set(agentId);
}

export const visibleAgent = {
  get: agentOnScreen.get,
  subscribe: agentOnScreen.subscribe,
};

export function useVisibleAgent(): string | null {
  return useStore(agentOnScreen);
}

const roomOnScreen = createStore<string | null>(null);

/** Called by the Agents section: the room on screen, or null. Its members' answers are seen there. */
export function setVisibleRoom(roomId: string | null): void {
  roomOnScreen.set(roomId);
}

export const visibleRoom = {
  get: roomOnScreen.get,
  subscribe: roomOnScreen.subscribe,
};

const terminalsOnScreen = createStore<readonly string[]>([]);

/** Called by the Terminals view: the terminals of the page on screen. */
export function setVisibleTerminals(ids: readonly string[]): void {
  terminalsOnScreen.set((before) =>
    before.length === ids.length && before.every((id, at) => id === ids[at]) ? before : ids,
  );
}

export const visibleTerminals = {
  get: terminalsOnScreen.get,
  subscribe: terminalsOnScreen.subscribe,
};

// ---------------------------------------------------------------- opening

export type OpenRequest =
  | { readonly kind: 'thread'; readonly threadId: string }
  | { readonly kind: 'agent'; readonly agentId: string; readonly threadId: string | null }
  | { readonly kind: 'project'; readonly projectId: string }
  /** A new thread with the composer focused, in that project (or wherever the Code section starts one). */
  | { readonly kind: 'newThread'; readonly projectId: string | null }
  /** A terminal of the Terminals view. */
  | { readonly kind: 'desk'; readonly id: string };

type OpenerOf<K extends OpenRequest['kind']> = (request: Extract<OpenRequest, { kind: K }>) => void;

const openers: { [K in OpenRequest['kind']]?: OpenerOf<K> } = {};

/** A request no opener took yet, for the one that registers next (within a few seconds). */
let waiting: { readonly request: OpenRequest; readonly at: number } | null = null;
const WAIT_MS = 5000;

/** How a section opens its own things. Returns the undo. */
export function registerOpener<K extends OpenRequest['kind']>(
  kind: K,
  open: OpenerOf<K>,
): () => void {
  (openers as Record<string, unknown>)[kind] = open;
  if (waiting !== null && waiting.request.kind === kind && Date.now() - waiting.at < WAIT_MS) {
    const request = waiting.request as Extract<OpenRequest, { kind: K }>;
    waiting = null;
    open(request);
  }
  return () => {
    if ((openers as Record<string, unknown>)[kind] === open) delete openers[kind];
  };
}

const SECTION: Readonly<Record<OpenRequest['kind'], 'code' | 'agents'>> = {
  thread: 'code',
  project: 'code',
  newThread: 'code',
  desk: 'code',
  agent: 'agents',
};

/** Shows a thread, an agent or a project in its section. */
export function openThing(request: OpenRequest): void {
  shell.showSection(SECTION[request.kind]);
  const open = openers[request.kind] as OpenerOf<typeof request.kind> | undefined;
  if (open === undefined) {
    waiting = { request, at: Date.now() };
    return;
  }
  waiting = null;
  open(request as never);
}

/** Where a clicked notification or tray entry leads. */
export function openTarget(target: NotifyTarget): void {
  switch (target.kind) {
    case 'thread':
      openThing({ kind: 'thread', threadId: target.threadId });
      return;
    case 'agent':
      openThing({ kind: 'agent', agentId: target.agentId, threadId: target.threadId });
      return;
    case 'desk':
      openThing({ kind: 'desk', id: target.id });
      return;
    case 'pullRequest':
      openThing({ kind: 'thread', threadId: target.threadId });
      showPullRequest(target.threadId, target.number);
      return;
  }
}

/** The thread screen shows a pull request in its side panel once that thread is on screen. */
function showPullRequest(threadId: string, number: number): void {
  const request = { kind: 'pull-request', number };
  if (activeThread.get()?.threadId === threadId) {
    panel.open(request);
    return;
  }
  const since = Date.now();
  const off = activeThread.subscribe(() => {
    if (Date.now() - since > WAIT_MS) {
      off();
      return;
    }
    if (activeThread.get()?.threadId !== threadId) return;
    off();
    panel.open(request);
  });
}
