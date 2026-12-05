import type { DotRows } from '../grid.ts';

export interface MarkCandidate {
  readonly id: string;
  readonly note: string;
  readonly rows: DotRows;
}

/** The figures that were tried for the mark. Shown on the dev page only. */
export const MARK_CANDIDATES: readonly MarkCandidate[] = [
  {
    id: 'dome',
    note: 'A dome with two eyes. Compact, calm, reads as a being at any size.',
    rows: ['.......', '..###..', '.#####.', '.#.#.#.', '.#####.', '.#####.', '.......'],
  },
  {
    id: 'dome-low',
    note: 'The same dome with the eyes one row lower: softer, but closer to cute.',
    rows: ['.......', '..###..', '.#####.', '.#####.', '.#.#.#.', '.#####.', '.......'],
  },
  {
    id: 'capsule',
    note: 'Six rows tall and rounded below: an egg with eyes in its upper third.',
    rows: ['..###..', '.#####.', '.#.#.#.', '.#####.', '.#####.', '..###..', '.......'],
  },
  {
    id: 'tall',
    note: 'The dome with one more row of body.',
    rows: ['..###..', '.#####.', '.#.#.#.', '.#####.', '.#####.', '.#####.', '.......'],
  },
  {
    id: 'soft',
    note: 'The dome with dim dots easing its shoulders and a dim row beneath.',
    rows: ['.......', '.+###+.', '.#####.', '.#.#.#.', '.#####.', '.#####.', '..+++..'],
  },
  {
    id: 'lantern',
    note: 'A dim body with lit eyes. Striking when large, muddy when small.',
    rows: ['.......', '..+++..', '.+++++.', '.+#+#+.', '.+++++.', '.+++++.', '.......'],
  },
  {
    id: 'pebble',
    note: 'Rounded on both ends. The eyes sit in the middle and stop reading as eyes.',
    rows: ['.......', '..###..', '.#####.', '.#.#.#.', '.#####.', '..###..', '.......'],
  },
  {
    id: 'seal',
    note: 'A full disc with two wide, sleepy eyes. Heavy; needs the whole grid.',
    rows: ['..###..', '.#####.', '#######', '#..#..#', '#######', '.#####.', '..###..'],
  },
  {
    id: 'peek',
    note: 'A being rising from the lower edge. Charming in a tile, shapeless alone.',
    rows: ['.......', '.......', '..###..', '.#####.', '##.#.##', '#######', '#######'],
  },
  {
    id: 'hood',
    note: 'Two eyes inside an arch. Too many parts for sixteen pixels.',
    rows: ['..###..', '.#####.', '##...##', '#.#.#.#', '#.....#', '#.....#', '.......'],
  },
  {
    id: 'visor',
    note: 'The dome with one band for eyes. Reads as an object, not a being.',
    rows: ['.......', '..###..', '.#####.', '.#...#.', '.#####.', '.#####.', '.......'],
  },
  {
    id: 'orbit',
    note: 'A ring around a core. Clean but anonymous.',
    rows: ['..###..', '.#...#.', '#.....#', '#..#..#', '#.....#', '.#...#.', '..###..'],
  },
  {
    id: 'lattice',
    note: 'A diamond of alternating dots. The most dot-like, the least alive.',
    rows: ['...#...', '..#.#..', '.#.#.#.', '#.#.#.#', '.#.#.#.', '..#.#..', '...#...'],
  },
];
