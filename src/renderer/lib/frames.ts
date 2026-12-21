/**
 * The display's own rate, for what is drawn while it moves: an answer being written shows a
 * little more of itself in every picture the display can show, so its text flows instead of
 * stepping. The pace (`pace.ts`) is for what changes now and then; this is for what changes
 * all the time, for as long as it does.
 *
 * One frame request serves every loop of the window: loops that run in the same frame share
 * its picture. No frame is asked for while no loop runs, or while nobody can see the window;
 * the first frame after it shows again catches every loop up.
 *
 * Pure: the frame request comes in through `FrameClock`. `eachFrame` is the one instance of
 * the window, wired to the page.
 */

export interface FrameClock {
  /** Asks for the next frame; `run` gets the time of that frame. */
  request(run: (now: number) => void): number;
  cancel(handle: number): void;
}

export interface Frames {
  /** Calls `step` once in every frame until the returned function is called. */
  each(step: (now: number) => void): () => void;
  /** The window shows and is not covered by other windows. */
  setVisible(visible: boolean): void;
  /** Loops that run, and whether a frame is asked for. */
  stats(): { readonly loops: number; readonly armed: boolean };
}

export function createFrames(clock: FrameClock): Frames {
  const steps = new Set<(now: number) => void>();
  let visible = true;
  let asked: number | null = null;

  const arm = (): void => {
    if (asked !== null || steps.size === 0 || !visible) return;
    asked = clock.request(run);
  };

  function run(now: number): void {
    asked = null;
    for (const step of [...steps]) {
      // A loop stopped by an earlier one's step in this same frame is gone.
      if (steps.has(step)) step(now);
    }
    arm();
  }

  return {
    each(step) {
      steps.add(step);
      arm();
      return () => {
        steps.delete(step);
        if (steps.size === 0 && asked !== null) {
          clock.cancel(asked);
          asked = null;
        }
      };
    },
    setVisible(next) {
      if (visible === next) return;
      visible = next;
      if (visible) {
        arm();
      } else if (asked !== null) {
        clock.cancel(asked);
        asked = null;
      }
    },
    stats: () => ({ loops: steps.size, armed: asked !== null }),
  };
}

let frames: Frames | undefined;

function wire(): Frames {
  const made = createFrames({
    request: (run) => requestAnimationFrame(run),
    cancel: (handle) => cancelAnimationFrame(handle),
  });
  const root = document.documentElement;
  // The window hidden to the tray or minimized (`data-window`, kept by the theme runtime), or
  // covered by other windows (hidden to the page itself): no frame would be drawn.
  const read = (): void => {
    made.setVisible(root.dataset.window !== 'hidden' && document.visibilityState !== 'hidden');
  };
  read();
  new MutationObserver(read).observe(root, { attributes: true, attributeFilter: ['data-window'] });
  document.addEventListener('visibilitychange', read);
  return made;
}

/** Calls `step` in every frame of this window while it shows. Returns the stop function. */
export function eachFrame(step: (now: number) => void): () => void {
  frames ??= wire();
  return frames.each(step);
}
