/**
 * One timer for every small loop of the family that shows a new frame a few
 * times a second.
 *
 * A running CSS animation is sampled at the rate of the display even when its
 * keyframes are stepped, and on a fast display that costs several times what
 * the few frames it shows are worth. So these loops are not animations: a
 * timer calls each one on screen with the number of the frame to show.
 * Nothing is called, and no timer exists, while the window is hidden, under
 * reduced motion, or when no loop is on screen.
 */
import { onWindowVisibility } from '../../lib/visibility';
import { watchOnScreen } from './on-screen';

interface Loop {
  readonly show: (frame: number) => void;
  onScreen: boolean;
}

export interface Stepper {
  /**
   * Calls `show` with a growing frame number while `element` is on screen.
   * Frame 0 is the rest frame: it is shown again when motion is reduced.
   * Returns the stop function.
   */
  add(element: Element, show: (frame: number) => void): () => void;
  /** How many loops are stepped right now, and how many frames were shown so far. */
  stats(): { loops: number; ticks: number };
}

export function createStepper(frameMs: number): Stepper {
  const loops = new Map<Element, Loop>();
  let frame = 0;
  let ticks = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  let wired = false;
  let shown = true;
  let reduced = false;

  const live = (): number => {
    if (!shown || reduced) return 0;
    let count = 0;
    for (const loop of loops.values()) if (loop.onScreen) count++;
    return count;
  };

  const schedule = (): void => {
    if (timer !== undefined || live() === 0) return;
    const now = performance.now();
    // Keep the cadence; after a pause, start it again from now.
    due = due + frameMs < now ? now + frameMs : due + frameMs;
    timer = setTimeout(tick, due - now);
  };

  const tick = (): void => {
    timer = undefined;
    frame++;
    ticks++;
    for (const loop of loops.values()) if (loop.onScreen) loop.show(frame);
    schedule();
  };

  const halt = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const wire = (): void => {
    if (wired) return;
    wired = true;
    shown = document.documentElement.dataset.window !== 'hidden';
    onWindowVisibility((visibility) => {
      shown = visibility === 'visible';
      if (shown) schedule();
      else halt();
    });
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    reduced = motion.matches;
    motion.addEventListener('change', () => {
      reduced = motion.matches;
      if (!reduced) {
        schedule();
        return;
      }
      halt();
      for (const loop of loops.values()) loop.show(0);
    });
  };

  return {
    add(element, show) {
      wire();
      const loop: Loop = { show, onScreen: false };
      loops.set(element, loop);
      const unwatch = watchOnScreen(element, (onScreen) => {
        loop.onScreen = onScreen;
        if (onScreen) schedule();
        else if (live() === 0) halt();
      });
      return () => {
        unwatch();
        loops.delete(element);
        if (live() === 0) halt();
      };
    },
    stats: () => ({ loops: live(), ticks }),
  };
}
