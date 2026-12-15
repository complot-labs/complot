import { describe, expect, it } from 'vitest';
import { renderFrame } from './math';
import { cellSize, cellsFor, type Moment, REST, type Scene } from './scene';
import { SoftwareRenderer } from './software';

function sceneOf(): Scene {
  const cell = cellSize(4);
  return {
    cols: cellsFor(1000, cell),
    rows: cellsFor(620, cell),
    cell,
    zones: [{ x: 300 / cell, y: 240 / cell, width: 400 / cell, height: 120 / cell }],
  };
}

const MOMENTS: readonly (readonly [string, Partial<Moment>])[] = [
  ['at rest', { time: 0 }],
  ['later', { time: 37.25 }],
  ['under the pointer', { time: 5.5, pointerX: 30, pointerY: 20, light: 0.8 }],
  ['with a wave passing', { time: 9, waves: [{ x: 20, y: 30, age: 0.3 }] }],
  [
    'with three waves crossing',
    {
      time: 9,
      waves: [
        { x: 20, y: 30, age: 1.9 },
        { x: 50, y: 10, age: 0.8 },
        { x: 60, y: 40, age: 0.05 },
      ],
    },
  ],
  ['dissolving', { time: 12, dissolve: 0.45, originX: 36, originY: 22 }],
  ['gone', { time: 12, dissolve: 1, originX: 36, originY: 22 }],
];

/** These tests draw whole frames cell by cell: slow on a busy machine, never wrong for it. */
const SLOW = { timeout: 30_000 } as const;

describe('the background in software', SLOW, () => {
  const scene = sceneOf();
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
