/**
 * One clock for everything in the thread that counts seconds (the running
 * row, the status line). It ticks once a second, only while something is
 * counting and the window is on screen, and catches up when the window returns.
 */
import { useSyncExternalStore } from 'react';
import { onWindowVisibility } from '../../lib/visibility';

const SECOND = 1000;
const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
let stopVisibility: (() => void) | undefined;

function tick(): void {
  now = Date.now();
  for (const listener of [...listeners]) listener();
}

function run(visible: boolean): void {
  if (visible && timer === undefined) {
    tick();
    timer = setInterval(tick, SECOND);
  } else if (!visible && timer !== undefined) {
    clearInterval(timer);
    timer = undefined;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    run(document.documentElement.dataset.window !== 'hidden');
    stopVisibility = onWindowVisibility((visibility) => run(visibility === 'visible'));
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      run(false);
      stopVisibility?.();
      stopVisibility = undefined;
    }
  };
}

const idle = (): (() => void) => () => undefined;
const read = (): number => now;

/** The current time, refreshed once a second while `active`. Inactive callers cost nothing. */
export function useSeconds(active: boolean): number {
  const value = useSyncExternalStore(active ? subscribe : idle, read);
  // The first reading of a newly active counter must not be a stale one.
  return active && timer === undefined ? Date.now() : value;
}
