import { describe, expect, it } from 'vitest';
import { qrOf } from './qr';

const rows = (text: string): string[] =>
  qrOf(text).map((line) => line.map((dark) => (dark ? '#' : '.')).join(''));
/** One number for the whole of it (FNV-1a). */
const print = (text: string): number => {
  let sum = 0x811c9dc5;
  for (const char of rows(text).join('')) {
    sum = Math.imul(sum ^ char.charCodeAt(0), 0x01000193) >>> 0;
  }
  return sum;
};

const ADDRESS = 'https://my-pc.tail1234.ts.net/#pair=abcdefghijklmnopqrstuvwxyzABCDEF';
const LONG = `https://${'a-long-name-of-a-computer'.repeat(2)}.tail1234abcd.ts.net:8443/#pair=${'x'.repeat(32)}`;

describe('the QR of an address', () => {
  // Every length from 1 to 213 bytes was read back by a decoder of another maker before these
  // were written down; a change of one square changes them.
  it('is the one a camera was seen to read', () => {
    expect({ size: rows(ADDRESS).length, print: print(ADDRESS) }).toMatchInlineSnapshot(`
      {
        "print": 1047780613,
        "size": 37,
      }
    `);
    expect({ size: rows(LONG).length, print: print(LONG) }).toMatchInlineSnapshot(`
      {
        "print": 277478004,
        "size": 45,
      }
    `);
  });

  it('has its three corners, its lines and its dark square', () => {
    const code = rows(ADDRESS);
    const size = code.length;
    for (const [top, left] of [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ] as const) {
      const corner = code.slice(top, top + 7).map((line) => line.slice(left, left + 7));
      expect(corner).toEqual([
        '#######',
        '#.....#',
        '#.###.#',
        '#.###.#',
        '#.###.#',
        '#.....#',
        '#######',
      ]);
    }
    expect(code[6]?.slice(8, size - 8)).toMatch(/^(?:#\.)+#$/);
    expect(code[size - 8]?.[8]).toBe('#');
  });

  it('says so when an address does not fit, instead of drawing half of it', () => {
    expect(rows('x'.repeat(213))).toHaveLength(57);
    expect(() => qrOf('x'.repeat(214))).toThrow('too long');
  });
});
