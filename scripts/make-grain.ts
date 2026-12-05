/**
 * Generates the tiles of the `still` backdrop: a square of round dots that
 * repeats without a visible seam, one tile per dot size. The dots are placed
 * by the same stipple ranking the picture backdrop uses, so they keep their
 * distance from each other; nothing is drawn by hand and nothing comes from
 * elsewhere. Run: node scripts/make-grain.ts
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { makeStipple, STIPPLE_SIZE } from '../src/renderer/features/motif/backdrop/math.ts';

const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../src/renderer/features/motif/backdrop',
);
/** The share of the cells that carry a dot. */
const COVERAGE = 0.2;
const SAMPLES = 4;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** A grey picture with transparency: only the transparency matters to a mask. */
function png(size: number, alpha: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 4;
  const rows = Buffer.alloc((size * 2 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = y * (size * 2 + 1) + 1 + x * 2;
      rows[at] = 255;
      rows[at + 1] = alpha[y * size + x] ?? 0;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const ranks = makeStipple(STIPPLE_SIZE);
const limit = Math.round(COVERAGE * 256);

for (const cell of [3, 4, 5]) {
  const size = STIPPLE_SIZE * cell;
  const radius = cell * 0.38;
  const alpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const col = Math.floor(x / cell);
      const row = Math.floor(y / cell);
      const rank = ranks[row * STIPPLE_SIZE + col] ?? 255;
      if (rank >= limit) continue;
      // The first dots ranked are the strongest: the grain has a little depth.
      const strength = 0.5 + 0.5 * (1 - rank / limit);
      let inside = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const dx = x + (sx + 0.5) / SAMPLES - (col + 0.5) * cell;
          const dy = y + (sy + 0.5) / SAMPLES - (row + 0.5) * cell;
          if (dx * dx + dy * dy <= radius * radius) inside++;
        }
      }
      alpha[y * size + x] = Math.round((inside / (SAMPLES * SAMPLES)) * strength * 255);
    }
  }
  const file = resolve(OUT, `grain-${cell}.png`);
  const data = png(size, alpha);
  writeFileSync(file, data);
  console.log(`${file} ${size} x ${size}, ${data.length} bytes`);
}
