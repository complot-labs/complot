import { useEffect } from 'react';
import type { ExpoProject } from '../../../../shared/expo';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';
import { activeThread, isDesk, panel, type ThreadContext } from '../../code/workbench';
import { loadLayout } from '../store';

/**
 * Which folders hold an Expo app, and what the Device tab did by itself in
 * each project. The tab is a home tab only in such a folder, and only until
 * the person closes it there; it opens by itself once per project, the first
 * time a thread of it is on screen. Elsewhere it leaves no trace: it is only
 * in the panel's `+` menu.
 */

/** Per folder: its Expo app, or null when it has none. Absent: not asked yet. */
const found = createStore<ReadonlyMap<string, ExpoProject | null>>(new Map());
/** Per project: opened once by itself, or closed by the person. Absent: not asked yet. */
const seen = createStore<ReadonlyMap<string, 'opened' | 'closed' | null>>(new Map());
const asking = new Map<string, Promise<ExpoProject | null>>();

/** What a project is known by: its id, else its folder. */
export function projectKey(context: ThreadContext): string | null {
  return context.projectId ?? context.cwd;
}

/** Looks at a folder (again with `fresh`, after something was installed in it). */
export function detect(cwd: string, fresh = false): Promise<ExpoProject | null> {
  const known = found.get();
  if (!fresh && known.has(cwd)) return Promise.resolve(known.get(cwd) ?? null);
  const pending = asking.get(cwd);
  if (pending !== undefined && !fresh) return pending;
  const ask = host
    .call('device.detect', { cwd })
    .catch((error: unknown) => {
      reportError('error', error);
      return null;
    })
    .then((project) => {
      asking.delete(cwd);
      const previous = found.get().get(cwd);
      if (previous === undefined || JSON.stringify(previous) !== JSON.stringify(project)) {
        found.set((map) => new Map(map).set(cwd, project));
      }
      return project;
    });
  asking.set(cwd, ask);
  return ask;
}

/** The folder's Expo app: undefined while it is being looked at, null when there is none. */
export function useProject(cwd: string | null): ExpoProject | null | undefined {
  const map = useStore(found);
  useEffect(() => {
    if (cwd !== null) void detect(cwd);
  }, [cwd]);
  return cwd === null ? undefined : map.get(cwd);
}

async function seenOf(key: string): Promise<'opened' | 'closed' | null> {
  const known = seen.get();
  if (known.has(key)) return known.get(key) ?? null;
  const state = await host.call('device.seen', { project: key }).catch(() => null);
  seen.set((map) => new Map(map).set(key, state));
  return state;
}

function markSeen(key: string, state: 'opened' | 'closed'): void {
  seen.set((map) => new Map(map).set(key, state));
  host.call('device.markSeen', { project: key, state }).catch((error: unknown) => {
    reportError('error', error);
  });
}

/** Per project: the phones the person last picked there, null before any. Absent: not asked yet. */
const phones = createStore<ReadonlyMap<string, readonly string[] | null>>(new Map());
const askingPhones = new Set<string>();

/**
 * The phones a project draws, one or two, as the person last picked them there: undefined while
 * they are being asked, null before any pick.
 */
export function useProjectPhones(context: ThreadContext): readonly string[] | null | undefined {
  const map = useStore(phones);
  const key = projectKey(context);
  useEffect(() => {
    if (key === null || phones.get().has(key) || askingPhones.has(key)) return;
    askingPhones.add(key);
    host
      .call('device.phones', { project: key })
      .catch(() => null)
      .then((models) => {
        askingPhones.delete(key);
        if (!phones.get().has(key)) phones.set((next) => new Map(next).set(key, models));
      });
  }, [key]);
  return key === null ? null : map.get(key);
}

/** The person picked phones: the project draws them from now on, wherever its app is shown. */
export function pickPhones(context: ThreadContext, models: readonly string[]): void {
  const key = projectKey(context);
  if (key === null) return;
  phones.set((map) => new Map(map).set(key, models));
  host.call('device.setPhones', { project: key, models }).catch((error: unknown) => {
    reportError('error', error);
  });
}

/** The tab opens by itself in this thread: its folder is an app the person did not close it in. */
export function isHome(context: ThreadContext): boolean {
  if (context.cwd === null) return false;
  const key = projectKey(context);
  return found.get().get(context.cwd) != null && key !== null && seen.get().get(key) !== 'closed';
}

/** Whether the person closed the tab in this project, once that is known. */
export async function isClosedIn(context: ThreadContext): Promise<boolean> {
  const key = projectKey(context);
  return key !== null && (await seenOf(key)) === 'closed';
}

/** The person asked for the tab in this project: it is there again as if never closed. */
export function openIn(context: ThreadContext): void {
  const key = projectKey(context);
  if (key !== null && seen.get().get(key) !== 'opened') markSeen(key, 'opened');
}

/** The person closed the tab in this project: it does not come back there by itself. */
export function closedIn(context: ThreadContext): void {
  const key = projectKey(context);
  if (key === null || context.cwd === null || found.get().get(context.cwd) == null) return;
  markSeen(key, 'closed');
}

/**
 * Follows the thread on screen: looks at its folder, and the first time a
 * project that is an app comes on screen, opens the panel on its Device tab.
 * `changed` runs whenever an answer the kind gives may have changed.
 */
export function followProjects(changed: () => void): () => void {
  let last = '';
  const look = async (context: ThreadContext): Promise<void> => {
    const cwd = context.cwd;
    const key = projectKey(context);
    if (cwd === null || key === null) return;
    const project = await detect(cwd);
    if (project === null) return;
    const state = await seenOf(key);
    // Beside a project's terminals nothing opens because the project came on screen: its phones
    // show when its server answers.
    if (state !== null || isDesk(context)) return;
    markSeen(key, 'opened');
    // The thread's own panel state is applied first, so it does not close what opens here.
    await loadLayout(context.threadId);
    const now = activeThread.get();
    if (now?.threadId !== context.threadId || now.cwd !== cwd) return;
    panel.open({ kind: 'device' });
  };
  const onThread = (): void => {
    const context = activeThread.get();
    const id = context === null ? '' : `${context.threadId}\n${context.cwd ?? ''}`;
    if (id === last) return;
    last = id;
    if (context !== null) {
      void look(context).catch((error: unknown) => reportError('error', error));
    }
  };
  const offThread = activeThread.subscribe(onThread);
  const offFound = found.subscribe(changed);
  const offSeen = seen.subscribe(changed);
  onThread();
  return () => {
    offThread();
    offFound();
    offSeen();
  };
}
