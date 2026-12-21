/**
 * A still of an Android screen as a picture an agent is given: the debug bridge's raw capture
 * (`screencap`, RGBA after a small header) made smaller and written as a PNG. Pure, with no
 * library: a box filter and the PNG format's three chunks.
 */
import { deflateSync } from 'node:zlib';

/** The picture's longer side at most: enough to read a phone's text, far below its pixels. */
export const STILL_MAX = 1280;

export interface Still {
  readonly width: number;
  readonly height: number;
  /** Four bytes per pixel. */
  readonly data: Uint8Array;
  /** Blue first (the system's BGRA format). */
  readonly bgra: boolean;
}

/** The capture's pixels; `null` when the bytes are not a raw capture. */
export function parseCapture(raw: Uint8Array): Still | null {
  if (raw.length < 16) return null;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const format = view.getUint32(8, true);
  const pixels = width * height * 4;
  if (width === 0 || height === 0 || width > 20_000 || height > 20_000) return null;
  // The header is 12 bytes, 16 where the system adds the colour space.
  const header = raw.length - pixels;
  if (header !== 12 && header !== 16) return null;
  return { width, height, data: raw.subarray(header), bgra: format === 5 };
}

/** The size a still is given: its longer side at most `max`, never larger than it is. */
export function stillSize(
  width: number,
  height: number,
  max = STILL_MAX,
): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** RGB pixels at the given size, each the mean of the pixels it covers. */
export function shrink(still: Still, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 3);
  const sx = still.width / width;
  const sy = still.height / height;
  const [r, b] = still.bgra ? [2, 0] : [0, 2];
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(still.height, Math.floor((y + 1) * sy)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(still.width, Math.floor((x + 1) * sx)));
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let yy = y0; yy < y1; yy++) {
        let at = (yy * still.width + x0) * 4;
        for (let xx = x0; xx < x1; xx++, at += 4) {
          red += still.data[at + r] ?? 0;
          green += still.data[at + 1] ?? 0;
          blue += still.data[at + b] ?? 0;
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 3;
      out[o] = Math.round(red / n);
      out[o + 1] = Math.round(green / n);
      out[o + 2] = Math.round(blue / n);
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** RGB pixels as a PNG file. */
export function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // RGB
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    // Each row starts with its filter: none.
    rows.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 6 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** A raw capture as a picture of at most `max` on its longer side; `null` for bytes that are not one. */
export function captureToPng(
  raw: Uint8Array,
  max = STILL_MAX,
): {
  readonly png: Buffer;
  readonly width: number;
  readonly height: number;
  readonly screen: { readonly width: number; readonly height: number };
} | null {
  const still = parseCapture(raw);
  if (still === null) return null;
  const size = stillSize(still.width, still.height, max);
  return {
    png: encodePng(size.width, size.height, shrink(still, size.width, size.height)),
    width: size.width,
    height: size.height,
    screen: { width: still.width, height: still.height },
  };
}
