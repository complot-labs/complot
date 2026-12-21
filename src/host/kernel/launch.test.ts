import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Launch } from './launch';

describe('what waits for the window', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs nothing before the window shows, then each piece after its own pause', () => {
    const ran: string[] = [];
    const launch = new Launch(() => undefined);
    launch.after(() => ran.push('late'), 2000);
    launch.after(() => ran.push('soon'));
    vi.advanceTimersByTime(60_000);
    expect(ran).toEqual([]);

    launch.open();
    vi.advanceTimersByTime(1);
    expect(ran).toEqual(['soon']);
    vi.advanceTimersByTime(2000);
    expect(ran).toEqual(['soon', 'late']);

    // The window shows again: nothing runs twice. New work counts from now.
    launch.open();
    launch.after(() => ran.push('new'), 10);
    vi.advanceTimersByTime(10);
    expect(ran).toEqual(['soon', 'late', 'new']);
  });

  it('runs nothing once the host stops, and one failure does not hold the rest', () => {
    const ran: string[] = [];
    const failures: unknown[] = [];
    const launch = new Launch((error) => failures.push(error));
    launch.after(() => {
      throw new Error('broken');
    });
    launch.after(() => ran.push('next'), 1);
    launch.after(() => ran.push('never'), 1000);
    launch.open();
    vi.advanceTimersByTime(5);
    expect(failures).toHaveLength(1);
    expect(ran).toEqual(['next']);
    launch.stop();
    launch.after(() => ran.push('never'));
    vi.advanceTimersByTime(5000);
    expect(ran).toEqual(['next']);
  });
});
