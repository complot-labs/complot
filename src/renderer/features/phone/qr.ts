/**
 * A QR code of an address, as rows of dark and light: byte mode, level M (a quarter of it may be
 * covered by a glare and it still reads), versions 1 to 10, which hold up to 213 bytes. Written
 * after ISO/IEC 18004; `qr.test.ts` reads it back.
 */

/** By version: check bytes of each block, and the data bytes of every block. */
const BLOCKS: readonly (readonly [checks: number, blocks: readonly number[]])[] = [
  [10, [16]],
  [16, [28]],
  [26, [44]],
  [18, [32, 32]],
  [24, [43, 43]],
  [16, [27, 27, 27, 27]],
  [18, [31, 31, 31, 31]],
  [22, [38, 38, 39, 39]],
  [22, [36, 36, 36, 37, 37]],
  [26, [43, 43, 43, 43, 44]],
];
/** By version: where the small squares stand, on both ways. */
const MARKS: readonly (readonly number[])[] = [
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

type Grid = boolean[][];

const EXP = new Uint8Array(255);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}
const times = (a: number, b: number): number =>
  a === 0 || b === 0 ? 0 : (EXP[((LOG[a] ?? 0) + (LOG[b] ?? 0)) % 255] ?? 0);

/** The check bytes of one block (Reed–Solomon). */
function checksOf(data: readonly number[], count: number): number[] {
  let poly = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((value, at) => {
      next[at] = (next[at] ?? 0) ^ value;
      next[at + 1] = (next[at + 1] ?? 0) ^ times(value, EXP[i] ?? 0);
    });
    poly = next;
  }
  const rest = [...data, ...new Array<number>(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i] ?? 0;
    poly.forEach((value, at) => {
      rest[i + at] = (rest[i + at] ?? 0) ^ times(value, lead);
    });
  }
  return rest.slice(data.length);
}

/** `value` followed by the remainder that lets a reader mend it. */
function withRemainder(value: number, bits: number, by: number): number {
  let rest = value << bits;
  const top = 31 - Math.clz32(by);
  for (let i = 31 - Math.clz32(rest || 1); i >= top; i--) {
    if ((rest >> i) & 1) rest ^= by << (i - top);
  }
  return (value << bits) | rest;
}

const MASKS: readonly ((row: number, col: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Every byte of the symbol, data and checks, in the order they are laid. */
function bytesOf(bytes: Uint8Array, version: number): number[] {
  const [checks, sizes] = BLOCKS[version - 1] ?? [0, []];
  const room = sizes.reduce((sum, size) => sum + size, 0);
  const bits: number[] = [];
  const put = (value: number, count: number): void => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) put(byte, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  }
  for (let pad = 0; data.length < room; pad++) data.push(pad % 2 === 0 ? 0xec : 0x11);

  let from = 0;
  const blocks = sizes.map((size) => {
    const block = data.slice(from, from + size);
    from += size;
    return { block, checks: checksOf(block, checks) };
  });
  const out: number[] = [];
  for (let i = 0; i < Math.max(...sizes); i++) {
    for (const { block } of blocks) if (i < block.length) out.push(block[i] ?? 0);
  }
  for (let i = 0; i < checks; i++) for (const one of blocks) out.push(one.checks[i] ?? 0);
  return out;
}

/** What is not data: the squares, the lines between them, and the version. */
function frameOf(version: number): { grid: Grid; taken: Grid } {
  const size = version * 4 + 17;
  const make = (): Grid => Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const grid = make();
  const taken = make();
  const set = (row: number, col: number, dark: boolean): void => {
    if (row < 0 || col < 0 || row >= size || col >= size) return;
    (grid[row] as boolean[])[col] = dark;
    (taken[row] as boolean[])[col] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const marks = MARKS[version - 1] ?? [];
  const last = marks.length - 1;
  marks.forEach((row, r) => {
    marks.forEach((col, c) => {
      if ((r === 0 && c === 0) || (r === 0 && c === last) || (r === last && c === 0)) return;
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++)
          set(row + y, col + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
      }
    });
  });
  const corners: readonly (readonly [number, number])[] = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];
  for (const [top, left] of corners) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(top + r, left + c, ring !== 2 && ring <= 3);
      }
    }
  }
  // Kept for the format, written with each mask.
  for (let i = 0; i < 9; i++) {
    set(8, i, i === 6);
    set(i, 8, i === 6);
    if (i < 8) {
      set(8, size - 1 - i, false);
      set(size - 1 - i, 8, i === 7);
    }
  }
  if (version >= 7) {
    const said = withRemainder(version, 12, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const dark = ((said >> i) & 1) === 1;
      set(Math.floor(i / 3), size - 11 + (i % 3), dark);
      set(size - 11 + (i % 3), Math.floor(i / 3), dark);
    }
  }
  return { grid, taken };
}

function writeFormat(grid: Grid, mask: number): void {
  const size = grid.length;
  // Level M is 00: the five bits are the mask's.
  const said = withRemainder(mask, 10, 0x537) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = ((said >> i) & 1) === 1;
    const down = i < 6 ? i : i < 8 ? i + 1 : size - 15 + i;
    const across = i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i;
    (grid[down] as boolean[])[8] = dark;
    (grid[8] as boolean[])[across] = dark;
  }
}

/** How hard it is to read: long runs, large patches, false corners, more of one than the other. */
function penalty(grid: Grid): number {
  const size = grid.length;
  const at = (row: number, col: number): boolean => grid[row]?.[col] === true;
  let sum = 0;
  let dark = 0;
  for (const turned of [false, true]) {
    for (let line = 0; line < size; line++) {
      let run = 0;
      let bits = '';
      for (let i = 0; i < size; i++) {
        const now = turned ? at(i, line) : at(line, i);
        const before = i > 0 && (turned ? at(i - 1, line) : at(line, i - 1));
        run = i > 0 && now === before ? run + 1 : 1;
        if (run === 5) sum += 3;
        else if (run > 5) sum += 1;
        bits += now ? '1' : '0';
        if (!turned && now) dark++;
      }
      for (let i = 0; i + 11 <= size; i++) {
        const part = bits.slice(i, i + 11);
        if (part === '10111010000' || part === '00001011101') sum += 40;
      }
    }
  }
  for (let row = 0; row < size - 1; row++) {
    for (let col = 0; col < size - 1; col++) {
      const first = at(row, col);
      if (
        at(row, col + 1) === first &&
        at(row + 1, col) === first &&
        at(row + 1, col + 1) === first
      ) {
        sum += 3;
      }
    }
  }
  return sum + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

export function qrOf(text: string): readonly (readonly boolean[])[] {
  const bytes = new TextEncoder().encode(text);
  const version =
    BLOCKS.findIndex(([, sizes], at) => {
      const room = sizes.reduce((sum, size) => sum + size, 0);
      return bytes.length + (at < 9 ? 2 : 3) <= room;
    }) + 1;
  if (version === 0) throw new Error('The address is too long for a QR');
  const { grid, taken } = frameOf(version);
  const size = grid.length;
  const all = bytesOf(bytes, version);
  let at = 0;
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (taken[row]?.[col] === true) continue;
        (grid[row] as boolean[])[col] = (((all[at >> 3] ?? 0) >> (7 - (at & 7))) & 1) === 1;
        at++;
      }
    }
    up = !up;
  }
  let best: Grid = grid;
  let least = Number.POSITIVE_INFINITY;
  MASKS.forEach((mask, number) => {
    const masked = grid.map((line, row) =>
      line.map((dark, col) => (taken[row]?.[col] === true ? dark : dark !== mask(row, col))),
    );
    writeFormat(masked, number);
    const cost = penalty(masked);
    if (cost < least) {
      least = cost;
      best = masked;
    }
  });
  return best;
}
