import { describe, expect, it } from 'vitest';
import type { PocketField } from '../../shared/pocket';
import { Acts, type Hands } from './acts';
import { aimed, dragged, FIT, held, pointOf, widthFor } from './glass';
import { Pace } from './pace';
import { changeOf, joined, NOTHING, parted } from './typing';

const page = { width: 1280, height: 800 };
const room = { width: 400, height: 600 };

describe('the picture of a page under a finger', () => {
  it('has the page’s whole width, and says where on the page a finger is', () => {
    expect(pointOf({ x: 200, y: 125 }, FIT, page, room)).toEqual({ x: 640, y: 400 });
    expect(pointOf({ x: 200, y: 251 }, FIT, page, room)).toBeNull();
    const close = aimed({ x: 640, y: 400 }, 4, page, room);
    expect(pointOf({ x: 200, y: 300 }, close, page, room)).toEqual({ x: 640, y: 400 });
  });

  it('never shows what is beside it', () => {
    expect(held({ scale: 0.5, x: 90, y: 90 }, page, room)).toEqual(FIT);
    expect(held({ scale: 4, x: 90, y: -9000 }, page, room)).toEqual({ scale: 4, x: 0, y: -400 });
  });

  it('goes with the finger as far as it can, and leaves the rest to the page', () => {
    expect(dragged(FIT, { x: 0, y: -40 }, page, room)).toEqual({
      place: FIT,
      left: { x: 0, y: -40 },
    });
    const { place, left } = dragged({ scale: 4, x: 0, y: -380 }, { x: -10, y: -50 }, page, room);
    expect(place).toEqual({ scale: 4, x: -10, y: -400 });
    expect(left).toEqual({ x: 0, y: -30 });
  });

  it('is asked for as wide as it is seen, within what may be asked', () => {
    expect(widthFor(402, 1, 3, 320, 1600)).toBe(880);
    expect(widthFor(402, 4, 3, 320, 1600)).toBe(1600);
    expect(widthFor(100, 1, 1, 320, 1600)).toBe(320);
  });
});

describe('the width of a picture while the person acts', () => {
  const seen = (pace: Pace, ...took: number[]): void => {
    let now = 0;
    for (const ms of took) {
      pace.acted(now);
      pace.acted(now + 10);
      // One already on its way, and one that follows no act, say nothing of the road.
      pace.came(now + 20);
      pace.heard();
      pace.came(now + ms);
      pace.came(now + ms + 9000);
      now += 20_000;
    }
  };

  it('is the one it is seen at, on a road that is quick enough', () => {
    const pace = new Pace();
    seen(pace, 200, 500);
    expect(pace.width(1280, 320)).toBe(1280);
    expect(pace.slow).toBe(false);
  });

  it('is less on a slow one, never too little to read, and grows back', () => {
    const pace = new Pace();
    seen(pace, 1600, 1600, 1600);
    expect(pace.width(1280, 320)).toBe(800);
    expect(pace.width(400, 320)).toBe(320);
    seen(pace, 200, 200, 200);
    expect(pace.width(1280, 320)).toBe(1280);
  });
});

describe('what a keyboard changed', () => {
  it('is what goes and what comes at the end of the field', () => {
    expect(changeOf(' hel', ' hello')).toEqual({ remove: 0, text: 'lo' });
    expect(changeOf(' teh', ' the ')).toEqual({ remove: 2, text: 'he ' });
    expect(changeOf(' ', '')).toEqual({ remove: 1, text: '' });
    expect(changeOf(' ok👍🏽', ' ok👍')).toEqual({ remove: 1, text: '' });
  });

  it('is joined to what still waits, and parted into what one message carries', () => {
    expect(joined({ remove: 1, text: 'abc' }, { remove: 2, text: 'x' })).toEqual({
      remove: 1,
      text: 'ax',
    });
    expect(joined({ remove: 1, text: 'a' }, { remove: 3, text: '' })).toEqual({
      remove: 3,
      text: '',
    });
    const most = { text: 3, remove: 2 };
    expect(parted({ remove: 3, text: 'abcd' }, most)).toEqual([
      { remove: 2, text: '' },
      { remove: 1, text: 'abcd' },
    ]);
    expect(parted({ remove: 0, text: 'ab👍' }, most)).toEqual([
      { remove: 0, text: 'ab' },
      { remove: 0, text: '👍' },
    ]);
    expect(parted(NOTHING, most)).toEqual([NOTHING, NOTHING]);
  });
});

describe('the acts on a page', () => {
  /** Hands that answer when they are told to. */
  function slow() {
    const said: string[] = [];
    const waiting: ((failed?: Error) => void)[] = [];
    const act = <T>(what: string, answer: T): Promise<T> =>
      new Promise((done, fail) => {
        said.push(what);
        waiting.push((failed) => (failed === undefined ? done(answer) : fail(failed)));
      });
    const hands: Hands = {
      tap: ({ x, y }) => act<PocketField | null>(`tap ${x},${y}`, null),
      scroll: (_, by) => act(`scroll ${by.x},${by.y}`, undefined),
      type: ({ remove, text }) => act(`type -${remove} ${text}`, undefined),
      key: (key) => act<PocketField | null>(`key ${key}`, null),
    };
    const errors: unknown[] = [];
    const acts = new Acts(hands, {
      most: { text: 100, remove: 100 },
      everyMs: 0,
      onError: (error) => errors.push(error),
    });
    const settle = async (failed?: Error): Promise<void> => {
      await new Promise((done) => setTimeout(done, 0));
      waiting.shift()?.(failed);
      await new Promise((done) => setTimeout(done, 0));
    };
    return { said, acts, settle, errors };
  }

  it('leave one after another, the letters of a moment together', async () => {
    const { said, acts, settle } = slow();
    void acts.tap({ x: 1, y: 2 });
    acts.type({ remove: 0, text: 'h' });
    acts.type({ remove: 0, text: 'x' });
    acts.type({ remove: 1, text: 'i' });
    void acts.key('tab');
    // After the key they are another field's.
    acts.type({ remove: 0, text: 'you' });
    await settle();
    expect(said).toEqual(['tap 1,2', 'type -0 hi']);
    await settle();
    await settle();
    expect(said).toEqual(['tap 1,2', 'type -0 hi', 'key tab', 'type -0 you']);
  });

  it('join the moves of a drag while one is on its way', async () => {
    const { said, acts, settle } = slow();
    acts.scroll({ x: 5, y: 5 }, { x: 0, y: 10.4 });
    await settle();
    acts.scroll({ x: 5, y: 5 }, { x: 0, y: 3 });
    acts.scroll({ x: 5, y: 5 }, { x: 0, y: 3 });
    await settle();
    await settle();
    expect(said).toEqual(['scroll 0,10', 'scroll 0,6']);
  });

  it('go on after one that was refused', async () => {
    const { said, acts, settle, errors } = slow();
    const answer = acts.tap({ x: 1, y: 1 });
    void acts.key('enter');
    await settle(new Error('no'));
    expect(await answer).toBeNull();
    expect(said).toEqual(['tap 1,1', 'key enter']);
    expect(errors).toHaveLength(1);
  });
});
