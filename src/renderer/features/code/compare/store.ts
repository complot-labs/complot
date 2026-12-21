/**
 * Requests sent to several tools, as the window knows them: the groups that
 * are not over (mirrored from the host), the one on screen, and the tools
 * added to the new thread's request before it is sent.
 */
import type { RunGroup } from '../../../../shared/code-groups';
import type { ProviderId } from '../../../../shared/sessions';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';
import { view } from '../state';

export const groupsStore = createStore<ReadonlyMap<string, RunGroup>>(new Map());

export function useGroups(): ReadonlyMap<string, RunGroup> {
  return useStore(groupsStore);
}

/** A group as the host just told it: an open one is listed, one that is over leaves. */
export function putGroup(group: RunGroup): void {
  groupsStore.set((previous) => {
    const next = new Map(previous);
    if (group.settledAt === null) next.set(group.id, group);
    else next.delete(group.id);
    return next;
  });
  const shown = view.get();
  if (group.settledAt !== null && shown.kind === 'group' && shown.groupId === group.id) {
    view.set({ kind: 'new' });
  }
}

let following = false;
let loads = 0;

/** Starts mirroring the host's groups. Safe to call more than once. */
export function followGroups(): void {
  if (following) return;
  following = true;
  const load = (): void => {
    const run = ++loads;
    host.call('code.groups').then(
      (list) => {
        if (run !== loads) return;
        groupsStore.set(new Map(list.map((group) => [group.id, group])));
        // A group that is over while the window was away leaves the screen.
        const shown = view.get();
        if (shown.kind === 'group' && !list.some((group) => group.id === shown.groupId)) {
          view.set({ kind: 'new' });
        }
      },
      (error: unknown) => reportError('error', error),
    );
  };
  host.on('code.groupChanged', putGroup);
  host.onStatus((status) => {
    if (status === 'connected') load();
  });
  if (host.status === 'connected') load();
}

/** Shows a group's compare screen in the main area. */
export function openGroup(groupId: string): void {
  const shown = view.get();
  if (shown.kind === 'group' && shown.groupId === groupId) return;
  view.set({ kind: 'group', groupId });
}

/** Run id by thread id, for every open group: whose run a thread is. */
export function runsByThread(
  groups: ReadonlyMap<string, RunGroup>,
): ReadonlyMap<string, { readonly group: RunGroup; readonly runId: string }> {
  const out = new Map<string, { group: RunGroup; runId: string }>();
  for (const group of groups.values()) {
    for (const run of group.runs) {
      if (run.threadId !== null && !run.kept) out.set(run.threadId, { group, runId: run.id });
    }
  }
  return out;
}

// ------------------------------------------------ the new thread's request

/** A tool added to the request of the thread that has not started. */
export interface AddedRun {
  /** Its place in the list; never shown. */
  readonly key: string;
  readonly providerId: ProviderId;
  /** That tool's own control values, by its own ids. Never another tool's. */
  readonly values: Readonly<Record<string, string>>;
}

export const addedRuns = createStore<readonly AddedRun[]>([]);

export function useAddedRuns(): readonly AddedRun[] {
  return useStore(addedRuns);
}

let made = 0;

export function addRun(providerId: ProviderId, values: Readonly<Record<string, string>>): void {
  made += 1;
  addedRuns.set((list) => [...list, { key: `run-${made}`, providerId, values }]);
}

export function removeRun(key: string): void {
  addedRuns.set((list) => list.filter((run) => run.key !== key));
}

/** One control of one added run changed; the others keep their values. */
export function changeRun(key: string, controlId: string, value: string): void {
  addedRuns.set((list) =>
    list.map((run) =>
      run.key === key ? { ...run, values: { ...run.values, [controlId]: value } } : run,
    ),
  );
}

/** An added run moves to another tool: it takes that tool's own values, nothing of the one before. */
export function retoolRun(
  key: string,
  providerId: ProviderId,
  values: Readonly<Record<string, string>>,
): void {
  addedRuns.set((list) =>
    list.map((run) => (run.key === key ? { ...run, providerId, values } : run)),
  );
}

export function clearRuns(): void {
  if (addedRuns.get().length > 0) addedRuns.set([]);
}
