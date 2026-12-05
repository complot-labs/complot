import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { mediaKindOf, nameOf } from '../../../shared/media';
import type { MediaRef } from '../../../shared/sessions';

/**
 * What a file on disk is, for a media entry: its kind, its size and, for a
 * picture, its pixel size read from the header (never by decoding it). Only
 * the first bytes are read.
 */

/** How much of a file is read to find a picture's size. JPEG headers can sit after a large preview. */
const HEAD_BYTES = 256 * 1024;

export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

function u16be(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
}

function u16le(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
}

function u24le(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
}

function u32be(bytes: Uint8Array, at: number): number {
  return (
    (((bytes[at] ?? 0) << 24) >>> 0) +
    (((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0))
  );
}

function i32le(bytes: Uint8Array, at: number): number {
  return (
    (bytes[at] ?? 0) |
    ((bytes[at + 1] ?? 0) << 8) |
    ((bytes[at + 2] ?? 0) << 16) |
    ((bytes[at + 3] ?? 0) << 24)
  );
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  let out = '';
  for (let index = at; index < at + length && index < bytes.length; index++) {
    out += String.fromCharCode(bytes[index] ?? 0);
  }
  return out;
}

function sane(width: number, height: number): Dimensions | null {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width <= 0 || height <= 0 || width > 65_535 || height > 65_535) return null;
  return { width, height };
}

function jpeg(bytes: Uint8Array): Dimensions | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at++;
      continue;
    }
    // Markers without a length: start of image, restart markers, the padding byte.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = u16be(bytes, at + 2);
    const frame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) return sane(u16be(bytes, at + 7), u16be(bytes, at + 5));
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function webp(bytes: Uint8Array): Dimensions | null {
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8 ') {
    return sane(u16le(bytes, 26) & 0x3fff, u16le(bytes, 28) & 0x3fff);
  }
  if (chunk === 'VP8L') {
    const b0 = bytes[21] ?? 0;
    const b1 = bytes[22] ?? 0;
    const b2 = bytes[23] ?? 0;
    const b3 = bytes[24] ?? 0;
    return sane(1 + (b0 | ((b1 & 0x3f) << 8)), 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)));
  }
  if (chunk === 'VP8X') return sane(1 + u24le(bytes, 24), 1 + u24le(bytes, 27));
  return null;
}

/** The pixel size a picture's header states; `null` when the format or the header is not known. */
export function pictureSize(bytes: Uint8Array): Dimensions | null {
  if (bytes.length < 24) return null;
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && ascii(bytes, 12, 4) === 'IHDR') {
    return sane(u32be(bytes, 16), u32be(bytes, 20));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes);
  if (ascii(bytes, 0, 4) === 'GIF8') return sane(u16le(bytes, 6), u16le(bytes, 8));
  if (ascii(bytes, 0, 2) === 'BM') return sane(i32le(bytes, 18), Math.abs(i32le(bytes, 22)));
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return webp(bytes);
  return null;
}

/** The first bytes of a file. */
function head(path: string, size: number): Uint8Array {
  const length = Math.min(size, HEAD_BYTES);
  const buffer = Buffer.alloc(length);
  const fd = openSync(path, 'r');
  try {
    const read = readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

/** A picture's size from the first bytes of its file; null when they do not say. */
export function pictureSizeOf(path: string, size: number): Dimensions | null {
  try {
    return pictureSize(head(path, size));
  } catch {
    return null;
  }
}

/**
 * The media entry of a file on disk; `null` when it is not there, is not a
 * file, or is text. `kind` overrides the extension (an unknown binary file).
 */
export function probeFile(
  path: string,
  origin: MediaRef['origin'],
  kind: MediaRef['kind'] | null = mediaKindOf(path),
): MediaRef | null {
  if (kind === null) return null;
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(path);
  } catch {
    return null;
  }
  if (!info.isFile()) return null;
  let size: Dimensions | null = null;
  if (kind === 'image') {
    try {
      size = pictureSize(head(path, info.size));
    } catch {
      size = null;
    }
  }
  return {
    kind,
    path,
    name: nameOf(path),
    bytes: info.size,
    width: size?.width ?? null,
    height: size?.height ?? null,
    origin,
  };
}
