import { describe, expect, it } from 'vitest';
import {
  cellAlpha,
  dissolves,
  ditherThreshold,
  makeStipple,
  renderFrame,
  stippleThreshold,
} from './math';
import { makePicture, PICTURES } from './pictures';
import { cellSize, cellsFor, DRAWN_VARIANTS, type Moment, REST, type Scene } from './scene';

const WIDTH = 1280;
const HEIGHT = 720;
const stipple = makeStipple(64);

/** An empty thread: a greeting and a composer in the middle of the box. */
function sceneOf(variant: Scene['variant'], dotSize = 4): Scene {
  const cell = cellSize(variant, dotSize);
  return {
    variant,
    cols: cellsFor(WIDTH, cell),
    rows: cellsFor(HEIGHT, cell),
    cell,
    zones: [
      { x: 440 / cell, y: 250 / cell, width: 400 / cell, height: 40 / cell },
      { x: 300 / cell, y: 320 / cell, width: 680 / cell, height: 96 / cell },
    ],
    invert: false,
    ...(variant === 'picture' ? { picture: makePicture('peaks'), stipple } : {}),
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

describe('the dither order', () => {
  it('gives each of the 64 levels to exactly one cell of the 8 by 8 tile', () => {
    const levels = new Set<number>();
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) levels.add(Math.round(ditherThreshold(x, y) * 64 - 0.5));
    }
    expect([...levels].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 64 }, (_, level) => level),
    );
  });

  it('repeats every 8 cells and stays strictly between 0 and 1', () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const threshold = ditherThreshold(x, y);
        expect(threshold).toBeGreaterThan(0);
        expect(threshold).toBeLessThan(1);
        expect(ditherThreshold(x + 8, y + 16)).toBe(threshold);
      }
    }
  });
});

describe('the stipple tile', SLOW, () => {
  it('holds every level the same number of times', () => {
    const seen = new Array<number>(256).fill(0);
    for (const rank of stipple) seen[rank] = (seen[rank] ?? 0) + 1;
    expect(new Set(seen)).toEqual(new Set([16]));
  });

  it('keeps the first dots apart, and the last gaps apart', () => {
    const size = 64;
    const at = (x: number, y: number): number =>
      stipple[((y + size) % size) * size + ((x + size) % size)] ?? 0;
    let touching = 0;
    let gaps = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const here = at(x, y);
        for (const other of [at(x + 1, y), at(x, y + 1)]) {
          if (here < 24 && other < 24) touching++;
          if (here >= 232 && other >= 232) gaps++;
        }
      }
    }
    expect(touching).toBe(0);
    expect(gaps).toBe(0);
  });

  it('is the same every time', () => {
    expect(makeStipple(16)).toEqual(makeStipple(16));
  });

  it('gives thresholds strictly between 0 and 1', () => {
    for (let index = 0; index < 64; index++) {
      const threshold = stippleThreshold(stipple, index, index * 3);
      expect(threshold).toBeGreaterThan(0);
      expect(threshold).toBeLessThan(1);
    }
  });
});

describe.each(DRAWN_VARIANTS)('the %s backdrop', SLOW, (variant) => {
  const scene = sceneOf(variant);
  const moment: Moment = { ...REST, time: 7 };

  it('draws something, and not everything', () => {
    const cells = lit(scene, moment);
    expect(count(cells)).toBeGreaterThan(cells.length * 0.03);
    if (variant !== 'matrix') expect(count(cells)).toBeLessThan(cells.length * 0.7);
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

  it('moves with time', () => {
    const later = lit(scene, { ...moment, time: 9 });
    const now = lit(scene, moment);
    const changed = now.filter((cell, index) => cell !== later[index]).length;
    if (variant === 'matrix') {
      // The grid stays where it is: only the brightness of its dots moves.
      const at = (time: number): number => cellAlpha(scene, { ...moment, time }, 12, 8);
      expect(new Set([at(1), at(4), at(7), at(10)]).size).toBeGreaterThan(1);
    } else {
      expect(changed).toBeGreaterThan(0);
    }
  });

  it('answers the pointer and a click', () => {
    const x = Math.round(scene.cols * 0.15);
    const y = Math.round(scene.rows * 0.75);
    const total = (at: Moment): number => {
      let sum = 0;
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) sum += cellAlpha(scene, at, x + dx, y + dy);
      }
      return sum;
    };
    const rest = total(moment);
    expect(total({ ...moment, pointerX: x, pointerY: y, light: 1 })).toBeGreaterThan(rest);
    // A ripple passes: something changes while it lasts, and nothing after.
    const ring = { ...moment, rippleX: x - 20, rippleY: y, rippleAge: 0.1 };
    expect(total(ring)).not.toBe(rest);
    expect(total({ ...ring, rippleAge: 5 })).toBe(rest);
  });

  if (dissolves(variant)) {
    it('dissolves by only ever taking cells away, down to nothing', () => {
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
  } else {
    it('leaves by a fade, not by a dissolve', () => {
      expect(dissolves(variant)).toBe(false);
    });
  }
});

describe('a frame', SLOW, () => {
  it('carries the ink in every cell and the strength of the dot in its alpha', () => {
    const scene = sceneOf('field');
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
  it('cover the whole box, at one cell per dot', () => {
    expect(cellSize('field', 4)).toBe(4);
    expect(cellSize('picture', 3)).toBe(3);
    expect(cellSize('matrix', 4)).toBe(14);
    expect(cellsFor(1920, 4)).toBe(480);
    expect(cellsFor(1921, 4)).toBe(481);
    expect(cellsFor(0, 4)).toBe(1);
  });
});

describe('the pictures', SLOW, () => {
  it.each(PICTURES)('%s has light and dark in it', (id) => {
    const { data, width, height } = makePicture(id);
    expect(data.length).toBe(width * height);
    let dark = 0;
    let bright = 0;
    for (const tone of data) {
      if (tone < 40) dark++;
      if (tone > 220) bright++;
    }
    expect(dark).toBeGreaterThan(data.length * 0.05);
    expect(bright).toBeGreaterThan(20);
  });
});
