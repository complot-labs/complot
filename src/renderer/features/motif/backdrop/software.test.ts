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
  ['at rest', {}],
  ['with a swell coming up', { waves: [{ x: 20, y: 30, age: 0.1 }] }],
  [
    'with three swells alive',
    {
      waves: [
        { x: 20, y: 30, age: 1.9 },
        { x: 50, y: 10, age: 0.8 },
        { x: 60, y: 40, age: 0.05 },
      ],
    },
  ],
  ['dissolving', { dissolve: 0.45, originX: 36, originY: 22 }],
  ['gone', { dissolve: 1, originX: 36, originY: 22 }],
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
    renderer.draw(REST, color, first);
    renderer.draw({ ...REST, waves: [{ x: 4, y: 4, age: 0.5 }] }, color, again);
    renderer.draw(REST, color, again);
    expect(again).toEqual(first);
  });
});
