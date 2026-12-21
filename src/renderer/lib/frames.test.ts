import { describe, expect, it } from 'vitest';
import { createFrames, type FrameClock } from './frames';

/** Frames the test shows by hand. */
function fakeFrames() {
  let next = 1;
  let asked: { handle: number; run: (now: number) => void } | null = null;
  let requests = 0;
  const clock: FrameClock = {
    request(run) {
      requests++;
      asked = { handle: next++, run };
      return asked.handle;
    },
    cancel(handle) {
      if (asked?.handle === handle) asked = null;
    },
  };
  return {
    clock,
    get armed() {
      return asked !== null;
    },
    get requests() {
      return requests;
    },
    /** Shows one frame, if one was asked for. */
    frame(now: number): boolean {
      if (asked === null) return false;
      const { run } = asked;
      asked = null;
      run(now);
      return true;
    },
  };
}

describe('the frame loop', () => {
  it('asks for no frame while no loop runs', () => {
    const page = fakeFrames();
    const frames = createFrames(page.clock);
    expect(page.armed).toBe(false);
    const stop = frames.each(() => undefined);
    expect(page.armed).toBe(true);
    stop();
    expect(page.armed).toBe(false);
    expect(frames.stats()).toEqual({ loops: 0, armed: false });
  });

  it('steps every loop once in each frame, with one request for all of them', () => {
    const page = fakeFrames();
    const frames = createFrames(page.clock);
    const seen: string[] = [];
    frames.each((now) => seen.push(`a${now}`));
    frames.each((now) => seen.push(`b${now}`));
    expect(page.requests).toBe(1);
    page.frame(10);
    page.frame(16);
    expect(seen).toEqual(['a10', 'b10', 'a16', 'b16']);
    expect(page.requests).toBe(3);
  });

  it('stops asking once the last loop stopped itself in a frame', () => {
    const page = fakeFrames();
    const frames = createFrames(page.clock);
    let steps = 0;
    const stop = frames.each(() => {
      steps++;
      if (steps === 2) stop();
    });
    page.frame(1);
    page.frame(2);
    expect(page.frame(3)).toBe(false);
    expect(steps).toBe(2);
  });

  it('leaves out a loop that an earlier one stopped in the same frame', () => {
    const page = fakeFrames();
    const frames = createFrames(page.clock);
    const seen: string[] = [];
    let stopSecond = (): void => undefined;
    frames.each(() => {
      seen.push('first');
      stopSecond();
    });
    stopSecond = frames.each(() => seen.push('second'));
    page.frame(1);
    expect(seen).toEqual(['first']);
  });

  it('asks for nothing while the window is hidden, and goes on when it shows again', () => {
    const page = fakeFrames();
    const frames = createFrames(page.clock);
    let steps = 0;
    frames.each(() => steps++);
    frames.setVisible(false);
    expect(page.armed).toBe(false);
    expect(page.frame(1)).toBe(false);
    frames.setVisible(true);
    expect(page.armed).toBe(true);
    page.frame(2);
    expect(steps).toBe(1);
  });

  it('starts a loop added while hidden when the window shows', () => {
    const page = fakeFrames();
    const frames = createFrames(page.clock);
    frames.setVisible(false);
    let steps = 0;
    frames.each(() => steps++);
    expect(page.armed).toBe(false);
    frames.setVisible(true);
    page.frame(5);
    expect(steps).toBe(1);
  });
});
