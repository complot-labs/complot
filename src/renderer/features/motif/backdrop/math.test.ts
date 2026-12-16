import { describe, expect, it } from 'vitest';
import { cellAlpha, fieldAt, renderFrame, shade, threshold, waveAt } from './math';
import { cellSize, cellsFor, type Moment, REST, type Scene, TUNING } from './scene';

const WIDTH = 1280;
const HEIGHT = 720;

/** An empty thread: a greeting and a composer in the middle of the box. */
function sceneOf(grain = 4): Scene {
  const cell = cellSize(grain);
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

/** The mean opacity over a square of cells around a point given in shares of the box. */
function meanAround(scene: Scene, moment: Moment, u: number, v: number, half = 6): number {
  const cx = Math.round(scene.cols * u);
  const cy = Math.round(scene.rows * v);
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, cy - half); y <= Math.min(scene.rows - 1, cy + half); y++) {
    for (let x = Math.max(0, cx - half); x <= Math.min(scene.cols - 1, cx + half); x++) {
      sum += cellAlpha(scene, moment, x, y);
      count++;
    }
  }
  return sum / count;
}

/** These tests draw whole frames cell by cell: slow on a busy machine, never wrong for it. */
const SLOW = { timeout: 30_000 } as const;

describe('the glow', SLOW, () => {
  const scene = sceneOf();
  const moment: Moment = REST;

  it('is heaviest toward the bottom right corner and almost nothing across from it', () => {
    const corner = meanAround(scene, moment, 0.95, 0.95);
    const middle = meanAround(scene, { ...moment }, 0.5, 0.15);
    const across = meanAround(scene, moment, 0.05, 0.05);
    expect(corner).toBeGreaterThan(0.5);
    expect(middle).toBeLessThan(corner * 0.35);
    expect(across).toBeLessThan(0.02);
  });

  it('runs evenly past the greeting and the box: nothing cuts the light there', () => {
    const open = { ...scene, zones: [] };
    for (const zone of scene.zones) {
      for (let y = Math.ceil(zone.y); y < zone.y + zone.height - 1; y += 3) {
        for (let x = Math.ceil(zone.x); x < zone.x + zone.width - 1; x += 3) {
          expect(cellAlpha(scene, moment, x, y)).toBe(cellAlpha(open, moment, x, y));
        }
      }
    }
  });

  it('is still at rest: the same picture every time', () => {
    const at = (): number[] => [0.3, 0.6, 0.9].map((v) => meanAround(scene, moment, 0.8, v));
    expect(at()).toEqual(at());
  });

  it('grains its light in a few steps, with no step left out and nothing below zero', () => {
    for (const level of [0, 0.1, 0.37, 0.5, 0.82, 1]) {
      for (const step of [0, 0.25, 0.5, 0.99]) {
        const alpha = shade(level, step);
        expect(alpha).toBeGreaterThanOrEqual(0);
        expect(alpha).toBeLessThanOrEqual(1);
      }
    }
    expect(shade(0, 0.99)).toBe(0);
    expect(shade(1, 0)).toBe(1);
    // Over many cells the grain averages to the light it stands for: no banding, no bias.
    let sum = 0;
    let count = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        sum += shade(0.4, threshold(x, y));
        count++;
      }
    }
    expect(sum / count).toBeCloseTo(0.4, 1);
  });

  it('swells softly where the background is pressed, and settles back to rest', () => {
    const from = { x: scene.cols * 0.2, y: scene.rows * 0.2 };
    const near = (age: number): number =>
      meanAround(scene, { ...moment, waves: [{ ...from, age }] }, 0.2, 0.2, 10);
    const rest = near(-1);
    // It comes up, then fades: never a ring, always brightest where it was pressed.
    expect(near(0.4)).toBeGreaterThan(rest + 0.05);
    expect(near(0.4)).toBeGreaterThan(near(2));
    const heart = waveAt({ ...from, age: 0.8 }, from.x, from.y, scene.cell);
    const aside = waveAt({ ...from, age: 0.8 }, from.x + 100 / scene.cell, from.y, scene.cell);
    expect(heart).toBeGreaterThan(aside);
    expect(heart).toBeLessThanOrEqual(TUNING.swellGain);
    // Gone once its life is over, and nothing before it starts.
    expect(waveAt({ ...from, age: TUNING.swellLife }, from.x, from.y, scene.cell)).toBe(0);
    expect(waveAt({ ...from, age: -1 }, from.x, from.y, scene.cell)).toBe(0);
    const over = { ...moment, waves: [{ ...from, age: TUNING.swellLife + 1 }] };
    expect(meanAround(scene, over, 0.2, 0.2, 10)).toBe(rest);
  });

  it('dissolves from the composer by only ever taking light away, down to nothing', () => {
    const origin = { originX: scene.cols / 2, originY: scene.rows * 0.55 };
    const lit = (dissolve: number): boolean[] => {
      const cells: boolean[] = [];
      for (let y = 0; y < scene.rows; y += 2) {
        for (let x = 0; x < scene.cols; x += 2) {
          cells.push(cellAlpha(scene, { ...moment, ...origin, dissolve }, x, y) > 0);
        }
      }
      return cells;
    };
    const count = (cells: readonly boolean[]): number => cells.filter(Boolean).length;
    let before = lit(0);
    expect(count(before)).toBeGreaterThan(0);
    for (const dissolve of [0.25, 0.5, 0.75, 1]) {
      const after = lit(dissolve);
      expect(after.filter((cell, index) => cell && before[index] !== true).length).toBe(0);
      expect(count(after)).toBeLessThanOrEqual(count(before));
      before = after;
    }
    expect(count(before)).toBe(0);
  });

  it('is the same light at any grain', () => {
    const fine = sceneOf(3);
    const coarse = sceneOf(5);
    const at = (s: Scene): number => fieldAt(s, Math.round(s.cols * 0.9), Math.round(s.rows * 0.9));
    expect(Math.abs(at(fine) - at(coarse))).toBeLessThan(0.08);
  });
});

describe('a frame', SLOW, () => {
  it('carries the ink in every cell and the strength of the light in its alpha', () => {
    const scene = sceneOf();
    const frame = new Uint8ClampedArray(scene.cols * scene.rows * 4);
    renderFrame(scene, REST, [200, 100, 50], frame);
    let shown = 0;
    let wrong = 0;
    for (let index = 0; index < frame.length; index += 4) {
      if (frame[index] !== 200 || frame[index + 1] !== 100 || frame[index + 2] !== 50) wrong++;
      const cell = index / 4;
      const alpha = cellAlpha(scene, REST, cell % scene.cols, Math.floor(cell / scene.cols));
      if (frame[index + 3] !== Math.round(alpha * 255)) wrong++;
      if (alpha > 0) shown++;
    }
    expect(wrong).toBe(0);
    expect(shown).toBeGreaterThan(0);
  });
});

describe('the cells of a box', () => {
  it('cover the whole box, one cell per grain', () => {
    expect(cellSize(3)).toBe(2);
    expect(cellSize(4)).toBe(3);
    expect(cellSize(5)).toBe(4);
    expect(cellsFor(1920, 4)).toBe(480);
    expect(cellsFor(1921, 4)).toBe(481);
    expect(cellsFor(0, 4)).toBe(1);
  });
});
