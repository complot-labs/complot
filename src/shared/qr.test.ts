import { describe, expect, it } from 'vitest';
import { formatBits, qrMatrix, reedSolomon, versionBits } from './qr';

/*
 * The encoder is checked against known answers from the standard, and every
 * code it draws is read back by a reader written here on its own: its own map
 * of the fixed patterns (alignment positions by formula, not the encoder's
 * table), the published format strings, the block layout of level M, and a
 * Reed–Solomon syndrome check instead of recomputing the codewords.
 */

/** Level M's format strings, mask 0 to 7, as the standard lists them (highest bit first). */
const FORMAT_M = [
  '101010000010010',
  '101000100100101',
  '101111001111100',
  '101101101001011',
  '100010111111001',
  '100000011001110',
  '100111110010111',
  '100101010100000',
];
/** Level M per version 1–10: blocks, and error correction codewords per block. */
const BLOCKS_M = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const EC_M = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function alignmentCentres(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const centres = [6];
  for (let i = count - 1, at = version * 4 + 10; i >= 1; i--, at -= step) centres[i] = at;
  return centres;
}

function isFixed(version: number, x: number, y: number): boolean {
  const n = version * 4 + 17;
  if (x < 9 && y < 9) return true;
  if (x >= n - 8 && y < 9) return true;
  if (x < 9 && y >= n - 8) return true;
  if (x === 6 || y === 6) return true;
  const centres = alignmentCentres(version);
  const last = centres.length - 1;
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      if (Math.abs(x - (centres[j] as number)) <= 2 && Math.abs(y - (centres[i] as number)) <= 2) {
        return true;
      }
    }
  }
  if (version >= 7) {
    if (x >= n - 11 && x < n - 8 && y < 6) return true;
    if (y >= n - 11 && y < n - 8 && x < 6) return true;
  }
  return false;
}

// GF(256) for the syndrome check.
const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, v = 1; i < 255; i++) {
  EXP[i] = v;
  LOG[v] = i;
  v = (v << 1) ^ (v & 0x80 ? 0x11d : 0);
  v &= 0xff;
}
const times = (a: number, b: number): number =>
  a === 0 || b === 0 ? 0 : (EXP[((LOG[a] as number) + (LOG[b] as number)) % 255] as number);

function syndromesAreZero(block: readonly number[], degree: number): boolean {
  for (let i = 0; i < degree; i++) {
    let value = 0;
    for (const word of block) value = times(value, EXP[i] as number) ^ word;
    if (value !== 0) return false;
  }
  return true;
}

/** Reads a code drawn by the encoder back into its text; throws on anything out of place. */
function read(matrix: readonly (readonly boolean[])[]): string {
  const n = matrix.length;
  const version = (n - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 10) throw new Error(`size ${n}`);
  const at = (x: number, y: number): boolean => (matrix[y] as readonly boolean[])[x] === true;

  // The finders, the timing lines and the dark module.
  for (const [cx, cy] of [
    [3, 3],
    [n - 4, 3],
    [3, n - 4],
  ] as const) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (at(cx + dx, cy + dy) !== (ring !== 2)) throw new Error('finder');
      }
    }
  }
  for (let i = 8; i < n - 8; i++) {
    if (at(i, 6) !== (i % 2 === 0) || at(6, i) !== (i % 2 === 0)) throw new Error('timing');
  }
  if (!at(8, n - 8)) throw new Error('dark module');

  // The format, both copies.
  let first = 0;
  let second = 0;
  const firstAt = (i: number): [number, number] =>
    i <= 5 ? [8, i] : i === 6 ? [8, 7] : i === 7 ? [8, 8] : i === 8 ? [7, 8] : [14 - i, 8];
  const secondAt = (i: number): [number, number] => (i < 8 ? [n - 1 - i, 8] : [8, n - 15 + i]);
  for (let i = 0; i < 15; i++) {
    if (at(...firstAt(i))) first |= 1 << i;
    if (at(...secondAt(i))) second |= 1 << i;
  }
  if (first !== second) throw new Error('format copies differ');
  const mask = FORMAT_M.indexOf(first.toString(2).padStart(15, '0'));
  if (mask < 0) throw new Error('format is not level M');

  // The data, in the two-column zigzag from the bottom right.
  const bits: boolean[] = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? n - 1 - step : step;
        if (isFixed(version, x, y)) continue;
        bits.push(at(x, y) !== (MASKS[mask] as (x: number, y: number) => boolean)(x, y));
      }
    }
  }
  const total = Math.floor(bits.length / 8);
  const words: number[] = [];
  for (let i = 0; i < total; i++) {
    let word = 0;
    for (let k = 0; k < 8; k++) word = (word << 1) | (bits[i * 8 + k] ? 1 : 0);
    words.push(word);
  }

  // The blocks, out of their interleaving, each checked.
  const blocks = BLOCKS_M[version - 1] as number;
  const degree = EC_M[version - 1] as number;
  const short = blocks - (total % blocks);
  const shortData = Math.floor(total / blocks) - degree;
  const dataOf = (b: number): number => shortData + (b < short ? 0 : 1);
  const parts: number[][] = Array.from({ length: blocks }, () => []);
  let k = 0;
  for (let i = 0; i < shortData + 1; i++) {
    for (let b = 0; b < blocks; b++)
      if (i < dataOf(b)) (parts[b] as number[]).push(words[k++] as number);
  }
  for (let i = 0; i < degree; i++) {
    for (let b = 0; b < blocks; b++) (parts[b] as number[]).push(words[k++] as number);
  }
  const data: number[] = [];
  parts.forEach((part, b) => {
    if (!syndromesAreZero(part, degree)) throw new Error(`block ${b} does not check`);
    data.push(...part.slice(0, dataOf(b)));
  });

  // Byte mode, its count, the bytes.
  const stream = data.flatMap((word) => Array.from({ length: 8 }, (_, i) => (word >> (7 - i)) & 1));
  const take = (length: number, from: number): number =>
    stream.slice(from, from + length).reduce((value, b) => (value << 1) | b, 0);
  if (take(4, 0) !== 0b0100) throw new Error('not byte mode');
  const countBits = version < 10 ? 8 : 16;
  const count = take(countBits, 4);
  const bytes = Array.from({ length: count }, (_, i) => take(8, 4 + countBits + i * 8));
  return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
}

describe('the pieces, against the standard', () => {
  it('Reed–Solomon: the worked example of version 1-M', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(reedSolomon(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it('the format strings of level M', () => {
    FORMAT_M.forEach((bits, mask) => {
      expect(formatBits(mask).toString(2).padStart(15, '0')).toBe(bits);
    });
  });

  it('the version strings', () => {
    expect(versionBits(7)).toBe(0x07c94);
    expect(versionBits(8)).toBe(0x085bc);
    expect(versionBits(10)).toBe(0x0a4d3);
  });
});

describe('qrMatrix, read back by a reader of its own', () => {
  it('the link a dev server announces', () => {
    const link = 'exp://192.168.1.5:8081';
    const matrix = qrMatrix(link);
    expect(matrix?.length).toBe(25);
    expect(read(matrix as boolean[][])).toBe(link);
  });

  it('every version it draws, with a mask of its choosing', () => {
    // 14 bytes fill version 1; each longer text moves to the next version up to 10.
    const lengths = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
    lengths.forEach((length, index) => {
      const text = `exp://${'a'.repeat(length - 6)}`;
      const matrix = qrMatrix(text) as boolean[][];
      expect(matrix.length).toBe((index + 1) * 4 + 17);
      expect(read(matrix)).toBe(text);
    });
  });

  it('text beyond ASCII, as UTF-8 bytes', () => {
    const text = 'exp://teléfono.local:8081/año';
    expect(read(qrMatrix(text) as boolean[][])).toBe(text);
  });

  it('the reader is not lenient: one module flipped, or the format, and it refuses', () => {
    const matrix = qrMatrix('exp://192.168.1.5:8081') as boolean[][];
    const flipped = matrix.map((row) => [...row]);
    // A data module in the bottom-right corner, the first one laid.
    (flipped[24] as boolean[])[24] = !(flipped[24] as boolean[])[24];
    expect(() => read(flipped)).toThrow(/does not check/);
    const format = matrix.map((row) => [...row]);
    (format[8] as boolean[])[0] = !(format[8] as boolean[])[0];
    expect(() => read(format)).toThrow(/format/);
  });

  it('nothing for a text past version 10', () => {
    expect(qrMatrix('x'.repeat(214))).toBeNull();
  });
});
