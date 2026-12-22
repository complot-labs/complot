/**
 * The window's one pace (see `pace.ts`), wired to the page: its timer, whether
 * the window shows, whether it is in front, and whether motion is reduced.
 * Every small loop of the interface steps through here.
 */
import { watchOnScreen } from './on-screen';
import { createPace, type LoopOptions, type Pace, type PaceLoop, type PaceStats } from './pace';

let pace: Pace | undefined;

function wire(): Pace {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const made = createPace({
    now: () => performance.now(),
    set(run, ms) {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        run();
      }, ms);
    },
    clear() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  });
  const root = document.documentElement;
  const motion = window.matchMedia(REDUCED);
  // The theme runtime keeps these on the root: the window hidden to the tray or minimized
  // (`data-window`), in the background (`data-active`), motion reduced by the setting or the
  // system (`data-motion`). A window covered by others is hidden to the page itself.
  const read = (): void => {
    made.setVisible(root.dataset.window !== 'hidden' && document.visibilityState !== 'hidden');
    made.setActive(root.dataset.active !== 'false');
    made.setReduced(motionReduced());
  };
  read();
  new MutationObserver(read).observe(root, {
    attributes: true,
    attributeFilter: ['data-window', 'data-active', 'data-motion'],
  });
  document.addEventListener('visibilitychange', read);
  motion.addEventListener('change', read);
  return made;
}

const REDUCED = '(prefers-reduced-motion: reduce)';

/** Motion is reduced now, by the setting or by the system. */
export function motionReduced(): boolean {
  const { motion } = document.documentElement.dataset;
  return motion === undefined ? window.matchMedia(REDUCED).matches : motion === 'reduce';
}

/** The one pace of this window. */
export function thePace(): Pace {
  pace ??= wire();
  return pace;
}

/** Calls `show` every `periodMs` while the window is awake. Returns the stop function. */
export function every(
  periodMs: number,
  show: (frame: number) => void,
  options?: LoopOptions,
): () => void {
  const loop = thePace().every(periodMs, show, options);
  return () => loop.stop();
}

/**
 * Calls `show` every `periodMs` while `element` is on screen and the window is
 * awake; frame 0 is shown when motion becomes reduced. Returns the stop function.
 */
export function stepWhileSeen(
  element: Element,
  periodMs: number,
  show: (frame: number) => void,
): () => void {
  const loop: PaceLoop = thePace().every(periodMs, show, { live: false });
  const unwatch = watchOnScreen(element, (onScreen) => loop.setLive(onScreen));
  return () => {
    unwatch();
    loop.stop();
  };
}

/** What the pace did so far, for the measurements and the development page. */
export function paceStats(): PaceStats {
  return thePace().stats();
}
