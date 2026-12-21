import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { captureToPng, parseCapture, stillSize } from './still';

/** A raw capture as the bridge gives it: width, height, format, colour space, then RGBA. */
function capture(width: number, height: number, pixel: (x: number, y: number) => number[]): Buffer {
  const head = Buffer.alloc(16);
  head.writeUInt32LE(width, 0);
  head.writeUInt32LE(height, 4);
  head.writeUInt32LE(1, 8);
  head.writeUInt32LE(1, 12);
  const body = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) body.set(pixel(x, y), (y * width + x) * 4);
  return Buffer.concat([head, body]);
}

describe('a still of the screen', () => {
  it('reads the capture with either header, and refuses what is not one', () => {
    const raw = capture(4, 2, () => [1, 2, 3, 255]);
    expect(parseCapture(raw)).toMatchObject({ width: 4, height: 2, bgra: false });
    expect(parseCapture(raw.subarray(4))).toBeNull();
    expect(parseCapture(Buffer.from('not a capture at all'))).toBeNull();
  });

  it('keeps the longer side within its bound, never grows', () => {
    expect(stillSize(1080, 2424)).toEqual({ width: 570, height: 1280 });
    expect(stillSize(2424, 1080)).toEqual({ width: 1280, height: 570 });
    expect(stillSize(300, 500)).toEqual({ width: 300, height: 500 });
  });

  it('writes a PNG whose pixels are the means of what they cover', () => {
    // Left half red, right half blue, at 4×2 made 2×1.
    const raw = capture(4, 2, (x) => (x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const made = captureToPng(raw, 2);
    expect(made).not.toBeNull();
    if (made === null) return;
    expect(made.width).toBe(2);
    expect(made.height).toBe(1);
    expect(made.screen).toEqual({ width: 4, height: 2 });
    const png = made.png;
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(2);
    expect(png.readUInt32BE(20)).toBe(1);
    const idatAt = png.indexOf('IDAT');
    const length = png.readUInt32BE(idatAt - 4);
    const rows = inflateSync(png.subarray(idatAt + 4, idatAt + 4 + length));
    expect([...rows]).toEqual([0, 255, 0, 0, 0, 0, 255]);
  });
});
