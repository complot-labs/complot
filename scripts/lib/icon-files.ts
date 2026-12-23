/**
 * Every icon file of the app, computed from the one definition of the mark
 * (src/renderer/features/motif/mark/definition.ts). `scripts/make-icons.ts`
 * writes them into resources/; the test reads them back and checks the
 * committed files are exactly these.
 *
 *   icon.ico                       the app icon, 16 to 256 px
 *   icon.png, icons/icon-<n>.png   the same as PNG (512 px, and each size) for installers
 *   icon.svg                       the same as a vector
 *   tray-on-dark.ico, tray-on-light.ico              the mark alone, for each taskbar theme
 *   tray-on-dark-attention.ico, tray-on-light-attention.ico   the same with the disc lit
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import {
  GLYPH_FRAMES,
  ICON_FRAMES,
  ICON_INK,
  ICON_SIZES,
  ICON_TILE,
  type IconSize,
  type MarkDrawing,
  markPath,
  scaledMark,
  TRAY_ATTENTION,
  TRAY_INK,
  TRAY_SIZES,
  type TrayTone,
} from '../../src/renderer/features/motif/mark/definition.ts';
import {
  drawGlyph,
  drawTileIcon,
  type Pixels,
  TILE_CURVE,
} from '../../src/renderer/features/motif/mark/raster.ts';

export interface Picture {
  readonly size: number;
  readonly pixels: Pixels;
}

export interface IconFile {
  /** Path under resources/. */
  readonly name: string;
  readonly data: Buffer;
}

// ------------------------------------------------------------------ writing

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function png({ size, pixels }: Picture): Buffer {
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
    PNG_SIGNATURE,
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
export function ico(pictures: readonly Picture[]): Buffer {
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

// ------------------------------------------------------------------ reading (our own files)

/** Reads a PNG this module wrote: 8-bit RGBA, not interlaced, no row filters. */
export function readPng(data: Buffer): Picture {
  if (!data.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG');
  let at = 8;
  let size = 0;
  const parts: Buffer[] = [];
  while (at < data.length) {
    const length = data.readUInt32BE(at);
    const type = data.toString('ascii', at + 4, at + 8);
    const body = data.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      size = body.readUInt32BE(0);
      if (body.readUInt32BE(4) !== size || body[8] !== 8 || body[9] !== 6 || body[12] !== 0) {
        throw new Error('unexpected PNG layout');
      }
    } else if (type === 'IDAT') {
      parts.push(body);
    }
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const pixels: Pixels = new Uint8ClampedArray(size * size * 4);
  const stride = size * 4 + 1;
  for (let y = 0; y < size; y++) {
    if (raw[y * stride] !== 0) throw new Error('unexpected PNG row filter');
    pixels.set(raw.subarray(y * stride + 1, (y + 1) * stride), y * size * 4);
  }
  return { size, pixels };
}

/** Reads an icon file this module wrote: its pictures, in file order. */
export function readIco(data: Buffer): Picture[] {
  const count = data.readUInt16LE(4);
  const pictures: Picture[] = [];
  for (let index = 0; index < count; index++) {
    const entry = 6 + index * 16;
    const length = data.readUInt32LE(entry + 8);
    const offset = data.readUInt32LE(entry + 12);
    const body = data.subarray(offset, offset + length);
    if (body.subarray(0, 8).equals(PNG_SIGNATURE)) {
      pictures.push(readPng(body));
      continue;
    }
    const size = body.readInt32LE(4);
    const pixels: Pixels = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) {
      const row = size - 1 - y;
      for (let x = 0; x < size; x++) {
        const from = 40 + (row * size + x) * 4;
        const to = (y * size + x) * 4;
        pixels[to] = body[from + 2] ?? 0;
        pixels[to + 1] = body[from + 1] ?? 0;
        pixels[to + 2] = body[from] ?? 0;
        pixels[to + 3] = body[from + 3] ?? 0;
      }
    }
    pictures.push({ size, pixels });
  }
  return pictures;
}

// ------------------------------------------------------------------ the files

const hex = (color: readonly number[]): string =>
  `#${color.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
const trim = (value: number): string => String(Math.round(value * 1000) / 1000);

/** The 256 px icon as a vector, from the same frame the bitmaps use. */
function svg(): string {
  const size = 256;
  const { tile, at, mark } = ICON_FRAMES[size];
  const half = tile / 2;
  const center = at + half;
  const outline = (radius: number): string => {
    const points: string[] = [];
    const steps = 192;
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
  const rim = Math.max(1, size / 128);
  const stop = (offset: number, opacity: number): string =>
    `<stop offset="${offset}" stop-color="${hex(ICON_TILE.rim)}" stop-opacity="${opacity}"/>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    '<title>Complot</title>',
    '<defs>',
    `<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(ICON_TILE.top)}"/><stop offset="1" stop-color="${hex(ICON_TILE.bottom)}"/></linearGradient>`,
    `<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">${stop(0, ICON_TILE.rimTop)}${stop(0.5, ICON_TILE.rimMiddle)}${stop(1, ICON_TILE.rimBottom)}</linearGradient>`,
    '</defs>',
    `<path d="${outline(half)}" fill="url(#tile)"/>`,
    `<path d="${outline(half - rim / 2)}" fill="none" stroke="url(#rim)" stroke-width="${rim}"/>`,
    `<path d="${markPath(mark)}" fill="${hex(ICON_INK)}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

export const appIcon = (size: IconSize): Picture => ({
  size,
  pixels: drawTileIcon(size, ICON_FRAMES[size], ICON_TILE),
});

export const trayIcon = (tone: TrayTone, attention: boolean, size: number): Picture => {
  const mark = (GLYPH_FRAMES as Readonly<Record<number, MarkDrawing>>)[size];
  if (mark === undefined) throw new Error(`no tray drawing for ${size} px`);
  return {
    size,
    pixels: drawGlyph(
      size,
      mark,
      TRAY_INK[tone],
      attention ? TRAY_ATTENTION[tone] : TRAY_INK[tone],
    ),
  };
};

/** Every file, in the order the script writes them. */
export function iconFiles(): IconFile[] {
  const files: IconFile[] = [];
  const frames = ICON_SIZES.map(appIcon);
  files.push({ name: 'icon.ico', data: ico(frames) });
  files.push({ name: 'icon.png', data: png(appIcon(512)) });
  for (const frame of frames)
    files.push({ name: `icons/icon-${frame.size}.png`, data: png(frame) });
  files.push({ name: 'icon.svg', data: Buffer.from(svg()) });
  for (const tone of ['on-dark', 'on-light'] as const) {
    for (const attention of [false, true]) {
      files.push({
        name: `tray-${tone}${attention ? '-attention' : ''}.ico`,
        data: ico(TRAY_SIZES.map((size) => trayIcon(tone, attention, size))),
      });
    }
  }
  return files;
}

// ------------------------------------------------------------------ the phone's icons

/**
 * The icon on a phone's Home Screen: the tile's own colors to every edge, because the phone cuts
 * its shape itself, and the mark in the middle at `share` of the side.
 */
function homeIcon(size: number, share: number): Picture {
  const side = Math.round((size * share) / 2) * 2;
  const mark = drawGlyph(size, scaledMark(side / 20, (size - side) / 2), ICON_INK);
  const pixels: Pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const down = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      const ink = (mark[at + 3] ?? 0) / 255;
      for (let channel = 0; channel < 3; channel++) {
        const tile =
          (ICON_TILE.top[channel] ?? 0) * (1 - down) + (ICON_TILE.bottom[channel] ?? 0) * down;
        pixels[at + channel] = Math.round(tile * (1 - ink) + (mark[at + channel] ?? 0) * ink);
      }
      pixels[at + 3] = 255;
    }
  }
  return { size, pixels };
}

/**
 * The files of the page the app serves to a phone, written by its build (`scripts/build/pocket.ts`).
 * The maskable one keeps the mark inside the circle any launcher leaves; the badge is the mark
 * alone, for the line of a notification.
 */
export function pocketIcons(): IconFile[] {
  return [
    { name: 'icon-180.png', data: png(homeIcon(180, 0.5)) },
    { name: 'icon-192.png', data: png(homeIcon(192, 0.5)) },
    { name: 'icon-512.png', data: png(homeIcon(512, 0.5)) },
    { name: 'icon-maskable-512.png', data: png(homeIcon(512, 0.42)) },
    {
      name: 'badge-96.png',
      data: png({ size: 96, pixels: drawGlyph(96, scaledMark(4, 8), TRAY_INK['on-dark']) }),
    },
  ];
}
