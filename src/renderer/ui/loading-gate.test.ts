import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLoadingGate } from './loading-gate';

describe('loading gate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never shows a skeleton for a fast answer', () => {
    const gate = createLoadingGate(true, 200, 400);
    expect(gate.phase()).toBe('waiting');
    vi.advanceTimersByTime(199);
    gate.set(false);
    expect(gate.phase()).toBe('content');
    vi.advanceTimersByTime(1000);
    expect(gate.phase()).toBe('content');
  });

  it('shows the skeleton after the delay and keeps it for the minimum', () => {
    const gate = createLoadingGate(true, 200, 400);
    vi.advanceTimersByTime(200);
    expect(gate.phase()).toBe('skeleton');
    vi.advanceTimersByTime(100);
    gate.set(false);
    expect(gate.phase()).toBe('skeleton');
    vi.advanceTimersByTime(299);
    expect(gate.phase()).toBe('skeleton');
    vi.advanceTimersByTime(1);
    expect(gate.phase()).toBe('content');
  });

  it('leaves at once when the minimum has already passed', () => {
    const gate = createLoadingGate(true, 200, 400);
    vi.advanceTimersByTime(200 + 400);
    gate.set(false);
    expect(gate.phase()).toBe('content');
  });

  it('keeps the skeleton when loading starts again before it left', () => {
    const gate = createLoadingGate(true, 200, 400);
    vi.advanceTimersByTime(250);
    gate.set(false);
    gate.set(true);
    vi.advanceTimersByTime(5000);
    expect(gate.phase()).toBe('skeleton');
    gate.set(false);
    expect(gate.phase()).toBe('content');
  });

  it('tells subscribers when the phase changes', () => {
    const gate = createLoadingGate(false, 200, 400);
    const seen: string[] = [];
    gate.subscribe(() => seen.push(gate.phase()));
    gate.set(true);
    vi.advanceTimersByTime(200);
    gate.set(false);
    vi.advanceTimersByTime(400);
    expect(seen).toEqual(['waiting', 'skeleton', 'content']);
  });
});
