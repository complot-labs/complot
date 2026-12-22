import { expect, it } from 'vitest';
import { clearSides } from './toast-slot';

it('keeps a toast a gap away from what stands at either end of the bar', () => {
  // The switch ends at 178 and the caption buttons begin at 582, in a window 720 wide.
  expect(clearSides(178, 582, 720)).toEqual({ left: 186, right: 146 });
  // Lengths between two pixels are kept clear whole.
  expect(clearSides(177.6, 582.4, 720)).toEqual({ left: 186, right: 146 });
  // Nothing at an end (full screen): the gap is still there, and never less than nothing.
  expect(clearSides(-20, 720, 720)).toEqual({ left: 0, right: 8 });
});
