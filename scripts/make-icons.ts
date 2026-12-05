/**
 * Generates every icon file from the one definition of the mark
 * (src/renderer/features/motif/mark/definition.ts), so the repository holds no
 * hand-made image.
 *
 *   node scripts/make-icons.ts
 *
 * Writes into resources/:
 *   icon.ico                       the app icon, 16 to 256 px
 *   icon.png, icons/icon-<n>.png   the same as PNG (512 px, and each size) for installers
 *   icon.svg                       the same as a vector
 *   tray-on-dark.ico, tray-on-light.ico              the tray glyph for each taskbar theme
 *   tray-on-dark-attention.ico, tray-on-light-attention.ico   the same with the attention dot
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { cropRows, readDots } from '../src/renderer/features/motif/grid.ts';
import {
  ICON_FRAMES,
  ICON_INK,
  ICON_SIZES,
  ICON_TILE,
  type IconSize,
  MARK,
  TRAY_ATTENTION,
  TRAY_INK,
  TRAY_SIZES,
  type TrayTone,
} from '../src/renderer/features/motif/mark/definition.ts';
import {
  drawGlyphIcon,
  drawTileIcon,
  type Pixels,
  TILE_CURVE,
} from '../src/renderer/features/motif/mark/raster.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../resources');

interface Picture {
  readonly size: number;
  readonly pixels: Pixels;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

function png({ size, pixels }: Picture): Buffer {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    Buffer.from(pixels.buffer, y * size * 4, size * 4).copy(raw, y * stride + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A 32-bit bitmap as icon files store it: bottom-up BGRA, then the 1-bit mask. */
function bitmap({ size, pixels }: Picture): Buffer {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // image and mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const color = Buffer.alloc(size * size * 4);
  const maskStride = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskStride * size);
  for (let y = 0; y < size; y++) {
    const row = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = (row * size + x) * 4;
      color[to] = pixels[from + 2] ?? 0;
      color[to + 1] = pixels[from + 1] ?? 0;
      color[to + 2] = pixels[from] ?? 0;
      color[to + 3] = pixels[from + 3] ?? 0;
      if ((pixels[from + 3] ?? 0) === 0) {
        const at = row * maskStride + (x >> 3);
        mask[at] = (mask[at] ?? 0) | (0x80 >> (x & 7));
      }
    }
  }
  return Buffer.concat([header, color, mask]);
}

/** Bitmaps below 256 px and PNG at 256: the layout every Windows reader accepts. */
function ico(pictures: readonly Picture[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pictures.length, 4);
  const bodies = pictures.map((picture) => (picture.size >= 256 ? png(picture) : bitmap(picture)));
  let offset = 6 + pictures.length * 16;
  const entries = pictures.map((picture, index) => {
    const body = bodies[index] ?? Buffer.alloc(0);
    const entry = Buffer.alloc(16);
    entry[0] = picture.size >= 256 ? 0 : picture.size;
    entry[1] = picture.size >= 256 ? 0 : picture.size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(body.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += body.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...bodies]);
}

const hex = (color: readonly number[]): string =>
  `#${color.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
const trim = (value: number): string => String(Math.round(value * 100) / 100);

/** The 256 px icon as a vector, from the same frame the bitmaps use. */
function svg(): string {
  const size = 256;
  const { tile, at, pitch, dot } = ICON_FRAMES[size];
  const half = tile / 2;
  const center = at + half;
  const outline = (radius: number): string => {
    const points: string[] = [];
    const steps = 96;
    for (let step = 0; step < steps; step++) {
      const angle = (step / steps) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = center + radius * Math.sign(cos) * Math.abs(cos) ** (2 / TILE_CURVE);
      const y = center + radius * Math.sign(sin) * Math.abs(sin) ** (2 / TILE_CURVE);
      points.push(`${trim(x)} ${trim(y)}`);
    }
    return `M${points.join('L')}Z`;
  };
  const figure = cropRows(MARK);
  const lit = new Set(readDots(MARK).map((each) => `${each.col},${each.row}`));
  const firstCol = Math.min(...readDots(MARK).map((each) => each.col));
  const firstRow = Math.min(...readDots(MARK).map((each) => each.row));
  const x0 = at + (tile - (((figure[0]?.length ?? 0) - 1) * pitch + dot)) / 2;
  const y0 = at + (tile - ((figure.length - 1) * pitch + dot)) / 2;
  const circles: string[] = [];
  MARK.forEach((line, row) => {
    for (let col = 0; col < line.length; col++) {
      const cx = x0 + (col - firstCol) * pitch + dot / 2;
      const cy = y0 + (row - firstRow) * pitch + dot / 2;
      const on = lit.has(`${col},${row}`);
      circles.push(
        `<circle cx="${trim(cx)}" cy="${trim(cy)}" r="${dot / 2}"${on ? '' : ` opacity="${ICON_TILE.unlit}"`}/>`,
      );
    }
  });
  const rim = Math.max(1, size / 128);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    '<title>Complot</title>',
    '<defs>',
    `<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(ICON_TILE.top)}"/><stop offset="1" stop-color="${hex(ICON_TILE.bottom)}"/></linearGradient>`,
    `<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(ICON_TILE.rim)}" stop-opacity="${ICON_TILE.rimTop}"/><stop offset="1" stop-color="${hex(ICON_TILE.rim)}" stop-opacity="${ICON_TILE.rimBottom}"/></linearGradient>`,
    '</defs>',
    `<path d="${outline(half)}" fill="url(#tile)"/>`,
    `<path d="${outline(half - rim / 2)}" fill="none" stroke="url(#rim)" stroke-width="${rim}"/>`,
    `<g fill="${hex(ICON_INK)}">${circles.join('')}</g>`,
    '</svg>',
    '',
  ].join('\n');
}

const appIcon = (size: IconSize): Picture => ({
  size,
  pixels: drawTileIcon(MARK, size, ICON_TILE, ICON_FRAMES[size]),
});

const trayIcon = (tone: TrayTone, attention: boolean): Buffer =>
  ico(
    TRAY_SIZES.map((size) => ({
      size,
      pixels: drawGlyphIcon(
        MARK,
        size,
        TRAY_INK[tone],
        attention ? { color: TRAY_ATTENTION[tone] } : undefined,
      ),
    })),
  );

const written: string[] = [];
function write(name: string, data: Buffer | string): void {
  const file = join(OUT, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  written.push(name);
}

const frames = ICON_SIZES.map(appIcon);
write('icon.ico', ico(frames));
write('icon.png', png(appIcon(512)));
for (const frame of frames) write(`icons/icon-${frame.size}.png`, png(frame));
write('icon.svg', svg());
for (const tone of ['on-dark', 'on-light'] as const) {
  write(`tray-${tone}.ico`, trayIcon(tone, false));
  write(`tray-${tone}-attention.ico`, trayIcon(tone, true));
}
process.stdout.write(`wrote ${written.length} files to resources/: ${written.join(', ')}\n`);
