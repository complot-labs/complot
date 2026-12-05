import { describe, expect, it } from 'vitest';
import { createPace, nextOnGrid, type PaceClock } from './pace';

/** A clock the test moves by hand; `run` fires the timer when it is due. */
function fakeClock() {
  let now = 0;
  let timer: { at: number; run: () => void } | null = null;
  let sets = 0;
  const clock: PaceClock = {
    now: () => now,
    set(run, ms) {
      sets++;
      timer = { at: now + ms, run };
    },
    clear() {
      timer = null;
    },
  };
  return {
    clock,
    get armed() {
      return timer !== null;
    },
    get dueAt() {
      return timer?.at ?? null;
    },
    get sets() {
      return sets;
    },
    /** Moves time on, firing the timer every time it comes due. */
    advance(ms: number) {
      const end = now + ms;
      while (timer !== null && timer.at <= end) {
        const { at, run } = timer;
        timer = null;
        now = at;
        run();
      }
      now = end;
    },
    set now(value: number) {
      now = value;
    },
    /** Fires the timer now, however late that is. */
    fire() {
      const due = timer;
      timer = null;
      due?.run();
    },
  };
}

describe('nextOnGrid', () => {
  it('is the next multiple of the period after the time', () => {
    expect(nextOnGrid(250, 0)).toBe(250);
    expect(nextOnGrid(250, 249)).toBe(250);
    expect(nextOnGrid(250, 250)).toBe(500);
    expect(nextOnGrid(1000, 1250)).toBe(2000);
  });
});

describe('the pace', () => {
  it('shows a loop once per period, on the grid', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    const frames: number[] = [];
    time.now = 100;
    pace.every(250, (frame) => frames.push(frame));
    time.advance(1000);
    expect(frames).toEqual([1, 2, 3, 4]);
  });

  it('runs loops that meet in one wake: one picture for all of them', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    const seen: string[] = [];
    for (const name of ['a', 'b', 'c']) pace.every(250, () => seen.push(name));
    pace.every(1000, () => seen.push('second'), { motion: false });
    time.advance(1000);
    // Four beats of the indicators; the second falls on the fourth.
    expect(pace.stats().wakes).toBe(4);
    expect(seen.filter((name) => name === 'a')).toHaveLength(4);
    expect(seen.filter((name) => name === 'second')).toHaveLength(1);
    expect(pace.stats().frames).toBe(13);
  });

  it('keeps no timer when nothing is live', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    const loop = pace.every(250, () => undefined, { live: false });
    expect(time.armed).toBe(false);
    loop.setLive(true);
    expect(time.armed).toBe(true);
    loop.setLive(false);
    expect(time.armed).toBe(false);
    loop.setLive(true);
    loop.stop();
    expect(time.armed).toBe(false);
    expect(pace.stats()).toMatchObject({ live: 0, armed: false });
  });

  it('stops every loop while the window is hidden, and starts them again on the grid', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    let moves = 0;
    let seconds = 0;
    pace.every(250, () => moves++);
    pace.every(1000, () => seconds++, { motion: false });
    pace.setVisible(false);
    expect(time.armed).toBe(false);
    time.advance(60_000);
    expect(moves).toBe(0);
    expect(seconds).toBe(0);
    pace.setVisible(true);
    expect(time.dueAt).toBe(60_250);
    time.advance(1000);
    expect(moves).toBe(4);
    expect(seconds).toBe(1);
  });

  it('holds moving loops still in the background; the time goes on', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    let moves = 0;
    let seconds = 0;
    pace.every(250, () => moves++);
    pace.every(1000, () => seconds++, { motion: false });
    pace.setActive(false);
    time.advance(3000);
    expect(moves).toBe(0);
    expect(seconds).toBe(3);
    // Only the second wakes the timer now.
    expect(pace.stats().wakes).toBe(3);
  });

  it('shows the rest frame once when motion becomes reduced, then nothing moves', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    const frames: number[] = [];
    let seconds = 0;
    pace.every(250, (frame) => frames.push(frame));
    pace.every(1000, () => seconds++, { motion: false });
    time.advance(500);
    pace.setReduced(true);
    expect(frames).toEqual([1, 2, 0]);
    time.advance(2000);
    expect(frames).toEqual([1, 2, 0]);
    expect(seconds).toBe(2);
    pace.setReduced(false);
    time.advance(250);
    expect(frames).toEqual([1, 2, 0, 11]);
  });

  it('skips the frames a late timer missed instead of running them all', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    const frames: number[] = [];
    pace.every(250, (frame) => frames.push(frame));
    // The page was busy: the timer comes 600 ms late.
    time.now = 850;
    time.fire();
    expect(frames).toEqual([3]);
    time.advance(150);
    expect(frames).toEqual([3, 4]);
  });

  it('lets a loop stop another one from inside its picture', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    let second = 0;
    const other = { stop: () => undefined as void };
    pace.every(250, () => other.stop());
    const loop = pace.every(250, () => second++);
    other.stop = () => loop.stop();
    time.advance(250);
    expect(second).toBe(0);
  });

  it('sets the timer again only when the earliest due time changes', () => {
    const time = fakeClock();
    const pace = createPace(time.clock);
    pace.every(250, () => undefined);
    const sets = time.sets;
    pace.every(250, () => undefined);
    pace.every(1000, () => undefined);
    expect(time.sets).toBe(sets);
  });
});
