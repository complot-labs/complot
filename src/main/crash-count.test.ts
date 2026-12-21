import { describe, expect, it } from 'vitest';
import { CrashCount } from './crash-count';

describe('a page that keeps stopping', () => {
  it('is given up on at the third time within a minute, and not before', () => {
    const count = new CrashCount();
    expect(count.tooMany(0)).toBe(false);
    expect(count.tooMany(20_000)).toBe(false);
    expect(count.tooMany(59_000)).toBe(true);
  });

  it('forgets the ones more than a minute old, and starts over when asked to', () => {
    const count = new CrashCount();
    count.tooMany(0);
    count.tooMany(1000);
    expect(count.tooMany(62_000)).toBe(false);
    count.tooMany(63_000);
    count.reset();
    expect(count.tooMany(64_000)).toBe(false);
  });
});
