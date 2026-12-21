import { constants } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LaunchPriority } from './launch-priority';

const { PRIORITY_ABOVE_NORMAL, PRIORITY_LOW, PRIORITY_NORMAL } = constants.priority;

describe('the processes that bring the window', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('are put above the ordinary until it shows, whatever the engine sets, and then back', () => {
    const now = new Map([
      [1, PRIORITY_NORMAL],
      [2, PRIORITY_LOW],
    ]);
    let page: number | undefined;
    const launch = new LaunchPriority([() => 1, () => page], {
      get: (pid) => now.get(pid) ?? PRIORITY_NORMAL,
      set: (pid, priority) => void now.set(pid, priority),
    });
    launch.raise();
    expect([...now.values()]).toEqual([PRIORITY_ABOVE_NORMAL, PRIORITY_LOW]);
    // The page's process comes a moment later, with the lowest priority.
    page = 2;
    vi.advanceTimersByTime(100);
    expect(now.get(2)).toBe(PRIORITY_ABOVE_NORMAL);
    now.set(2, PRIORITY_LOW);
    vi.advanceTimersByTime(100);
    expect(now.get(2)).toBe(PRIORITY_ABOVE_NORMAL);

    launch.settle();
    expect([...now.values()]).toEqual([PRIORITY_NORMAL, PRIORITY_NORMAL]);
    // In the tray the engine lowers it again, and nothing here lifts it.
    now.set(2, PRIORITY_LOW);
    vi.advanceTimersByTime(10_000);
    expect(now.get(2)).toBe(PRIORITY_LOW);
  });

  it('do without it when the system refuses or a process is gone', () => {
    const launch = new LaunchPriority([() => 0, () => 5], {
      get: () => {
        throw new Error('ESRCH');
      },
      set: () => undefined,
    });
    expect(() => {
      launch.raise();
      launch.settle();
    }).not.toThrow();
  });
});
