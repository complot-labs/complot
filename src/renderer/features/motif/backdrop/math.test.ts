import { describe, expect, it } from 'vitest';
import { cellAlpha, renderFrame, waveAt } from './math';
import { cellSize, cellsFor, type Moment, REST, type Scene, TUNING } from './scene';

const WIDTH = 1280;
const HEIGHT = 720;

/** An empty thread: a greeting and a composer in the middle of the box. */
function sceneOf(dotSize = 4): Scene {
  const cell = cellSize(dotSize);
  return {
    cols: cellsFor(WIDTH, cell),
    rows: cellsFor(HEIGHT, cell),
    cell,
    zones: [
      { x: 440 / cell, y: 250 / cell, width: 400 / cell, height: 40 / cell },
      { x: 300 / cell, y: 320 / cell, width: 680 / cell, height: 96 / cell },
    ],
  };
}

function lit(scene: Scene, moment: Moment): boolean[] {
  const cells: boolean[] = [];
  for (let y = 0; y < scene.rows; y++) {
    for (let x = 0; x < scene.cols; x++) cells.push(cellAlpha(scene, moment, x, y) > 0);
  }
  return cells;
}

const count = (cells: readonly boolean[]): number => cells.filter(Boolean).length;

/** These tests draw whole frames cell by cell: slow on a busy machine, never wrong for it. */
const SLOW = { timeout: 30_000 } as const;

describe('the background', SLOW, () => {
  const scene = sceneOf();
  const moment: Moment = { ...REST, time: 7 };

  it('draws its dots everywhere in the open', () => {
    const cells = lit(scene, moment);
    expect(count(cells)).toBeGreaterThan(cells.length * 0.5);
  });

  it('leaves the clear zones and the edges of the box empty', () => {
    for (const zone of scene.zones) {
      for (let y = Math.ceil(zone.y); y < zone.y + zone.height - 1; y++) {
        for (let x = Math.ceil(zone.x); x < zone.x + zone.width - 1; x++) {
          expect(cellAlpha(scene, moment, x, y)).toBe(0);
        }
      }
    }
    // The outermost cells keep, at most, a trace.
    let edge = 0;
    let inner = 0;
    for (let x = 0; x < scene.cols; x++) {
      edge += cellAlpha(scene, moment, x, 0) + cellAlpha(scene, moment, x, scene.rows - 1);
      inner += cellAlpha(scene, moment, x, Math.round(scene.rows * 0.2));
    }
    expect(edge).toBeLessThan(inner * 0.2);
  });

  it('is the same picture for the same moment', () => {
    expect(lit(scene, moment)).toEqual(lit(scene, moment));
  });

  it('breathes at rest: the grid stays, the brightness of its dots moves', () => {
    const at = (time: number): number => cellAlpha(scene, { ...moment, time }, 12, 8);
    expect(new Set([at(1), at(4), at(7), at(10)]).size).toBeGreaterThan(1);
  });

  it('answers the pointer', () => {
    const x = Math.round(scene.cols * 0.15);
    const y = Math.round(scene.rows * 0.75);
    const near = (at: Moment): number => {
      let sum = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) sum += cellAlpha(scene, at, x + dx, y + dy);
      }
      return sum;
    };
    expect(near({ ...moment, pointerX: x, pointerY: y, light: 1 })).toBeGreaterThan(near(moment));
  });

  it('sends a wave from a press that spreads across the box and dies away', () => {
    const from = { x: scene.cols * 0.2, y: scene.rows * 0.8 };
    // Brightest where the crest is, at every age: it leaves the point pressed at a steady speed.
    const crest = (age: number): number => {
      let best = 0;
      let at = 0;
      for (let span = 0; span < 2400; span += 4) {
        const value = waveAt({ ...from, age }, from.x + span / scene.cell, from.y, scene.cell);
        if (value > best) {
          best = value;
          at = span;
        }
      }
      return at;
    };
    expect(crest(0)).toBe(0);
    expect(crest(0.5)).toBeCloseTo(0.5 * TUNING.waveSpeed, -1);
    expect(crest(1.5)).toBeCloseTo(1.5 * TUNING.waveSpeed, -1);
    // It reaches the far corner of a wide window before it is gone.
    expect(TUNING.waveSpeed * TUNING.waveLife).toBeGreaterThan(Math.hypot(1600, 900));
    // Weaker as it travels, and nothing once its life is over.
    expect(waveAt({ ...from, age: 0 }, from.x, from.y, scene.cell)).toBeCloseTo(1, 5);
    const at = (age: number): number =>
      waveAt({ ...from, age }, from.x + (age * TUNING.waveSpeed) / scene.cell, from.y, scene.cell);
    expect(at(0.4)).toBeGreaterThan(at(1.2));
    expect(at(1.2)).toBeGreaterThan(at(2.2));
    expect(at(TUNING.waveLife)).toBe(0);
    expect(waveAt({ ...from, age: -1 }, from.x, from.y, scene.cell)).toBe(0);

    // In the dots: the ring is brighter than the same place at rest, and nothing changes after.
    const x = Math.round(from.x + (0.6 * TUNING.waveSpeed) / scene.cell);
    const y = Math.round(from.y);
    const passing = { ...moment, waves: [{ ...from, age: 0.6 }] };
    expect(cellAlpha(scene, passing, x, y)).toBeGreaterThan(cellAlpha(scene, moment, x, y));
    const over = { ...moment, waves: [{ ...from, age: TUNING.waveLife + 1 }] };
    expect(lit(scene, over)).toEqual(lit(scene, moment));
    expect(cellAlpha(scene, over, x, y)).toBe(cellAlpha(scene, moment, x, y));
  });

  it('dissolves from the composer by only ever taking dots away, down to nothing', () => {
    const origin = { originX: scene.cols / 2, originY: scene.rows * 0.55 };
    let before = lit(scene, { ...moment, ...origin, dissolve: 0 });
    const start = count(before);
    for (const dissolve of [0.25, 0.5, 0.75, 1]) {
      const after = lit(scene, { ...moment, ...origin, dissolve });
      const returned = after.filter((cell, index) => cell && before[index] !== true).length;
      expect(returned).toBe(0);
      expect(count(after)).toBeLessThan(count(before));
      before = after;
    }
    expect(start).toBeGreaterThan(0);
    expect(count(before)).toBe(0);
  });
});

describe('a frame', SLOW, () => {
  it('carries the ink in every cell and the strength of the dot in its alpha', () => {
    const scene = sceneOf();
    const frame = new Uint8ClampedArray(scene.cols * scene.rows * 4);
    const moment = { ...REST, time: 3 };
    renderFrame(scene, moment, [200, 100, 50], frame);
    let dots = 0;
    let wrong = 0;
    for (let index = 0; index < frame.length; index += 4) {
      if (frame[index] !== 200 || frame[index + 1] !== 100 || frame[index + 2] !== 50) wrong++;
      const cell = index / 4;
      const alpha = cellAlpha(scene, moment, cell % scene.cols, Math.floor(cell / scene.cols));
      if (frame[index + 3] !== Math.round(alpha * 255)) wrong++;
      if (alpha > 0) dots++;
    }
    expect(wrong).toBe(0);
    expect(dots).toBeGreaterThan(0);
  });
});

describe('the cells of a box', () => {
  it('cover the whole box, one cell per dot, three and a half dots apart', () => {
    expect(cellSize(3)).toBe(11);
    expect(cellSize(4)).toBe(14);
    expect(cellSize(5)).toBe(18);
    expect(cellsFor(1920, 14)).toBe(138);
    expect(cellsFor(1932, 14)).toBe(138);
    expect(cellsFor(1933, 14)).toBe(139);
    expect(cellsFor(0, 14)).toBe(1);
  });
});
