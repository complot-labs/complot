import { describe, expect, it } from 'vitest';
import { shows } from './rows-on-screen';

describe('the rows the person can see', () => {
  const frame = { top: 0, bottom: 600 };

  it('are the ones with some part inside the window', () => {
    expect(shows({ top: 100, bottom: 128 }, frame)).toBe(true);
    expect(shows({ top: -20, bottom: 8 }, frame)).toBe(true);
    expect(shows({ top: 590, bottom: 618 }, frame)).toBe(true);
  });

  it('are not the ones scrolled away, nor one that is not displayed', () => {
    expect(shows({ top: 600, bottom: 628 }, frame)).toBe(false);
    expect(shows({ top: -28, bottom: 0 }, frame)).toBe(false);
    expect(shows({ top: 0, bottom: 0 }, frame)).toBe(false);
  });
});
