import { describe, expect, it } from 'vitest';
import { relativeParts } from './relative-time';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('relative time', () => {
  it('picks the largest sensible unit', () => {
    const now = 1_000 * DAY;
    const ago = (ms: number) => relativeParts(now - ms, now);
    expect(ago(20_000)).toEqual({ unit: 'now', n: 0 });
    expect(ago(2 * MIN + 30_000)).toEqual({ unit: 'minutes', n: 2 });
    expect(ago(59 * MIN)).toEqual({ unit: 'minutes', n: 59 });
    expect(ago(3 * HOUR)).toEqual({ unit: 'hours', n: 3 });
    expect(ago(6 * DAY)).toEqual({ unit: 'days', n: 6 });
    expect(ago(15 * DAY)).toEqual({ unit: 'weeks', n: 2 });
    expect(ago(100 * DAY)).toEqual({ unit: 'months', n: 3 });
    expect(ago(800 * DAY)).toEqual({ unit: 'years', n: 2 });
    expect(relativeParts(now + HOUR, now)).toEqual({ unit: 'now', n: 0 });
  });
});
