import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskLayout } from '../../../../shared/desk';
import { focusLeaf, focusOf, putLeaf, swapLeaves, takeLeaf, turnTo, wholesAfter } from './model';
import { HEAD, Mover, type Parts } from './mover';
import type { DeskZone } from './props';
import { type Scene, sceneOf, stepsOf } from './scene';

/**
 * The movement itself, on elements that only remember what was put on them: whatever comes on top
 * of whatever, once it is over every place is laid out where it belongs and nothing of the
 * movement is left.
 */

const MS = 280;
let clock = 0;
let frames: (() => void)[] = [];
let running: FakeAnimation[] = [];

class FakeAnimation {
  onfinish: (() => void) | null = null;
  readonly began = clock;
  done = false;
  readonly effect = {
    getComputedTiming: () => ({ progress: Math.min(1, (clock - this.began) / MS) }),
  };
  constructor() {
    running.push(this);
  }
  get currentTime(): number {
    return clock - this.began;
  }
  cancel(): void {
    this.done = true;
  }
}

class FakeElement {
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  animations = 0;
  animate(): FakeAnimation {
    this.animations++;
    return new FakeAnimation();
  }
}

const parts = (): Parts =>
  Object.fromEntries(
    ['pane', 'head', 'end', 'body', 'edge', 'corner'].map((name) => [name, new FakeElement()]),
  ) as unknown as Parts;

/** Time goes by: the movements that end tell so, and a frame is drawn. */
function pass(ms: number): void {
  clock += ms;
  vi.advanceTimersByTime(ms);
  for (const animation of [...running]) {
    if (animation.done || animation.currentTime < MS) continue;
    animation.done = true;
    animation.onfinish?.();
  }
  running = running.filter((animation) => !animation.done);
  const due = frames;
  frames = [];
  for (const frame of due) frame();
}
const rest = (): void => {
  for (let turn = 0; turn < 60; turn++) pass(20);
};

beforeEach(() => {
  clock = 0;
  frames = [];
  running = [];
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  vi.stubGlobal('document', { documentElement: {} });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '14px' }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const SIZE = { w: 1600, h: 900 };
const nothing = (scene: Scene): Scene => ({
  ...scene,
  layout: { pages: [], at: 0 },
  boxes: new Map(),
  shown: new Set(),
  whole: null,
});

/** A grid without its interface: a layout, and the mover that follows it. */
class Desk {
  readonly mover = new Mover();
  readonly parts = new Map<string, Parts>();
  layout: DeskLayout = { pages: [], at: 0 };
  wholes: ReadonlySet<string> = new Set();
  size = SIZE;
  scene: Scene | null = null;

  show(next: DeskLayout, ms = MS, live = false): void {
    this.wholes = wholesAfter(this.wholes, this.layout, next);
    this.layout = next;
    const scene = sceneOf('here', next, this.wholes, this.size);
    for (const id of scene.boxes.keys()) {
      if (this.parts.has(id)) continue;
      const made = parts();
      this.parts.set(id, made);
      this.mover.attach(id, made);
    }
    for (const id of this.parts.keys()) if (!scene.boxes.has(id)) this.parts.delete(id);
    this.mover.keys = focusOf(next);
    this.mover.go(stepsOf(this.scene ?? nothing(scene), scene), { ms, easing: 'ease', live });
    this.scene = scene;
  }

  /** At rest each one is laid out in its box, and its body has the size of it. */
  expectRight(): void {
    const { boxes, shown } = this.scene as Scene;
    expect(this.mover.moving).toBe(false);
    for (const [id, box] of boxes) {
      const { pane, head, body } = this.parts.get(id) as Parts;
      expect({ id, ...pane.style, ...pane.dataset }).toEqual({
        id,
        width: `${box.w}px`,
        height: `${box.h}px`,
        transform: `translate(${box.x}px, ${box.y}px)`,
        ...(pane.style.zIndex === undefined ? {} : { zIndex: '' }),
        ...(shown.has(id) ? {} : { away: '' }),
      });
      expect(head.style.width).toBe(`${box.w}px`);
      expect(body.style.width).toBe(`${box.w}px`);
      expect(body.style.height).toBe(`${Math.max(0, box.h - HEAD)}px`);
      expect(this.mover.look(id).get()).toEqual({ shown: shown.has(id), settled: true });
    }
  }
}

const three = (): DeskLayout => {
  let layout: DeskLayout = { pages: [], at: 0 };
  for (const id of ['a', 'b', 'c']) layout = putLeaf(layout, id, {}, SIZE);
  return layout;
};

describe('a movement', () => {
  it('is over in its places, whatever came on top of it', () => {
    let state = 11;
    const roll = (sides: number): number => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return (state >> 8) % sides;
    };
    for (let round = 0; round < 16; round++) {
      const desk = new Desk();
      let made = 0;
      const all = (): string[] => [...desk.parts.keys()];
      for (let turn = 0; turn < 30; turn++) {
        const any = all()[roll(Math.max(1, all().length))];
        const other = all()[roll(Math.max(1, all().length))];
        const zone = (['left', 'right', 'top', 'bottom'] as const)[roll(4)] as DeskZone;
        let next = desk.layout;
        const what = roll(9);
        if (any === undefined || other === undefined || what < 3) {
          const where = other === undefined || what === 0 ? {} : { beside: { leaf: other, zone } };
          next = putLeaf(next, `n${++made}`, where, desk.size);
        } else if (what === 3) next = takeLeaf(next, any, desk.size);
        else if (what === 4) next = swapLeaves(next, any, other, desk.size);
        else if (what === 5) next = turnTo(next, roll(next.pages.length));
        else if (what === 6) next = focusLeaf(next, any);
        else if (what === 7) desk.wholes = new Set(roll(2) === 0 ? [any] : []);
        else desk.size = { w: 500 + roll(1500), h: 300 + roll(900) };
        // By a hand on an edge, by the keyboard, or on its way.
        const how = roll(4);
        desk.show(next, how < 2 ? 0 : MS, how === 0);
        for (let wait = roll(6); wait > 0; wait--) pass(roll(120));
      }
      rest();
      if (desk.layout.pages.length > 0) desk.expectRight();
    }
  });

  it('begins where the one before it was when it was turned back', () => {
    const desk = new Desk();
    desk.show(three());
    rest();
    const [one, , last] = ['a', 'b', 'c'].map((id) => desk.mover.poseOf(id));
    desk.show(swapLeaves(desk.layout, 'a', 'c', SIZE));
    pass(140);
    const half = desk.mover.poseOf('a');
    expect(half?.x).toBeCloseTo(((one?.x ?? 0) + (last?.x ?? 0)) / 2);
    desk.show(swapLeaves(desk.layout, 'a', 'c', SIZE));
    expect(desk.mover.poseOf('a')?.x).toBeCloseTo(half?.x ?? 0);
    rest();
    expect(desk.mover.poseOf('a')).toEqual(one);
    desk.expectRight();
  });

  it('gives a body its new size once, after it, and one at a time', () => {
    const desk = new Desk();
    desk.show(three());
    rest();
    const widths = (): (string | undefined)[] =>
      ['a', 'b', 'c'].map((id) => desk.parts.get(id)?.body.style.width);
    const before = widths();
    desk.size = { w: 1000, h: 900 };
    desk.show({ ...desk.layout });
    pass(100);
    expect(widths()).toEqual(before);
    expect(desk.mover.look('a').get()).toEqual({ shown: true, settled: false });
    pass(200);
    const changed = (): number => widths().filter((width, at) => width !== before[at]).length;
    const seen: number[] = [];
    for (let frame = 0; frame < 12; frame++) {
      pass(6);
      seen.push(changed());
    }
    expect(Math.max(...seen.map((count, at) => count - (seen[at - 1] ?? 0)))).toBe(1);
    desk.expectRight();
  });

  it('waits for the hand that sizes to stand still', () => {
    const desk = new Desk();
    desk.show(three());
    rest();
    const before = desk.parts.get('a')?.body.style.width;
    for (let step = 1; step < 20; step++) {
      desk.size = { w: 1600 - step * 20, h: 900 };
      desk.show({ ...desk.layout }, 0, true);
      pass(16);
    }
    expect(desk.parts.get('a')?.body.style.width).toBe(before);
    rest();
    desk.expectRight();
  });

  it('goes back to the size it had when the hand that sized it thinks better of it', () => {
    const desk = new Desk();
    desk.show(three());
    rest();
    const before = desk.parts.get('a')?.body.style.width;
    desk.size = { w: 1200, h: 900 };
    desk.show({ ...desk.layout }, 0, true);
    // It stood still long enough for the bodies to take the size on the way.
    rest();
    expect(desk.parts.get('a')?.body.style.width).not.toBe(before);
    desk.size = SIZE;
    desk.show({ ...desk.layout }, 0, true);
    rest();
    expect(desk.parts.get('a')?.body.style.width).toBe(before);
    desk.expectRight();
  });

  it('ends by itself when nobody tells that it did', () => {
    const desk = new Desk();
    desk.show(three());
    rest();
    desk.show(swapLeaves(desk.layout, 'a', 'c', SIZE));
    // Put away: its clock stands still and it never says it is over.
    vi.advanceTimersByTime(2000);
    expect(desk.mover.moving).toBe(false);
  });

  it('draws nothing of a place that is off the screen, and shows it again at its size', () => {
    const desk = new Desk();
    desk.show({ pages: [...three().pages, { tree: 'd', auto: true, focus: 'd' }], at: 0 });
    rest();
    expect(desk.mover.look('d').get().shown).toBe(false);
    const made = desk.parts.get('d')?.pane as unknown as FakeElement;
    expect(made.animations).toBe(0);
    desk.show(turnTo(desk.layout, 1));
    expect(made.animations).toBe(1);
    rest();
    desk.expectRight();
  });
});
