/**
 * The chief's plans and the threads of Code agents started, kept current by the host's events.
 * Nothing here polls.
 */
import { useSyncExternalStore } from 'react';
import type { CodeAccess, Goal, StartedInCode } from '../../../../shared/goals';
import { host } from '../../../lib/host';
import { createStore } from '../../../lib/store';

export interface GoalsState {
  readonly goals: Readonly<Record<string, Goal>>;
  /** By thread. */
  readonly started: Readonly<Record<string, StartedInCode>>;
  /** What each agent may do in Code, as far as it was read. */
  readonly access: Readonly<Record<string, CodeAccess>>;
}

export const goalsStore = createStore<GoalsState>({ goals: {}, started: {}, access: {} });

const patch = (change: Partial<GoalsState>): void => {
  goalsStore.set((before) => ({ ...before, ...change }));
};

let wired = false;

async function load(): Promise<void> {
  const [goals, started] = await Promise.all([
    host.call('goals.list').catch(() => null),
    host.call('goals.startedInCode').catch(() => null),
  ]);
  if (goals !== null) patch({ goals: Object.fromEntries(goals.map((goal) => [goal.id, goal])) });
  if (started !== null) {
    patch({ started: Object.fromEntries(started.map((work) => [work.threadId, work])) });
  }
}

/** Starts listening to the host and reads the plans. Safe to call from every mount. */
export function wireGoals(): void {
  if (wired) return;
  wired = true;
  host.on('goals.changed', keep);
  host.on('goals.removed', ({ id }) => {
    const { [id]: _gone, ...goals } = goalsStore.get().goals;
    patch({ goals });
  });
  host.on('goals.startedInCode', (work) =>
    patch({ started: { ...goalsStore.get().started, [work.threadId]: work } }),
  );
  host.on('goals.codeAccessChanged', (access) =>
    patch({ access: { ...goalsStore.get().access, [access.agentId]: access } }),
  );
  let was = host.status;
  host.onStatus((next) => {
    if (next === 'connected' && was !== 'connected') {
      patch({ access: {} });
      void load();
    }
    was = next;
  });
  void load();
}

/** A plan as a call answered it: ahead of the event that says the same. */
export function keep(goal: Goal): void {
  patch({ goals: { ...goalsStore.get().goals, [goal.id]: goal } });
}

export function useGoal(id: string): Goal | null {
  return useSyncExternalStore(goalsStore.subscribe, () => goalsStore.get().goals[id] ?? null);
}

export function useStarted(threadId: string | null): StartedInCode | null {
  return useSyncExternalStore(goalsStore.subscribe, () =>
    threadId === null ? null : (goalsStore.get().started[threadId] ?? null),
  );
}

const NONE: readonly Goal[] = [];
let runningOf: { of: GoalsState['goals']; thread: string; list: readonly Goal[] } | null = null;

/** The plans that run and were made in a conversation, oldest first. */
export function useRunningGoals(threadId: string | null): readonly Goal[] {
  return useSyncExternalStore(goalsStore.subscribe, () => {
    if (threadId === null) return NONE;
    const { goals } = goalsStore.get();
    if (runningOf?.of === goals && runningOf.thread === threadId) return runningOf.list;
    const list = Object.values(goals)
      .filter((goal) => goal.threadId === threadId && goal.state === 'running')
      .sort((a, b) => a.createdAt - b.createdAt);
    runningOf = { of: goals, thread: threadId, list: list.length === 0 ? NONE : list };
    return runningOf.list;
  });
}

/** Reads what an agent may do in Code, once. */
export function readAccess(agentId: string): void {
  if (goalsStore.get().access[agentId] !== undefined) return;
  void host
    .call('goals.codeAccess', { agentId })
    .then((access) => patch({ access: { ...goalsStore.get().access, [agentId]: access } }))
    .catch(() => undefined);
}

export function useAccess(agentId: string): CodeAccess | null {
  return useSyncExternalStore(goalsStore.subscribe, () => goalsStore.get().access[agentId] ?? null);
}

// ------------------------------------------------- plans that are on screen

const onScreen = createStore<ReadonlySet<string>>(new Set());

export function setOnScreen(goalId: string, shown: boolean): void {
  const now = onScreen.get();
  if (now.has(goalId) === shown) return;
  const next = new Set(now);
  if (shown) next.add(goalId);
  else next.delete(goalId);
  onScreen.set(next);
}

export function useOnScreen(goalId: string): boolean {
  return useSyncExternalStore(onScreen.subscribe, () => onScreen.get().has(goalId));
}
