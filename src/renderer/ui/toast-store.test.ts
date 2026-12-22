import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToastQueue } from './toast-store';

const texts = (queue: { get(): readonly { text: string }[] }) => queue.get().map((t) => t.text);
const TIMES = {
  life: 4000,
  actionLife: 8000,
  errorLife: 10_000,
  busyLife: 2000,
  busyErrorLife: 4000,
  exit: 200,
};

describe('toast queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows one at a time, in the order they came, and the last one stays its whole time', () => {
    const queue = createToastQueue(TIMES);
    for (const text of ['a', 'b', 'c']) queue.push({ text });
    expect(texts(queue)).toEqual(['a']);

    // Others wait: two seconds each.
    vi.advanceTimersByTime(1999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual(['b']);
    vi.advanceTimersByTime(2000);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual(['c']);

    // Nothing waits behind the last one: four.
    vi.advanceTimersByTime(3999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(queue.get()).toEqual([]);
  });

  it('never has two on screen, whatever arrives and whenever', () => {
    const queue = createToastQueue(TIMES);
    const seen: string[] = [];
    let most = 0;
    queue.subscribe(() => {
      most = Math.max(most, queue.get().length);
      const now = queue.get()[0]?.text;
      if (now !== undefined && seen.at(-1) !== now) seen.push(now);
    });
    queue.push({ text: 'a' });
    queue.push({ text: 'b', tone: 'error' });
    vi.advanceTimersByTime(700);
    queue.push({ text: 'c' });
    vi.advanceTimersByTime(5000);
    queue.push({ text: 'd' });
    queue.push({ text: 'e' });
    vi.advanceTimersByTime(60_000);
    expect(most).toBe(1);
    expect(seen).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(queue.get()).toEqual([]);
  });

  it('makes room at once when another arrives after its two seconds, and waits them out before', () => {
    const late = createToastQueue(TIMES);
    late.push({ text: 'a' });
    vi.advanceTimersByTime(3000);
    late.push({ text: 'b' });
    vi.advanceTimersByTime(0);
    expect(late.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(texts(late)).toEqual(['b']);

    const early = createToastQueue(TIMES);
    early.push({ text: 'a' });
    vi.advanceTimersByTime(500);
    early.push({ text: 'b' });
    vi.advanceTimersByTime(1499);
    expect(early.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(early.get()[0]?.leaving).toBe(true);
  });

  it('gives a failure four seconds while others wait, and ten when it is the last', () => {
    const queue = createToastQueue(TIMES);
    queue.push({ text: 'failed', tone: 'error' });
    queue.push({ text: 'saved' });
    queue.push({ text: 'failed again', tone: 'error' });
    vi.advanceTimersByTime(3999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);

    // An ordinary line in front of a failure that waits has its two seconds, no more.
    expect(texts(queue)).toEqual(['saved']);
    vi.advanceTimersByTime(2000);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);

    expect(texts(queue)).toEqual(['failed again']);
    vi.advanceTimersByTime(9999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
  });

  it('gives one that can be undone time to be reached: eight seconds, four while others wait', () => {
    const queue = createToastQueue(TIMES);
    const action = { label: 'Undo', run: () => undefined };
    queue.push({ text: 'archived', action });
    vi.advanceTimersByTime(7999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);

    queue.push({ text: 'deleted', action });
    vi.advanceTimersByTime(1000);
    queue.push({ text: 'behind' });
    vi.advanceTimersByTime(2999);
    expect(queue.get()[0]).toMatchObject({ text: 'deleted', leaving: false });
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]).toMatchObject({ text: 'deleted', leaving: true });
  });

  it('stays under the pointer while others wait, and leaves with what was left of its time', () => {
    const queue = createToastQueue(TIMES);
    queue.push({ text: 'a' });
    queue.push({ text: 'b' });
    vi.advanceTimersByTime(1500);
    queue.pause('hover');
    vi.advanceTimersByTime(60_000);
    expect(texts(queue)).toEqual(['a']);
    expect(queue.get()[0]?.leaving).toBe(false);

    queue.resume('hover');
    vi.advanceTimersByTime(499);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual(['b']);
  });

  it('stays under the pointer when another arrives after its two seconds, and goes when the pointer leaves', () => {
    const queue = createToastQueue(TIMES);
    queue.push({ text: 'a' });
    vi.advanceTimersByTime(2500);
    queue.pause('focus');
    queue.push({ text: 'b' });
    vi.advanceTimersByTime(60_000);
    expect(texts(queue)).toEqual(['a']);
    expect(queue.get()[0]?.leaving).toBe(false);
    queue.resume('focus');
    vi.advanceTimersByTime(0);
    expect(queue.get()[0]?.leaving).toBe(true);
  });

  it('brings the next after the fade alone when the one on screen is closed', () => {
    const queue = createToastQueue(TIMES);
    const first = queue.push({ text: 'a' });
    queue.push({ text: 'b' });
    queue.dismiss(first);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual(['b']);
    // And b, alone now, has its whole four seconds.
    vi.advanceTimersByTime(3999);
    expect(queue.get()[0]?.leaving).toBe(false);
  });

  it('goes back to the whole stay when the one that waited is withdrawn', () => {
    const queue = createToastQueue(TIMES);
    queue.push({ text: 'a' });
    const second = queue.push({ text: 'b' });
    vi.advanceTimersByTime(1000);
    queue.dismiss(second);
    vi.advanceTimersByTime(2999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(queue.get()).toEqual([]);
  });

  it('stops the clock while paused and continues with the time that was left', () => {
    const queue = createToastQueue(TIMES);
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
    const queue = createToastQueue(TIMES);
    queue.push({ text: 'failed', tone: 'error' });
    vi.advanceTimersByTime(9999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(queue.get()).toEqual([]);
  });

  it('keeps what asks to stay until it is dismissed, with the rest waiting behind it', () => {
    const queue = createToastQueue(TIMES);
    const id = queue.push({ text: 'must be read', sticky: true });
    queue.push({ text: 'next' });
    vi.advanceTimersByTime(600_000);
    expect(texts(queue)).toEqual(['must be read']);
    queue.dismiss(id);
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual(['next']);
  });

  it('replaces a toast with the same id and restarts its clock', () => {
    const queue = createToastQueue(TIMES);
    queue.push({ id: 'copy', text: 'one' });
    vi.advanceTimersByTime(3900);
    queue.push({ id: 'copy', text: 'two' });
    expect(texts(queue)).toEqual(['two']);
    vi.advanceTimersByTime(3900);
    expect(queue.get()[0]?.leaving).toBe(false);
  });

  it('renames what a toast is about where it stands, keeping its clock and its place', () => {
    const queue = createToastQueue(TIMES);
    const seen: (string | undefined)[] = [];
    queue.subscribe(() => seen.push(queue.get()[0]?.about));
    queue.push({ id: 'thread:a', text: 'Finished', about: 'Write the invoice export' });
    queue.push({ id: 'thread:b', text: 'Finished', about: 'Fix the form' });
    vi.advanceTimersByTime(1500);

    // On screen: the new name at once, and the clock goes on where it was.
    expect(queue.rename('thread:a', 'Invoice export')).toBe(true);
    expect(queue.get()[0]).toMatchObject({ text: 'Finished', about: 'Invoice export' });
    expect(seen.at(-1)).toBe('Invoice export');
    vi.advanceTimersByTime(499);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);

    // Waiting: it shows with the name it has by then.
    expect(queue.rename('thread:b', 'Form validation')).toBe(true);
    vi.advanceTimersByTime(200);
    expect(queue.get()[0]).toMatchObject({ id: 'thread:b', about: 'Form validation' });

    // Gone, or never about anything: nothing comes back.
    vi.advanceTimersByTime(4200);
    expect(queue.get()).toEqual([]);
    expect(queue.rename('thread:a', 'Again')).toBe(false);
    queue.push({ id: 'plain', text: 'Copied' });
    expect(queue.rename('plain', 'Something')).toBe(false);
    expect(queue.get()[0]?.about).toBeUndefined();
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

  it('holds what arrives while a dialog is open; once it closes they come one by one', () => {
    const queue = createToastQueue(TIMES);
    queue.push({ text: 'before' });
    vi.advanceTimersByTime(3000);

    queue.hold('modal');
    queue.push({ text: 'during' });
    queue.push({ text: 'failed', tone: 'error' });
    // Nothing takes the place of the one already there, and its clock stands still.
    expect(texts(queue)).toEqual(['before']);
    vi.advanceTimersByTime(60_000);
    expect(queue.get()[0]?.leaving).toBe(false);

    queue.release('modal');
    expect(texts(queue)).toEqual(['before']);
    // It had its two seconds before the dialog opened: it makes room at once.
    vi.advanceTimersByTime(0);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    expect(texts(queue)).toEqual(['during']);
    vi.advanceTimersByTime(2000);
    expect(queue.get()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(200);
    // The failure is the last: its whole ten seconds.
    expect(texts(queue)).toEqual(['failed']);
    vi.advanceTimersByTime(9999);
    expect(queue.get()[0]?.leaving).toBe(false);
    vi.advanceTimersByTime(1);
    expect(queue.get()[0]?.leaving).toBe(true);
  });

  it('keeps holding until every reason is gone, and shows nothing new while held', () => {
    const queue = createToastQueue(TIMES);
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
    const queue = createToastQueue(TIMES);
    queue.hold('modal');
    queue.push({ id: 'sync', text: 'Pulling' });
    queue.push({ id: 'sync', text: 'Pulled 3 commits' });
    expect(texts(queue)).toEqual([]);
    queue.release('modal');
    expect(texts(queue)).toEqual(['Pulled 3 commits']);
  });
});
