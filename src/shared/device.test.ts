import { describe, expect, it } from 'vitest';
import {
  bezelAt,
  DEFAULT_PHONE,
  fitScale,
  frameOf,
  MOST_DRAWN,
  PHONES,
  parseSpec,
  phoneById,
  userAgentOf,
} from './device';

describe('the catalogue', () => {
  it('is short, current iPhones and Pixels, each id once', () => {
    expect(PHONES.length).toBeLessThanOrEqual(8);
    expect(new Set(PHONES.map((phone) => phone.id)).size).toBe(PHONES.length);
    expect(PHONES.some((phone) => phone.platform === 'ios')).toBe(true);
    expect(PHONES.some((phone) => phone.platform === 'android')).toBe(true);
    for (const phone of PHONES) {
      expect(phone.width).toBeLessThan(phone.height);
      expect(phone.dpr).toBeGreaterThanOrEqual(2);
      expect(phone.cutoutWidth).toBeLessThan(phone.width);
      expect(phone.safeTop).toBeGreaterThan(phone.cutoutTop);
    }
  });

  it('falls back to the default model for an id it does not know', () => {
    expect(phoneById('nope').id).toBe(DEFAULT_PHONE);
    expect(phoneById('pixel-10').name).toBe('Pixel 10');
  });
});

describe('frameOf, the one source of a phone geometry', () => {
  const iphone = phoneById('iphone-18-pro');
  const pixel = phoneById('pixel-10');

  it('upright: the system insets as measured, the island centred under the top edge', () => {
    const frame = frameOf(iphone, 'portrait');
    expect([frame.width, frame.height]).toEqual([402, 874]);
    expect(frame.insets).toEqual({ top: 62, right: 0, bottom: 34, left: 0 });
    expect(frame.cutout.x + frame.cutout.width / 2).toBeCloseTo(201, 1);
    expect(frame.cutout.y).toBe(14);
    expect(frame.bar).toEqual({ y: 14, height: 36.67 });
    // The clock sits in the middle of the ear left of the island.
    expect(frame.clockX).toBeCloseTo(frame.cutout.x / 2, 5);
    expect(frame.home.x + frame.home.width / 2).toBeCloseTo(201, 0);
    expect(frame.home.y + frame.home.height).toBe(874 - 8);
  });

  it('on its side: the top edge goes left, the island with it, and iOS hides its status bar', () => {
    const frame = frameOf(iphone, 'landscape');
    expect([frame.width, frame.height]).toEqual([874, 402]);
    expect(frame.insets).toEqual({ top: 20, right: 62, bottom: 20, left: 62 });
    expect(frame.cutout.x).toBe(14);
    expect(frame.cutout.width).toBeCloseTo(36.67, 2);
    expect(frame.cutout.height).toBeCloseTo(94.67, 2);
    expect(frame.cutout.y + frame.cutout.height / 2).toBeCloseTo(201, 1);
    expect(frame.bar).toBeNull();
  });

  it('Android keeps its status bar on its side and pads the cutout side', () => {
    const upright = frameOf(pixel, 'portrait');
    expect(upright.insets).toEqual({ top: 54, right: 0, bottom: 24, left: 0 });
    expect(upright.bar).toEqual({ y: 0, height: 54 });
    const side = frameOf(pixel, 'landscape');
    expect(side.insets).toEqual({ top: 24, right: 0, bottom: 24, left: 54 });
    expect(side.bar).toEqual({ y: 0, height: 24 });
  });

  it('a notch hangs from the edge: only its bottom corners round', () => {
    const frame = frameOf(phoneById('iphone-17e'), 'portrait');
    expect(frame.cutout.kind).toBe('notch');
    expect(frame.cutout.y).toBe(0);
    expect(frame.bar).toEqual({ y: 0, height: 36 });
  });
});

describe('fitScale', () => {
  const phone = phoneById('iphone-18-pro');

  it('is true size when the box has room, never larger', () => {
    expect(fitScale(phone, 'portrait', 2000, 2000)).toBe(1);
  });

  it('shrinks the phone, bezel included, to the box', () => {
    const scale = fitScale(phone, 'portrait', 400, 600);
    const bezel = bezelAt(phone, scale);
    expect(874 * scale + bezel * 2).toBeLessThanOrEqual(600);
    expect(402 * scale + bezel * 2).toBeLessThanOrEqual(400);
    expect(874 * scale + bezel * 2).toBeGreaterThan(590);
  });

  it('turned, the long side follows the width', () => {
    const scale = fitScale(phone, 'landscape', 500, 900);
    expect(874 * scale + bezelAt(phone, scale) * 2).toBeLessThanOrEqual(500);
  });

  it('keeps a hairline of bezel on a tiny phone', () => {
    expect(bezelAt(phone, 0.1)).toBe(3);
  });
});

describe('a phone larger than it is', () => {
  it('is drawn so only where that is asked for, one and a half times at most', () => {
    const phone = phoneById('iphone-18-pro');
    expect(fitScale(phone, 'portrait', 2000, 930, MOST_DRAWN)).toBeCloseTo(1.04, 2);
    expect(fitScale(phone, 'portrait', 9000, 9000, MOST_DRAWN)).toBe(MOST_DRAWN);
    const spec = { model: phone.id, orientation: 'portrait', appearance: 'dark' } as const;
    expect(parseSpec({ ...spec, scale: MOST_DRAWN })).toEqual({ ...spec, scale: MOST_DRAWN });
    expect(parseSpec({ ...spec, scale: MOST_DRAWN + 0.1 })).toBeNull();
  });
});

describe('parseSpec', () => {
  it('takes a device the catalogue knows, turned and lit, at a scale up to 1', () => {
    expect(
      parseSpec({ model: 'pixel-10', orientation: 'landscape', appearance: 'dark', scale: 0.5 }),
    ).toEqual({ model: 'pixel-10', orientation: 'landscape', appearance: 'dark', scale: 0.5 });
  });

  it('refuses anything else', () => {
    const good = { model: 'pixel-10', orientation: 'portrait', appearance: 'light', scale: 1 };
    expect(parseSpec({ ...good, model: 'unknown' })).toBeNull();
    expect(parseSpec({ ...good, orientation: 'sideways' })).toBeNull();
    expect(parseSpec({ ...good, appearance: 'dim' })).toBeNull();
    expect(parseSpec({ ...good, scale: 2 })).toBeNull();
    expect(parseSpec({ ...good, scale: Number.NaN })).toBeNull();
    expect(parseSpec(null)).toBeNull();
  });
});

describe('userAgentOf', () => {
  it('says Safari on an iPhone and the engine on Android', () => {
    expect(userAgentOf('ios', 140)).toMatch(/iPhone; CPU iPhone OS .* Mobile\/\S+ Safari/);
    expect(userAgentOf('android', 142)).toContain('Android 10; K');
    expect(userAgentOf('android', 142)).toContain('Chrome/142.0.0.0 Mobile');
  });
});
