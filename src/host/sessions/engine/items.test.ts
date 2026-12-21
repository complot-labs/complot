import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item, ItemOp } from '../../../shared/sessions';
import { EMIT_INTERVAL_MS, ItemLog, type Timers } from './items';
import type { SessionStore } from './store';

/** A store that keeps nothing: the log's own copies are what these tests read. */
const store = {
  maxSeq: () => 0,
  getItem: () => undefined,
  insertItem: () => undefined,
  saveItem: () => undefined,
  transaction: (run: () => void) => run(),
} as unknown as SessionStore;

/** Timers the test fires by hand, each with the wait it was asked for. */
function fakeTimers() {
  const waiting: { task: () => void; ms: number }[] = [];
  const timers: Timers = {
    setTimeout(task, ms) {
      const entry = { task, ms };
      waiting.push(entry);
      return entry;
    },
    clearTimeout(handle) {
      const at = waiting.indexOf(handle as { task: () => void; ms: number });
      if (at >= 0) waiting.splice(at, 1);
    },
  };
  return {
    timers,
    /** The waits asked for and not fired yet, shortest first: the write's is the long one. */
    waits: () => waiting.map((entry) => entry.ms).sort((a, b) => a - b),
    /** Fires the shortest wait. */
    fire() {
      waiting.sort((a, b) => a.ms - b.ms);
      waiting.shift()?.task();
    },
  };
}

function setup() {
  const clock = fakeTimers();
  const batches: ItemOp[][] = [];
  const log = new ItemLog({
    store,
    threadId: 'thread-1',
    outputDir: 'unused',
    publish: (ops) => batches.push([...ops]),
    timers: clock.timers,
    now: () => 1000,
  });
  const answer = (): Item =>
    log.add({ turnId: 'turn-1', kind: 'text', text: '', streaming: true } as never);
  return { clock, batches, log, answer };
}

describe('the batches a thread’s items leave in', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lets what comes after a quiet moment leave in the next turn, all of that turn together', () => {
    const { clock, batches, log, answer } = setup();
    const item = answer();
    log.append(item.id, 'The total');
    log.append(item.id, ' is');
    // One wait for the batch, of no length: nothing else has left lately.
    expect(clock.waits()[0]).toBe(0);
    expect(batches).toHaveLength(0);
    clock.fire();
    // One batch: the item as it is by then, the pieces that came in the same turn inside it.
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
    expect(batches[0]?.[0]).toMatchObject({
      op: 'add',
      item: { id: item.id, text: 'The total is' },
    });
  });

  it('keeps the batches an interval apart while the pieces come fast', () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { clock, batches, log, answer } = setup();
    const item = answer();
    clock.fire();
    expect(batches).toHaveLength(1);
    // Ten milliseconds after a batch left: the next one waits for the rest of the interval.
    now += 10;
    log.append(item.id, 'a');
    expect(clock.waits()[0]).toBe(EMIT_INTERVAL_MS - 10);
    now += 5;
    log.append(item.id, 'b');
    // One wait serves the batch, however many pieces join it.
    expect(clock.waits().filter((ms) => ms <= EMIT_INTERVAL_MS)).toHaveLength(1);
    now += EMIT_INTERVAL_MS - 15;
    clock.fire();
    expect(batches[1]).toEqual([{ op: 'append', id: item.id, text: 'ab' }]);
  });

  it('does not hold back a piece that comes long after the last one', () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { clock, batches, log, answer } = setup();
    const item = answer();
    clock.fire();
    now += 130;
    log.append(item.id, 'A piece, an eighth of a second later');
    expect(clock.waits()[0]).toBe(0);
    clock.fire();
    expect(batches).toHaveLength(2);
  });

  it('never waits longer than the interval, whatever the clock says', () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { clock, log, answer } = setup();
    const item = answer();
    clock.fire();
    // A clock that went back (it must not, but a wait is never worth more than an interval).
    now -= 10_000;
    log.append(item.id, 'x');
    expect(clock.waits()[0]).toBe(EMIT_INTERVAL_MS);
  });

  it('publishes at once when asked, and the wait it had is gone', () => {
    const { clock, batches, log, answer } = setup();
    const item = answer();
    log.append(item.id, 'now');
    log.emit();
    expect(batches).toHaveLength(1);
    expect(clock.waits().filter((ms) => ms <= EMIT_INTERVAL_MS)).toHaveLength(0);
  });
});
