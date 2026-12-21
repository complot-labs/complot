import { describe, expect, it } from 'vitest';
import {
  ANDROID_KEYCODES,
  ANDROID_KEYS,
  avcCodec,
  bridgeText,
  joinAnnexB,
  panelPoint,
  recordSize,
  screenPoint,
  splitAnnexB,
} from './android';

describe('the Android source', () => {
  it('types text through the device shell with nothing read as shell syntax', () => {
    expect(bridgeText('hello world')).toBe('hello%sworld');
    expect(bridgeText("a&b;c'd")).toBe("a\\&b\\;c\\'d");
    expect(bridgeText('$(x)')).toBe('\\$\\(x\\)');
  });

  it('has a key code for every key the tab offers', () => {
    for (const key of Object.values(ANDROID_KEYS))
      expect(ANDROID_KEYCODES[key]).toBeTypeOf('number');
  });

  it('lands a point of the picture on the screen, inside it', () => {
    const picture = { width: 405, height: 909 };
    const screen = { width: 1080, height: 2424 };
    expect(screenPoint(0, 0, picture, screen)).toEqual({ x: 0, y: 0 });
    expect(screenPoint(202.5, 454.5, picture, screen)).toEqual({ x: 540, y: 1212 });
    expect(screenPoint(405, 909, picture, screen)).toEqual({ x: 1079, y: 2423 });
    expect(screenPoint(-5, 2000, picture, screen)).toEqual({ x: 0, y: 2423 });
  });

  it('puts a point of a turned screen on the upright panel', () => {
    const panel = { width: 1080, height: 2424 };
    expect(panelPoint(100, 200, 0, panel)).toEqual({ x: 100, y: 200 });
    // Lying with its top to the right (measured on the emulator: Network & internet, pressed in
    // landscape at 428,714, opened when sent to the panel at 714,1995).
    expect(panelPoint(428, 714, 3, panel)).toEqual({ x: 714, y: 1995 });
    expect(panelPoint(428, 714, 1, panel)).toEqual({ x: 365, y: 428 });
    expect(panelPoint(100, 200, 2, panel)).toEqual({ x: 979, y: 2223 });
    // Every corner of the turned screen stays on the panel.
    for (const quarter of [0, 1, 2, 3]) {
      const wide = quarter % 2 === 1;
      const w = wide ? panel.height : panel.width;
      const h = wide ? panel.width : panel.height;
      for (const [x, y] of [
        [0, 0],
        [w - 1, 0],
        [0, h - 1],
        [w - 1, h - 1],
      ] as const) {
        const p = panelPoint(x, y, quarter, panel);
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThan(panel.width);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThan(panel.height);
      }
    }
  });

  it('asks the recorder for a size in steps of 16 inside the box', () => {
    expect(recordSize({ width: 1080, height: 2424 }, { width: 400, height: 900 })).toEqual({
      width: 400,
      height: 896,
    });
    // Never larger than the screen.
    expect(recordSize({ width: 720, height: 1600 }, { width: 4000, height: 4000 })).toEqual({
      width: 720,
      height: 1600,
    });
  });

  it('reads the codec from a sequence parameter set', () => {
    expect(avcCodec(new Uint8Array([0x67, 0x42, 0xc0, 0x1f, 0x00]))).toBe('avc1.42c01f');
    expect(avcCodec(new Uint8Array([0x68, 0x42, 0xc0, 0x1f]))).toBeNull();
    expect(avcCodec(new Uint8Array([0x67]))).toBeNull();
  });

  it('splits an Annex B piece into its units and joins them back', () => {
    const piece = new Uint8Array([
      0, 0, 0, 1, 0x67, 1, 2, 0, 0, 1, 0x68, 3, 0, 0, 0, 1, 0x65, 4, 5,
    ]);
    const units = splitAnnexB(piece);
    expect(units.map((unit) => [...unit])).toEqual([
      [0x67, 1, 2],
      [0x68, 3],
      [0x65, 4, 5],
    ]);
    expect([...joinAnnexB(units)]).toEqual([
      0, 0, 0, 1, 0x67, 1, 2, 0, 0, 0, 1, 0x68, 3, 0, 0, 0, 1, 0x65, 4, 5,
    ]);
    expect(splitAnnexB(new Uint8Array([1, 2, 3]))).toEqual([]);
  });
});
