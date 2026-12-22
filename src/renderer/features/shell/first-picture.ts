import { useLayoutEffect, useSyncExternalStore } from 'react';
import { onWindowVisibility } from '../../lib/visibility';

/**
 * The window is shown with the screen the person left drawn whole: the
 * sidebar's lists, the open thread with its conversation, the composer. What
 * is still on its way when the first frame is ready holds the showing back
 * (`useHoldFirstPicture`), up to a limit the app keeps (`App`); nothing is
 * drawn empty in front of the person and filled a moment later. Once the
 * window is on screen, what was left for later (the other section) is made
 * ready while the window rests (`afterFirstPicture`).
 */

let holds = 0;
let shown = false;
const released = new Set<() => void>();
const shownListeners = new Set<() => void>();

onWindowVisibility((visibility) => {
  if (visibility !== 'visible' || shown) return;
  shown = true;
  for (const listener of [...shownListeners]) listener();
});

/** While `waiting` is true, before the window first shows, the window waits for this part. */
export function useHoldFirstPicture(waiting: boolean): void {
  useLayoutEffect(() => {
    if (!waiting || shown) return;
    holds++;
    return () => {
      holds--;
      if (holds === 0) for (const listener of [...released]) listener();
    };
  }, [waiting]);
}

/** A Suspense boundary's fallback on the way in: the window waits while its part is fetched. */
export function FirstPictureHold(): null {
  useHoldFirstPicture(true);
  return null;
}

/** Some part of the first picture is still on its way. */
export function firstPictureHeld(): boolean {
  return holds > 0;
}

/** Everything the first picture waited for is here: from now on the page is drawn (`base.css`). */
export function drawFirstPicture(): void {
  document.documentElement.removeAttribute('data-launching');
}

/** Called each time the last part that held the first picture lets go. */
export function onFirstPictureFree(listener: () => void): () => void {
  released.add(listener);
  return () => released.delete(listener);
}

function subscribeShown(listener: () => void): () => void {
  shownListeners.add(listener);
  return () => shownListeners.delete(listener);
}

/** The window has shown its first picture. */
export function useFirstPictureShown(): boolean {
  return useSyncExternalStore(subscribeShown, () => shown);
}

/** How long a task left for after the first picture waits for the window to rest, at most. */
const REST_WITHIN_MS = 2000;

/**
 * Runs `task` once the window has shown its first picture and is at rest. Returns the undo
 * (the task then never runs).
 */
export function afterFirstPicture(task: () => void): () => void {
  let idle: number | undefined;
  let cancelled = false;
  const run = (): void => {
    if (cancelled || idle !== undefined) return;
    idle = window.requestIdleCallback(task, { timeout: REST_WITHIN_MS });
  };
  const stop = shown ? undefined : subscribeShown(run);
  if (shown) run();
  return () => {
    cancelled = true;
    stop?.();
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}
