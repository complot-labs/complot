/**
 * One clock for everything in the thread that counts seconds (the running
 * row, the status line). It ticks once a second on the window's pace, so a
 * second changes in the same picture as the working indicator; only while
 * something is counting and the window is seen; and it catches up at once
 * when the window comes back.
 */
import { useSyncExternalStore } from 'react';
import { every } from '../../lib/pacer';
import { onWindowVisibility } from '../../lib/visibility';

const SECOND = 1000;
const listeners = new Set<() => void>();
let now = Date.now();
let stop: (() => void) | undefined;
let stopVisibility: (() => void) | undefined;

function tick(): void {
  now = Date.now();
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    tick();
    // A clock tells the time: it goes on under reduced motion and in the background.
    stop = every(SECOND, tick, { motion: false });
    stopVisibility = onWindowVisibility((visibility) => {
      if (visibility === 'visible') tick();
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stop?.();
      stop = undefined;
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
  return active && stop === undefined ? Date.now() : value;
}
