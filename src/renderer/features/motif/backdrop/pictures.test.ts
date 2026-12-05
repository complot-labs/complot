import { describe, expect, it } from 'vitest';
import { decodePicture, encodePicture, makePicture, PICTURES } from './pictures';

describe('a picture kept as text', () => {
  it.each(PICTURES)('%s survives the round trip', (id) => {
    const map = makePicture(id);
    const back = decodePicture(encodePicture(map));
    expect(back?.width).toBe(map.width);
    expect(back?.height).toBe(map.height);
    expect(back?.data).toEqual(map.data);
  });

  it('is the same every time it is computed', () => {
    expect(makePicture('tide').data).toEqual(makePicture('tide').data);
  });

  it('fits in the setting that keeps it', () => {
    // The longest side of a person's picture is 200 cells: a square is the largest.
    const map = { width: 200, height: 200, data: new Uint8Array(200 * 200).fill(131) };
    expect(encodePicture(map).length).toBeLessThan(80_000);
  });

  it.each([
    ['nothing', ''],
    ['no size', 'abcd'],
    ['a size of zero', '0x0:'],
    ['a size too large', '4000x4000:AAAA'],
    ['less data than the size says', '10x10:AAAA'],
    ['text that is not base64', '2x2:****'],
  ])('refuses %s', (_, text) => {
    expect(decodePicture(text)).toBeUndefined();
  });
});
