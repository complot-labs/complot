import { describe, expect, it } from 'vitest';
import { Restarts } from './restarts';

describe('a host that keeps dying', () => {
  it('is started again with longer pauses, and then no more until someone asks', () => {
    const restarts = new Restarts();
    const waits = Array.from({ length: 7 }, () => restarts.after(1000));
    expect(waits).toEqual([250, 1000, 2000, 5000, 10_000, 30_000, null]);
    restarts.reset();
    expect(restarts.attempt).toBe(1);
    expect(restarts.after(1000)).toBe(250);
  });

  it('begins the count again once it lived a minute', () => {
    const restarts = new Restarts();
    restarts.after(1000);
    restarts.after(1000);
    expect(restarts.attempt).toBe(3);
    expect(restarts.after(61_000)).toBe(250);
  });
});
