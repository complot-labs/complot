import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToastQueue } from './toast-store';

const texts = (queue: { get(): readonly { text: string }[] }) => queue.get().map((t) => t.text);

describe('toast queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows at most three and promotes the next when one leaves', () => {
    const queue = createToastQueue({ limit: 3, life: 4000, exit: 200 });
    for (const text of ['a', 'b', 'c', 'd']) queue.push({ text });
    expect(texts(queue)).toEqual(['a', 'b', 'c']);

    vi.advanceTimersByTime(4000);
    expect(queue.get().every((toast) => toast.leaving)).toBe(true);
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual(['d']);
  });

  it('stops the clock while paused and continues with the time that was left', () => {
    const queue = createToastQueue({ life: 4000, exit: 200 });
    queue.push({ text: 'saved' });
    vi.advanceTimersByTime(3000);
    queue.pause('hover');
    vi.advanceTimersByTime(60_000);
    expect(queue.get()[0]?.leaving).toBe(false);

    queue.pause('blur');
    queue.resume('hover');
    vi.advanceTimersByTime(60_000);
    expect(queue.get()[0]?.leaving).toBe(false);

    queue.resume('blur');
    vi.advanceTimersByTime(999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(queue.get()).toEqual([]);
  });

  it('keeps errors until they are dismissed', () => {
    const queue = createToastQueue({ life: 4000, exit: 200 });
    const id = queue.push({ text: 'failed', tone: 'error' });
    vi.advanceTimersByTime(600_000);
    expect(texts(queue)).toEqual(['failed']);
    queue.dismiss(id);
    vi.advanceTimersByTime(200);
    expect(queue.get()).toEqual([]);
  });

  it('replaces a toast with the same id and restarts its clock', () => {
    const queue = createToastQueue({ life: 4000, exit: 200 });
    queue.push({ id: 'copy', text: 'one' });
    vi.advanceTimersByTime(3900);
    queue.push({ id: 'copy', text: 'two' });
    expect(texts(queue)).toEqual(['two']);
    vi.advanceTimersByTime(3900);
    expect(queue.get()[0]?.leaving).toBe(false);
  });

  it('tells subscribers about every change with a new list', () => {
    const queue = createToastQueue();
    const seen: number[] = [];
    const stop = queue.subscribe(() => seen.push(queue.get().length));
    const before = queue.get();
    queue.push({ text: 'a' });
    expect(queue.get()).not.toBe(before);
    stop();
    queue.push({ text: 'b' });
    expect(seen).toEqual([1]);
  });
});
