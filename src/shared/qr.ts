/**
 * A QR code drawn locally: the text in byte mode (UTF-8), error correction
 * level M (about 15 % of the code can be lost), the smallest of versions 1–10
 * that holds it (up to 213 bytes). Written from the standard (ISO/IEC 18004);
 * nothing is sent anywhere to draw one.
 *
 * `qrMatrix(text)` returns the dark modules, row by row, without the quiet
 * zone (the drawing adds four modules of light around it).
 */

/** Per version, level M: [error correction codewords per block, [blocks, data codewords][]]. */
const LEVEL_M: readonly (readonly [number, readonly (readonly [number, number])[]])[] = [
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [
    22,
    [
      [2, 38],
      [2, 39],
    ],
  ],
  [
    22,
    [
      [3, 36],
      [2, 37],
    ],
  ],
  [
    26,
    [
      [4, 43],
      [1, 44],
    ],
  ],
];

/** Centres of the alignment patterns per version (row and column alike). */
const ALIGNMENT: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

export const QR_MAX_VERSION = LEVEL_M.length;

// ------------------------------------------------------------- GF(256)

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let value = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = value;
    LOG[value] = i;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] as number;
}

function multiply(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : (EXP[(LOG[a] as number) + (LOG[b] as number)] as number);
}

/** The error correction codewords of a block (Reed–Solomon over GF(256), polynomial 0x11D). */
export function reedSolomon(data: readonly number[], degree: number): number[] {
  // The generator: the product of (x − α^i) for i below the degree, highest power first.
  let generator = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(generator.length + 1).fill(0);
    for (let j = 0; j < generator.length; j++) {
      next[j] = (next[j] as number) ^ (generator[j] as number);
      next[j + 1] = (next[j + 1] as number) ^ multiply(generator[j] as number, EXP[i] as number);
    }
    generator = next;
  }
  const remainder = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ (remainder[0] as number);
    remainder.shift();
    remainder.push(0);
    for (let i = 0; i < degree; i++) {
      remainder[i] = (remainder[i] as number) ^ multiply(generator[i + 1] as number, factor);
    }
  }
  return remainder;
}

/** The 15 format bits for level M and a mask, highest bit first in the number. */
export function formatBits(mask: number): number {
  const data = (0b00 << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  return ((data << 10) | remainder) ^ 0x5412;
}

/** The 18 version bits (versions 7 and up). */
export function versionBits(version: number): number {
  let remainder = version;
  for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  return (version << 12) | remainder;
}

const bit = (value: number, index: number): boolean => ((value >>> index) & 1) !== 0;

// ----------------------------------------------------------- the symbol

interface Grid {
  readonly size: number;
  readonly dark: boolean[][];
  /** Finder, timing, alignment, format and version modules: data never goes there. */
  readonly fixed: boolean[][];
}

function blankGrid(version: number): Grid {
  const size = version * 4 + 17;
  const rows = () => Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  return { size, dark: rows(), fixed: rows() };
}

function setFixed(grid: Grid, x: number, y: number, dark: boolean): void {
  (grid.dark[y] as boolean[])[x] = dark;
  (grid.fixed[y] as boolean[])[x] = true;
}

function drawFunctionPatterns(grid: Grid, version: number): void {
  const { size } = grid;
  for (let i = 0; i < size; i++) {
    setFixed(grid, 6, i, i % 2 === 0);
    setFixed(grid, i, 6, i % 2 === 0);
  }
  const finder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        setFixed(grid, x, y, ring !== 2 && ring !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  const centres = ALIGNMENT[version - 1] as readonly number[];
  for (const cy of centres) {
    for (const cx of centres) {
      // Not over a finder: the three corners that hold one.
      const corner =
        (cx === 6 && cy === 6) ||
        (cx === 6 && cy === centres.at(-1)) ||
        (cx === centres.at(-1) && cy === 6);
      if (corner) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFixed(grid, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // Reserved now, written once the mask is known.
  drawFormat(grid, 0);
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFixed(grid, a, b, bit(bits, i));
      setFixed(grid, b, a, bit(bits, i));
    }
  }
}

function drawFormat(grid: Grid, mask: number): void {
  const { size } = grid;
  const bits = formatBits(mask);
  for (let i = 0; i <= 5; i++) setFixed(grid, 8, i, bit(bits, i));
  setFixed(grid, 8, 7, bit(bits, 6));
  setFixed(grid, 8, 8, bit(bits, 7));
  setFixed(grid, 7, 8, bit(bits, 8));
  for (let i = 9; i < 15; i++) setFixed(grid, 14 - i, 8, bit(bits, i));
  for (let i = 0; i < 8; i++) setFixed(grid, size - 1 - i, 8, bit(bits, i));
  for (let i = 8; i < 15; i++) setFixed(grid, 8, size - 15 + i, bit(bits, i));
  // The one module that is always dark.
  setFixed(grid, 8, size - 8, true);
}

/** Lays the codewords in the two-column zigzag, from the bottom right, skipping the timing column. */
function placeData(grid: Grid, codewords: readonly number[]): void {
  const { size } = grid;
  const total = codewords.length * 8;
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - step : step;
        if ((grid.fixed[y] as boolean[])[x]) continue;
        // Bits past the last codeword (the remainder bits) stay light.
        const dark = index < total && bit(codewords[index >>> 3] as number, 7 - (index & 7));
        (grid.dark[y] as boolean[])[x] = dark;
        index++;
      }
    }
  }
}

export function maskAt(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function applyMask(grid: Grid, mask: number): void {
  for (let y = 0; y < grid.size; y++) {
    const row = grid.dark[y] as boolean[];
    const fixed = grid.fixed[y] as boolean[];
    for (let x = 0; x < grid.size; x++) {
      if (!fixed[x] && maskAt(mask, x, y)) row[x] = !row[x];
    }
  }
}

/** The standard's penalty: long runs, 2 × 2 blocks, finder-like patterns, and dark balance. */
function penalty(dark: readonly (readonly boolean[])[]): number {
  const size = dark.length;
  let score = 0;
  const lines: boolean[][] = [];
  for (let i = 0; i < size; i++) {
    lines.push([...(dark[i] as boolean[])]);
    lines.push(dark.map((row) => row[i] as boolean));
  }
  const finderLike = [true, false, true, true, true, false, true];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    for (let i = 0; i + 7 <= size; i++) {
      if (!finderLike.every((value, k) => line[i + k] === value)) continue;
      const before = i >= 4 && [1, 2, 3, 4].every((k) => line[i - k] === false);
      const after = i + 11 <= size && [7, 8, 9, 10].every((k) => line[i + k] === false);
      if (before || after) score += 40;
    }
  }
  let darkCount = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = (dark[y] as boolean[])[x];
      if (value) darkCount++;
      if (x + 1 < size && y + 1 < size) {
        const same =
          value === (dark[y] as boolean[])[x + 1] &&
          value === (dark[y + 1] as boolean[])[x] &&
          value === (dark[y + 1] as boolean[])[x + 1];
        if (same) score += 3;
      }
    }
  }
  const total = size * size;
  score += (Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/** The data codewords: byte mode, its count, the bytes, the terminator and the padding. */
function dataCodewords(bytes: Uint8Array, version: number, capacity: number): number[] {
  const bits: boolean[] = [];
  const push = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) bits.push(bit(value, i));
  };
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  const room = capacity * 8;
  push(0, Math.min(4, room - bits.length));
  while (bits.length % 8 !== 0) bits.push(false);
  const words: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let word = 0;
    for (let k = 0; k < 8; k++) word = (word << 1) | (bits[i + k] ? 1 : 0);
    words.push(word);
  }
  for (let pad = 0; words.length < capacity; pad++) words.push(pad % 2 === 0 ? 0xec : 0x11);
  return words;
}

/** The blocks of a version, each with its data and error correction codewords, then interleaved. */
export function interleave(data: readonly number[], version: number): number[] {
  const [degree, groups] = LEVEL_M[version - 1] as (typeof LEVEL_M)[number];
  const blocks: { data: number[]; ec: number[] }[] = [];
  let at = 0;
  for (const [count, length] of groups) {
    for (let n = 0; n < count; n++) {
      const part = data.slice(at, at + length);
      at += length;
      blocks.push({ data: part, ec: reedSolomon(part, degree) });
    }
  }
  const out: number[] = [];
  const longest = Math.max(...blocks.map((block) => block.data.length));
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.data.length) out.push(block.data[i] as number);
  }
  for (let i = 0; i < degree; i++) for (const block of blocks) out.push(block.ec[i] as number);
  return out;
}

export function capacityOf(version: number): number {
  const [, groups] = LEVEL_M[version - 1] as (typeof LEVEL_M)[number];
  return groups.reduce((sum, [count, length]) => sum + count * length, 0);
}

/** The code for a text, as rows of dark modules; null when it does not fit version 10. */
export function qrMatrix(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  for (; version <= QR_MAX_VERSION; version++) {
    const needed = 4 + (version < 10 ? 8 : 16) + bytes.length * 8;
    if (needed <= capacityOf(version) * 8) break;
  }
  if (version > QR_MAX_VERSION) return null;
  const codewords = interleave(dataCodewords(bytes, version, capacityOf(version)), version);
  let best: { grid: Grid; score: number } | null = null;
  for (let mask = 0; mask < 8; mask++) {
    const grid = blankGrid(version);
    drawFunctionPatterns(grid, version);
    placeData(grid, codewords);
    applyMask(grid, mask);
    drawFormat(grid, mask);
    const score = penalty(grid.dark);
    if (best === null || score < best.score) best = { grid, score };
  }
  return (best as { grid: Grid }).grid.dark;
}
