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

  it('keeps a failure longer, and lets it leave by itself too', () => {
    const queue = createToastQueue({ life: 4000, errorLife: 10_000, exit: 200 });
    queue.push({ text: 'failed', tone: 'error' });
    vi.advanceTimersByTime(9999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(queue.get()).toEqual([]);
  });

  it('keeps only what asks to stay until it is dismissed', () => {
    const queue = createToastQueue({ life: 4000, errorLife: 10_000, exit: 200 });
    const id = queue.push({ text: 'must be read', sticky: true });
    vi.advanceTimersByTime(600_000);
    expect(texts(queue)).toEqual(['must be read']);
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

  it('holds what arrives while a dialog is open and shows it, with a whole life, once it closes', () => {
    const queue = createToastQueue({ limit: 3, life: 4000, exit: 200 });
    queue.push({ text: 'before' });
    vi.advanceTimersByTime(3000);

    queue.hold('modal');
    queue.push({ text: 'during' });
    queue.push({ text: 'failed', tone: 'error' });
    // Nothing joins the ones already there, and their clock stands still.
    expect(texts(queue)).toEqual(['before']);
    vi.advanceTimersByTime(60_000);
    expect(queue.get()[0]?.leaving).toBe(false);

    queue.release('modal');
    expect(texts(queue)).toEqual(['before', 'during', 'failed']);
    // The one that was showing has the second it had left; the ones that waited have four.
    vi.advanceTimersByTime(1000);
    expect(queue.get().map((toast) => toast.leaving)).toEqual([true, false, false]);
    vi.advanceTimersByTime(3000);
    expect(queue.get().find((toast) => toast.text === 'during')?.leaving).toBe(true);
  });

  it('keeps holding until every reason is gone, and makes no room while held', () => {
    const queue = createToastQueue({ limit: 1, life: 4000, exit: 200 });
    queue.push({ text: 'a' });
    queue.hold('modal');
    queue.hold('palette');
    queue.push({ text: 'b' });
    queue.dismiss(queue.get()[0]?.id ?? '');
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual([]);

    queue.release('modal');
    expect(texts(queue)).toEqual([]);
    // A pause for another reason does not let the hold go, nor the other way round.
    queue.pause('hover');
    queue.release('palette');
    expect(texts(queue)).toEqual(['b']);
    vi.advanceTimersByTime(60_000);
    expect(queue.get()[0]?.leaving).toBe(false);
    queue.resume('hover');
    vi.advanceTimersByTime(4000);
    expect(queue.get()[0]?.leaving).toBe(true);
  });

  it('replaces a waiting toast with the same id while held', () => {
    const queue = createToastQueue({ life: 4000, exit: 200 });
    queue.hold('modal');
    queue.push({ id: 'sync', text: 'Pulling' });
    queue.push({ id: 'sync', text: 'Pulled 3 commits' });
    expect(texts(queue)).toEqual([]);
    queue.release('modal');
    expect(texts(queue)).toEqual(['Pulled 3 commits']);
  });
});
