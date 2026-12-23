import type { DockLayout } from '../../../shared/dock';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';
import type { PanelRequest } from '../code/workbench';
import { EMPTY_LAYOUT } from './model';

/**
 * The side panel of each thread seen in this window: loaded from the host the
 * first time a thread is shown, kept here, and saved a moment after every
 * change. Tab bodies are not mounted while hidden, so anything a tab must not
 * lose lives here or in its kind's own store, never in a component.
 */

export interface DockPersistence {
  load(threadId: string): Promise<DockLayout | null>;
  save(threadId: string, layout: DockLayout): Promise<void>;
}

const viaHost: DockPersistence = {
  load: (threadId) => host.call('dock.layout', { threadId }),
  save: (threadId, layout) => host.call('dock.saveLayout', { threadId, layout }),
};

let persistence: DockPersistence = viaHost;
/** How long a change waits for more before it is saved: one made just before a quit is kept. */
let saveDelay = 100;

/** For tests and pages without a host: where layouts are kept. Returns the undo. */
export function setDockPersistence(next: DockPersistence, delayMs = 0): () => void {
  const before = { persistence, saveDelay };
  persistence = next;
  saveDelay = delayMs;
  return () => {
    persistence = before.persistence;
    saveDelay = before.saveDelay;
  };
}

const layouts = createStore<ReadonlyMap<string, DockLayout>>(new Map());
const loading = new Map<string, Promise<DockLayout>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const saving = new Set<Promise<void>>();

function put(threadId: string, layout: DockLayout): void {
  layouts.set((previous) =>
    previous.get(threadId) === layout ? previous : new Map(previous).set(threadId, layout),
  );
}

/** The layout of a thread, from memory or from the host. A thread never seen gets an empty one. */
export function loadLayout(threadId: string): Promise<DockLayout> {
  const known = layouts.get().get(threadId);
  if (known !== undefined) return Promise.resolve(known);
  let pending = loading.get(threadId);
  if (pending === undefined) {
    pending = persistence
      .load(threadId)
      .catch((error: unknown) => {
        reportError('error', error);
        return null;
      })
      .then((stored) => {
        loading.delete(threadId);
        // A change made while it loaded wins over what was stored.
        const current = layouts.get().get(threadId);
        if (current !== undefined) return current;
        const layout = stored ?? EMPTY_LAYOUT;
        put(threadId, layout);
        return layout;
      });
    loading.set(threadId, pending);
  }
  return pending;
}

/** Undefined until the thread's layout arrived. */
export function getLayout(threadId: string): DockLayout | undefined {
  return layouts.get().get(threadId);
}

/** Undefined until the thread's layout arrived; asking starts the load. */
export function useLayout(threadId: string): DockLayout | undefined {
  const layout = useStore(layouts).get(threadId);
  if (layout === undefined) void loadLayout(threadId);
  return layout;
}

/** Every panel known now, a thread's or a project's. */
export function useLayouts(): ReadonlyMap<string, DockLayout> {
  return useStore(layouts);
}

function save(threadId: string): void {
  timers.delete(threadId);
  const layout = layouts.get().get(threadId);
  if (layout === undefined) return;
  const task: Promise<void> = persistence
    .save(threadId, layout)
    .catch((error: unknown) => reportError('error', error))
    .finally(() => saving.delete(task));
  saving.add(task);
}

/** Applies a change to a thread's layout (once it is loaded) and saves it a moment later. */
export function changeLayout(threadId: string, change: (layout: DockLayout) => DockLayout): void {
  const apply = (current: DockLayout): void => {
    const next = change(current);
    if (next === current) return;
    put(threadId, next);
    clearTimeout(timers.get(threadId));
    if (saveDelay <= 0) save(threadId);
    else
      timers.set(
        threadId,
        setTimeout(() => save(threadId), saveDelay),
      );
  };
  const known = layouts.get().get(threadId);
  if (known !== undefined) apply(known);
  else void loadLayout(threadId).then(() => apply(layouts.get().get(threadId) ?? EMPTY_LAYOUT));
}

/** Saves what is waiting, now. Resolves when every save answered. */
export async function flushLayouts(): Promise<void> {
  for (const [threadId, timer] of [...timers]) {
    clearTimeout(timer);
    save(threadId);
  }
  await Promise.all([...saving]);
}

/** Forgets what this window holds (tests). */
export function resetLayouts(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  loading.clear();
  layouts.set(new Map());
  requests.set(new Map());
  intentStore.set(new Map());
  taken.clear();
}

// ------------------------------------------------------------------ requests

const key = (threadId: string, tabId: string): string => `${threadId}\n${tabId}`;
const requests = createStore<ReadonlyMap<string, PanelRequest>>(new Map());

/** Hands a request to a tab; its body receives it as `request`. */
export function deliverRequest(threadId: string, tabId: string, request: PanelRequest): void {
  // A copy: the same request sent twice is still a new one to the tab.
  requests.set((previous) => new Map(previous).set(key(threadId, tabId), { ...request }));
}

export function useRequest(threadId: string, tabId: string): PanelRequest | null {
  return useStore(requests).get(key(threadId, tabId)) ?? null;
}

export function dropRequest(threadId: string, tabId: string): void {
  requests.set((previous) => {
    if (!previous.has(key(threadId, tabId))) return previous;
    const next = new Map(previous);
    next.delete(key(threadId, tabId));
    return next;
  });
}

// ------------------------------------------------------------------- intents

/**
 * Why a tab came to the front just now. `ask`: the person asked for it (a
 * press on it, the `+` menu, a request) — a tab that costs something to
 * start (a shell, a page) starts only with this, never because a layout came
 * back from storage. `focus`: the keyboard moved to it, so its body takes
 * the focus and starts nothing. `show`: it came by itself (the preview of a
 * turn): it starts as asked, but nothing in it takes the keyboard.
 */
export type Intent = 'ask' | 'focus' | 'show';

interface Given {
  readonly intent: Intent;
  readonly seq: number;
}

/** Observable, so a tab already in front hears an intent given to it. */
export const intentStore = createStore<ReadonlyMap<string, Given>>(new Map());
const taken = new Map<string, number>();
let intentSeq = 0;

export function giveIntent(threadId: string, tabId: string, intent: Intent = 'ask'): void {
  intentSeq += 1;
  const given: Given = { intent, seq: intentSeq };
  intentStore.set((previous) => new Map(previous).set(key(threadId, tabId), given));
}

/** The intent, once: asking again returns null. */
export function takeIntent(threadId: string, tabId: string): Intent | null {
  const id = key(threadId, tabId);
  const given = intentStore.get().get(id);
  if (given === undefined || taken.get(id) === given.seq) return null;
  taken.set(id, given.seq);
  return given.intent;
}
