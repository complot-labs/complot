import { afterEach, describe, expect, it } from 'vitest';
import type { MessageOrigin } from '../../../shared/sessions';
import type { Timers } from './items';
import { type Harness, ManualDriver, makeHarness, threadParams } from './testing';

/** The engine's own clock, moved by hand. */
class Clock implements Timers {
  now = 1_000_000;
  #next = 1;
  readonly #timers = new Map<number, { at: number; run: () => void }>();

  setTimeout(run: () => void, ms: number): number {
    const id = this.#next++;
    this.#timers.set(id, { at: this.now + ms, run });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.#timers.delete(handle as number);
  }

  /** Runs what falls due, in order, letting each piece of work settle. */
  async pass(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.#timers]
        .filter(([, t]) => t.at <= end)
        .sort((a, b) => a[1].at - b[1].at);
      const [first] = due;
      if (first === undefined) break;
      this.#timers.delete(first[0]);
      this.now = Math.max(this.now, first[1].at);
      first[1].run();
      await settled();
    }
    this.now = end;
    await settled();
  }
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const GB = 1024 ** 3;
const MINUTE = 60_000;

const harnesses: Harness[] = [];
afterEach(async () => {
  for (const harness of harnesses.splice(0)) await harness.dispose();
});

async function setup(options: {
  minutes?: number;
  memory?: () => { free: number; total: number };
}) {
  const driver = new ManualDriver();
  const clock = new Clock();
  const harness = await makeHarness({
    drivers: [driver],
    settings: { 'sessions.idleCloseMinutes': options.minutes ?? 10 },
    timers: clock,
    now: () => clock.now,
    ...(options.memory === undefined ? {} : { memory: options.memory }),
  });
  harnesses.push(harness);
  /** One turn, from its message to its end, in a new thread or the one given. */
  const turn = async (threadId?: string, origin?: MessageOrigin) => {
    const id = threadId ?? (await harness.engine.createThread(threadParams())).id;
    await harness.engine.send({
      threadId: id,
      text: 'hi',
      attachments: [],
      whenBusy: 'auto',
      ...(origin === undefined ? {} : { origin }),
    });
    await settled();
    const session = driver.last;
    const end = async () => {
      session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
      await settled();
      clock.now += 1;
    };
    return { id, session, end };
  };
  return { driver, clock, harness, turn };
}

const FIRE: MessageOrigin = { kind: 'watch', watchId: 'w1', app: 'Inbox', count: 1, said: '' };

describe('sessions that wait for a next message', () => {
  it('stay for the three last used; an older one closes at once, one at work never', async () => {
    const { turn, clock } = await setup({});
    const works = await turn();
    const done = [];
    for (let i = 0; i < 4; i++) {
      const one = await turn();
      await one.end();
      done.push(one);
    }
    expect(done.map((one) => one.session.closed)).toEqual([true, false, false, false]);
    expect(works.session.closed).toBe(false);
    // The setting is still how long they wait at most.
    await clock.pass(10 * MINUTE);
    expect(done.every((one) => one.session.closed)).toBe(true);
    expect(works.session.closed).toBe(false);
  });

  it('close about a minute after a watch, without taking the place of the person’s own', async () => {
    const { turn, clock } = await setup({});
    const own = [];
    for (let i = 0; i < 3; i++) {
      const one = await turn();
      await one.end();
      own.push(one);
    }
    const fired = await turn(undefined, FIRE);
    await fired.end();
    expect(fired.session.closed).toBe(true);
    expect(own.map((one) => one.session.closed)).toEqual([false, false, false]);

    const { turn: turnAlone, clock: other } = await setup({});
    const alone = await turnAlone(undefined, FIRE);
    await alone.end();
    await other.pass(MINUTE / 2);
    expect(alone.session.closed).toBe(false);
    await other.pass(MINUTE);
    expect(alone.session.closed).toBe(true);
    await clock.pass(0);
  });

  it('a watch in a conversation the person just used does not shorten its wait', async () => {
    const { turn, clock } = await setup({});
    const own = await turn();
    await own.end();
    const fired = await turn(own.id, FIRE);
    expect(fired.session).toBe(own.session);
    await fired.end();
    await clock.pass(5 * MINUTE);
    expect(own.session.closed).toBe(false);
    await clock.pass(6 * MINUTE);
    expect(own.session.closed).toBe(true);
  });

  it('close sooner while the computer is short of memory', async () => {
    let free = 8 * GB;
    const { turn, clock } = await setup({ memory: () => ({ free, total: 14 * GB }) });
    const before = await turn();
    await before.end();
    const last = await turn();
    await last.end();
    await clock.pass(MINUTE);
    expect([before.session.closed, last.session.closed]).toEqual([false, false]);
    free = GB / 2;
    // The one just used stays a little: the person may be reading its answer.
    await clock.pass(MINUTE / 2);
    expect([before.session.closed, last.session.closed]).toEqual([true, false]);
    await clock.pass(MINUTE);
    expect(last.session.closed).toBe(true);
  });

  it('are never closed while something of theirs goes on in the background', async () => {
    const { turn, clock, harness } = await setup({ minutes: 2 });
    let going = true;
    const one = await turn();
    Object.assign(one.session, { background: () => going });
    await one.end();
    const served = await turn();
    let serves = true;
    harness.engine.addBackgroundSource((threadId) => threadId === served.id && serves);
    await served.end();
    await clock.pass(10 * MINUTE);
    expect([one.session.closed, served.session.closed]).toEqual([false, false]);
    going = false;
    serves = false;
    await clock.pass(2 * MINUTE);
    expect([one.session.closed, served.session.closed]).toEqual([true, true]);
  });

  it('are left their whole time when a call of theirs was still open at the end', async () => {
    const { turn, clock } = await setup({});
    const one = await turn(undefined, FIRE);
    one.session.emit({
      type: 'tool',
      id: 'agent-1',
      tool: {
        name: 'spawn_agent',
        category: 'agent',
        title: 'Look into it',
        status: 'running',
        detail: null,
        startedAt: clock.now,
        endedAt: null,
        parentItemId: null,
      },
    });
    await one.end();
    for (let i = 0; i < 3; i++) await (await turn()).end();
    expect(one.session.closed).toBe(false);
    await clock.pass(5 * MINUTE);
    expect(one.session.closed).toBe(false);
    await clock.pass(6 * MINUTE);
    expect(one.session.closed).toBe(true);
  });

  it('stay open with the setting at never', async () => {
    const { turn, clock } = await setup({
      minutes: 0,
      memory: () => ({ free: 1, total: 14 * GB }),
    });
    const all = [];
    for (let i = 0; i < 5; i++) {
      const one = await turn();
      await one.end();
      all.push(one);
    }
    await clock.pass(60 * MINUTE);
    expect(all.some((one) => one.session.closed)).toBe(false);
  });
});
