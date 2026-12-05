import { describe, expect, it } from 'vitest';
import { type Conditions, RUNNING, STOP_REASONS, shouldRun, stopReasons } from './stop';

describe('the backdrop stop conditions', () => {
  it('runs when the window is visible and focused and nothing is in the way', () => {
    expect(shouldRun(RUNNING)).toBe(true);
    expect(stopReasons(RUNNING)).toEqual([]);
  });

  const cases: readonly (readonly [string, Partial<Conditions>])[] = [
    ['hidden', { windowVisible: false }],
    ['unfocused', { windowFocused: false }],
    ['off-screen', { onScreen: false }],
    ['covered', { covered: true }],
    ['reduced-motion', { reducedMotion: true }],
    ['battery', { onBattery: true }],
    ['paused', { paused: true }],
    ['settling', { settled: false }],
  ];

  it.each(cases)('stops for %s alone', (reason, change) => {
    const conditions = { ...RUNNING, ...change };
    expect(shouldRun(conditions)).toBe(false);
    expect(stopReasons(conditions)).toEqual([reason]);
  });

  it('has a case for every reason', () => {
    expect(cases.map(([reason]) => reason)).toEqual([...STOP_REASONS]);
  });

  it('names every reason at once and starts again only when all are gone', () => {
    const all: Conditions = {
      windowVisible: false,
      windowFocused: false,
      onScreen: false,
      covered: true,
      reducedMotion: true,
      onBattery: true,
      paused: true,
      settled: false,
    };
    expect(stopReasons(all)).toEqual([...STOP_REASONS]);
    // Lifting the reasons one by one: it stays stopped until the last is lifted.
    let conditions = all;
    cases.forEach(([, change], index) => {
      const lifted = Object.fromEntries(
        Object.entries(change).map(([key, value]) => [key, !value]),
      ) as Partial<Conditions>;
      conditions = { ...conditions, ...lifted };
      expect(shouldRun(conditions)).toBe(index === cases.length - 1);
    });
  });
});
