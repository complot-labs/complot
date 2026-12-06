/**
 * One clock for every small loop of the window that shows a new picture now
 * and then: the working indicator, the shimmer of a label, the spinner, the
 * seconds a running thread counts.
 *
 * What a loop costs on this kind of machine is the number of pictures it asks
 * for: each one costs the window and the graphics process the same few
 * milliseconds, however little changed in it, and a running CSS animation
 * asks for them at the display's rate. So these loops are not animations.
 * Every loop has a period, and every period lives on one grid of time: a loop
 * of 250 ms is due at every multiple of 250 ms, a loop of one second at every
 * whole second. One timer wakes for the earliest loop due, and every loop due
 * at that moment runs in the same task, so loops that meet share one picture:
 * the seconds of a thread change in a picture the indicator draws anyway, and
 * ten indicators cost what one does.
 *
 * Nothing runs, and no timer exists, while the window is hidden or covered by
 * other windows, or while no loop is live. Loops that move also hold still
 * while the window is in the background, and under reduced motion they show
 * their rest frame and stop; loops that tell the time go on in both cases.
 *
 * Pure: time and the timer come in through `PaceClock`. `pacer.ts` wires the
 * one instance of the window to the page.
 */

/** The pace's only timer: setting it replaces the one before. */
export interface PaceClock {
  now(): number;
  set(run: () => void, ms: number): void;
  clear(): void;
}

export interface LoopOptions {
  /**
   * The loop moves something (the default): it holds still in the background
   * and rests under reduced motion. A loop that tells the time (`false`) only
   * stops while nobody can see the window.
   */
  readonly motion?: boolean;
  /** Live from the start (the default). A loop tied to an element goes live once it is on screen. */
  readonly live?: boolean;
}

export interface PaceLoop {
  /** On screen or not: a loop that is not live gets no frames and keeps no timer alive. */
  setLive(live: boolean): void;
  stop(): void;
}

export interface PaceStats {
  /** Loops that get frames right now. */
  readonly live: number;
  /** Times the timer fired so far: at most one picture each. */
  readonly wakes: number;
  /** Frames shown so far, all loops together. */
  readonly frames: number;
  /** A timer is set. */
  readonly armed: boolean;
}

export interface Pace {
  /**
   * Calls `show` once per `periodMs` while the loop is live and the window is
   * awake, with the number of the frame: the loop's place on the grid, the
   * same for every loop of that period. Frame 0 is the rest frame, shown when
   * motion becomes reduced. Returns the loop's handle.
   */
  every(periodMs: number, show: (frame: number) => void, options?: LoopOptions): PaceLoop;
  /** The window shows and is not covered by other windows. */
  setVisible(visible: boolean): void;
  /** The window is the active one (in front, with the focus). */
  setActive(active: boolean): void;
  /** Motion is reduced: moving loops rest. */
  setReduced(reduced: boolean): void;
  stats(): PaceStats;
}

/** Loops due this close to one another run in the same task: one picture. */
const MEET_MS = 4;
/** Guards the grid against the rounding of periods that are not whole milliseconds. */
const EPSILON = 1e-9;

interface Entry {
  readonly period: number;
  readonly show: (frame: number) => void;
  readonly motion: boolean;
  live: boolean;
  /** The next point of the grid this loop is due at. */
  due: number;
}

/** The first point of a period's grid after `time`. */
export function nextOnGrid(period: number, time: number): number {
  return (Math.floor(time / period + EPSILON) + 1) * period;
}

export function createPace(clock: PaceClock): Pace {
  const entries = new Set<Entry>();
  let visible = true;
  let active = true;
  let reduced = false;
  let armedFor = Number.NaN;
  let wakes = 0;
  let frames = 0;

  const runs = (entry: Entry): boolean =>
    entry.live && visible && (!entry.motion || (active && !reduced));

  const arm = (): void => {
    let earliest = Number.POSITIVE_INFINITY;
    for (const entry of entries) if (runs(entry) && entry.due < earliest) earliest = entry.due;
    if (earliest === Number.POSITIVE_INFINITY) {
      if (!Number.isNaN(armedFor)) clock.clear();
      armedFor = Number.NaN;
      return;
    }
    if (armedFor === earliest) return;
    armedFor = earliest;
    clock.set(wake, Math.max(0, earliest - clock.now()));
  };

  function wake(): void {
    armedFor = Number.NaN;
    wakes++;
    const now = clock.now();
    for (const entry of [...entries]) {
      // A loop stopped by an earlier one's picture in this same wake is gone.
      if (!entries.has(entry) || !runs(entry) || entry.due > now + MEET_MS) continue;
      // The point of the grid this picture stands for; a late timer skips what it missed.
      const frame = Math.floor((now + MEET_MS) / entry.period + EPSILON);
      entry.due = (frame + 1) * entry.period;
      frames++;
      entry.show(frame);
    }
    arm();
  }

  /** A loop that starts (again) is due at the next point of its grid. */
  const restart = (entry: Entry): void => {
    entry.due = nextOnGrid(entry.period, clock.now());
  };

  /** After a change of the window's state: whatever runs now is due at its next point. */
  const resume = (): void => {
    for (const entry of entries) if (runs(entry)) restart(entry);
    arm();
  };

  return {
    every(periodMs, show, options = {}) {
      const entry: Entry = {
        period: Math.max(1, periodMs),
        show,
        motion: options.motion ?? true,
        live: options.live ?? true,
        due: 0,
      };
      restart(entry);
      entries.add(entry);
      arm();
      return {
        setLive(live) {
          if (!entries.has(entry) || entry.live === live) return;
          entry.live = live;
          if (live) restart(entry);
          arm();
        },
        stop() {
          if (entries.delete(entry)) arm();
        },
      };
    },
    setVisible(next) {
      if (visible === next) return;
      visible = next;
      resume();
    },
    setActive(next) {
      if (active === next) return;
      active = next;
      resume();
    },
    setReduced(next) {
      if (reduced === next) return;
      reduced = next;
      if (reduced) for (const entry of [...entries]) if (entry.motion) entry.show(0);
      resume();
    },
    stats() {
      let live = 0;
      for (const entry of entries) if (runs(entry)) live++;
      return { live, wakes, frames, armed: !Number.isNaN(armedFor) };
    },
  };
}
