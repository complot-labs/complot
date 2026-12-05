import { describe, expect, it } from 'vitest';
import { captureName, cropOf, dragArea, isArea, MIN_DRAG } from './capture';

const box = { width: 400, height: 300 };

describe('choosing an area of the page', () => {
  it('makes a rectangle of a drag in any direction', () => {
    expect(dragArea({ x: 10, y: 20 }, { x: 110, y: 80 }, box)).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 60,
    });
    expect(dragArea({ x: 110, y: 80 }, { x: 10, y: 20 }, box)).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 60,
    });
  });

  it('keeps a drag that left the page inside it', () => {
    expect(dragArea({ x: 350, y: 250 }, { x: 900, y: -40 }, box)).toEqual({
      x: 350,
      y: 0,
      width: 50,
      height: 250,
    });
    expect(dragArea({ x: -30, y: -30 }, { x: -5, y: -5 }, box)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });

  it('takes a press without a drag for a press', () => {
    expect(isArea({ x: 5, y: 5, width: MIN_DRAG - 1, height: 200 })).toBe(false);
    expect(isArea({ x: 5, y: 5, width: 200, height: MIN_DRAG - 1 })).toBe(false);
    expect(isArea({ x: 5, y: 5, width: MIN_DRAG, height: MIN_DRAG })).toBe(true);
  });
});

describe('cutting the picture', () => {
  it('keeps the whole picture for the whole page', () => {
    expect(cropOf(null, box, { width: 400, height: 300 })).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
  });

  it('maps the area one to one on a screen at 100 %', () => {
    expect(
      cropOf({ x: 10, y: 20, width: 100, height: 60 }, box, { width: 400, height: 300 }),
    ).toEqual({ x: 10, y: 20, width: 100, height: 60 });
  });

  it('scales the area to the picture own pixels on a denser screen', () => {
    expect(
      cropOf({ x: 10, y: 20, width: 100, height: 60 }, box, { width: 600, height: 450 }),
    ).toEqual({ x: 15, y: 30, width: 150, height: 90 });
    expect(
      cropOf({ x: 0.4, y: 0.4, width: 10.2, height: 10.2 }, box, { width: 800, height: 600 }),
    ).toEqual({ x: 1, y: 1, width: 20, height: 20 });
  });

  it('never reaches outside the picture', () => {
    expect(
      cropOf({ x: 350, y: 250, width: 100, height: 100 }, box, { width: 800, height: 600 }),
    ).toEqual({ x: 700, y: 500, width: 100, height: 100 });
    const part = cropOf({ x: 390, y: 290, width: 400, height: 400 }, box, {
      width: 401,
      height: 301,
    });
    expect(part.x + part.width).toBeLessThanOrEqual(401);
    expect(part.y + part.height).toBeLessThanOrEqual(301);
  });

  it('falls back to the whole picture when the area is nothing or the box is unknown', () => {
    const image = { width: 400, height: 300 };
    const whole = { x: 0, y: 0, width: 400, height: 300 };
    expect(cropOf({ x: 10, y: 10, width: 0, height: 50 }, box, image)).toEqual(whole);
    expect(cropOf({ x: 10, y: 10, width: 50, height: 50 }, { width: 0, height: 0 }, image)).toEqual(
      whole,
    );
  });

  it('names the picture after the page', () => {
    expect(captureName('  Sign   up\npage ')).toBe('Sign up page');
    expect(captureName('')).toBe('page');
    expect(captureName('x'.repeat(200))).toHaveLength(80);
  });
});
