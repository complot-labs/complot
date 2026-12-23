import { describe, expect, it } from 'vitest';
import { roomOf } from './viewport';

const whole = { height: 874, top: 0, scale: 1, inner: 874, tallest: 874, typing: false };

describe('the room of the page', () => {
  it('is the whole screen while nobody writes', () => {
    expect(roomOf(whole)).toEqual({ height: 874, shift: 0, keys: false });
  });
  it('stands on the keyboard, where the phone slid the page to', () => {
    expect(roomOf({ ...whole, height: 538, top: 336, typing: true })).toEqual({
      height: 538,
      shift: 336,
      keys: true,
    });
  });
  it('does not take a browser’s bar for a keyboard', () => {
    expect(roomOf({ ...whole, height: 790, typing: true })).toEqual({
      height: 790,
      shift: 0,
      keys: false,
    });
  });
  it('is whole again as the field is let go, even where the phone has not said so yet', () => {
    expect(roomOf({ ...whole, height: 538, top: 336 })).toEqual({
      height: 874,
      shift: 0,
      keys: false,
    });
  });
  it('is its own size when it is magnified', () => {
    expect(roomOf({ ...whole, height: 437, scale: 2 }).height).toBe(874);
  });
});
