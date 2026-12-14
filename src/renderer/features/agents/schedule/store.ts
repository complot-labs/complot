/**
 * The schedule across every agent: one call to the host for the week from
 * today, kept current by the host's events. Read once for the sidebar's entry
 * and the roster's "Next" line, so opening the screen draws what is already
 * here. While the window is hidden nothing is read; what changed meanwhile is
 * read once when it shows again.
 */
import { useEffect } from 'react';
import type { RoutineRun, ScheduleView } from '../../../../shared/agents';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';
import { onWindowVisibility } from '../../../lib/visibility';
import { agentsStore } from '../store';
import { dayStartOf } from './model';

export interface ScheduleState {
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly error: string | null;
  readonly view: ScheduleView | null;
}

/** The days one read covers: the week strip. */
export const WEEK_DAYS = 7;
/** Events come in bursts (a run starts, its routine changes): one read after the last. */
const SETTLE_MS = 150;

export const scheduleStore = createStore<ScheduleState>({
  phase: 'idle',
  error: null,
  view: null,
});

/** The schedule screen is on screen in place of the agent's room. */
export const scheduleOpen = createStore<boolean>(false);

let wired = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let stale = false;
let reading = 0;

const hidden = (): boolean => document.documentElement.dataset.window === 'hidden';

/** Reads the week again. Returns when it is read (for a measurement). */
export function readSchedule(): Promise<void> {
  const round = ++reading;
  scheduleStore.set((before) => ({
    ...before,
    phase: before.phase === 'ready' ? 'ready' : 'loading',
  }));
  return host.call('agents.schedule', { from: dayStartOf(Date.now()), days: WEEK_DAYS }).then(
    (view) => {
      if (round === reading) scheduleStore.set({ phase: 'ready', error: null, view });
    },
    (error: unknown) => {
      if (round !== reading) return;
      scheduleStore.set((before) => ({
        ...before,
        phase: before.view === null ? 'error' : 'ready',
        error: error instanceof Error ? error.message : String(error),
      }));
    },
  );
}

function later(): void {
  if (hidden()) {
    stale = true;
    return;
  }
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void readSchedule();
  }, SETTLE_MS);
}

/** A run started or ended: Now changes at once, the rest is read again after. */
function applyRun(run: RoutineRun): void {
  scheduleStore.set((before) => {
    if (before.view === null) return before;
    const rest = before.view.running.filter((entry) => entry.id !== run.id);
    const running = run.outcome === 'running' ? [...rest, run] : rest;
    return { ...before, view: { ...before.view, running } };
  });
  later();
}

function wire(): void {
  if (wired) return;
  wired = true;
  host.on('agents.routineChanged', later);
  host.on('agents.routineRemoved', later);
  host.on('agents.runChanged', applyRun);
  host.on('agents.changed', later);
  host.on('agents.removed', later);
  onWindowVisibility((visibility) => {
    if (visibility !== 'visible' || !stale) return;
    stale = false;
    void readSchedule();
  });
  // Another agent or room on screen: the schedule gives the main area back.
  let { selectedId, roomId, chosenThread } = agentsStore.get();
  agentsStore.subscribe(() => {
    const now = agentsStore.get();
    if (now.selectedId === selectedId && now.roomId === roomId && now.chosenThread === chosenThread)
      return;
    ({ selectedId, roomId, chosenThread } = now);
    if (scheduleOpen.get()) scheduleOpen.set(false);
  });
  void readSchedule();
}

export function useSchedule(): ScheduleState {
  const state = useStore(scheduleStore);
  useEffect(wire, []);
  return state;
}

export function useScheduleOpen(): boolean {
  return useStore(scheduleOpen);
}

export function openSchedule(): void {
  wire();
  if (!scheduleOpen.get()) scheduleOpen.set(true);
  // Opened again: what it shows is read again, behind what is already drawn.
  void readSchedule();
}

export function closeSchedule(): void {
  if (scheduleOpen.get()) scheduleOpen.set(false);
}

export function toggleSchedule(): void {
  if (scheduleOpen.get()) closeSchedule();
  else openSchedule();
}
