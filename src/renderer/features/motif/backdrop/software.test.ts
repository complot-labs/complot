import { describe, expect, it } from 'vitest';
import { makeStipple, renderFrame } from './math';
import { makePicture } from './pictures';
import { cellSize, cellsFor, DRAWN_VARIANTS, type Moment, REST, type Scene } from './scene';
import { SoftwareRenderer } from './software';

const stipple = makeStipple(64);

function sceneOf(variant: Scene['variant'], invert = false): Scene {
  const cell = cellSize(variant, 4);
  return {
    variant,
    cols: cellsFor(1000, cell),
    rows: cellsFor(620, cell),
    cell,
    zones: [{ x: 300 / cell, y: 240 / cell, width: 400 / cell, height: 120 / cell }],
    invert,
    ...(variant === 'picture' ? { picture: makePicture('orbit'), stipple } : {}),
  };
}

const MOMENTS: readonly (readonly [string, Partial<Moment>])[] = [
  ['at rest', { time: 0 }],
  ['later', { time: 37.25 }],
  ['under the pointer', { time: 5.5, pointerX: 30, pointerY: 20, light: 0.8 }],
  ['with a ripple passing', { time: 9, rippleX: 20, rippleY: 100, rippleAge: 0.3 }],
  ['dissolving', { time: 12, dissolve: 0.45, originX: 125, originY: 90 }],
  ['gone', { time: 12, dissolve: 1, originX: 125, originY: 90 }],
];

/** These tests draw whole frames cell by cell: slow on a busy machine, never wrong for it. */
const SLOW = { timeout: 30_000 } as const;

describe.each(DRAWN_VARIANTS)('the %s backdrop in software', SLOW, (variant) => {
  const scene = sceneOf(variant);
  const renderer = new SoftwareRenderer(scene);
  const color = [10, 20, 30] as const;

  it.each(MOMENTS)('is the reference picture %s', (_, change) => {
    const moment = { ...REST, ...change };
    const expected = new Uint8ClampedArray(scene.cols * scene.rows * 4);
    const drawn = new Uint8ClampedArray(expected.length);
    renderFrame(scene, moment, color, expected);
    renderer.draw(moment, color, drawn);
    let different = 0;
    for (let index = 0; index < expected.length; index++) {
      if (expected[index] !== drawn[index]) different++;
    }
    expect(different).toBe(0);
  });

  it('draws the same frame twice, whatever came between', () => {
    const first = new Uint8ClampedArray(scene.cols * scene.rows * 4);
    const again = new Uint8ClampedArray(first.length);
    renderer.draw({ ...REST, time: 3 }, color, first);
    renderer.draw({ ...REST, time: 80, light: 1, pointerX: 4, pointerY: 4 }, color, again);
    renderer.draw({ ...REST, time: 3 }, color, again);
    expect(again).toEqual(first);
  });
});

describe('a person’s picture on a light theme', SLOW, () => {
  it('is the reference picture too', () => {
    const scene = sceneOf('picture', true);
    const moment = { ...REST, time: 4 };
    const expected = new Uint8ClampedArray(scene.cols * scene.rows * 4);
    const drawn = new Uint8ClampedArray(expected.length);
    renderFrame(scene, moment, [1, 2, 3], expected);
    new SoftwareRenderer(scene).draw(moment, [1, 2, 3], drawn);
    expect(drawn).toEqual(expected);
  });
});
