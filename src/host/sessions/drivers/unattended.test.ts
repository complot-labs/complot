import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriverEvent, SessionOptions } from '../driver';
import { silent } from '../engine/testing';
import { ClaudeLimits } from './claude/limits';
import { ClaudeSession, type QueryLike } from './claude/session';
import { claudeStrings } from './claude/strings';
import { loadFixture } from './codex/replay';
import { codexStrings } from './codex/strings';
import { Collector, replayDriver } from './codex/test-support';
import { silentMinutes, UNATTENDED_END_MS, UNATTENDED_OPEN_MS, UnattendedTurn } from './unattended';

/**
 * A turn nobody watches whose tool falls silent for good ends by itself, so what waits behind it
 * goes on; a command, a sub-agent and a question to the person are not silence.
 */

const MINUTE = 60_000;

describe('the end of a silent turn', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function rig() {
    const state = { open: null as 'person' | 'work' | null };
    const ends: number[] = [];
    const turn = new UnattendedTurn({ open: () => state.open, end: (ms) => ends.push(ms) });
    return { state, ends, turn };
  }

  it('comes after the short time with nothing open, counted from the last sign', () => {
    const { ends, turn } = rig();
    turn.start();
    vi.advanceTimersByTime(10 * MINUTE);
    turn.sign();
    vi.advanceTimersByTime(UNATTENDED_END_MS - MINUTE);
    expect(ends).toEqual([]);
    vi.advanceTimersByTime(MINUTE);
    expect(ends).toEqual([UNATTENDED_END_MS]);
    vi.advanceTimersByTime(UNATTENDED_OPEN_MS);
    expect(ends).toHaveLength(1);
  });

  it('leaves work that is open the long time', () => {
    const { state, ends, turn } = rig();
    state.open = 'work';
    turn.start();
    vi.advanceTimersByTime(UNATTENDED_OPEN_MS - MINUTE);
    expect(ends).toEqual([]);
    vi.advanceTimersByTime(MINUTE);
    expect(ends).toEqual([UNATTENDED_OPEN_MS]);
  });

  it('never counts the wait for the person', () => {
    const { state, ends, turn } = rig();
    state.open = 'person';
    turn.start();
    vi.advanceTimersByTime(3 * UNATTENDED_OPEN_MS);
    expect(ends).toEqual([]);
    state.open = null;
    vi.advanceTimersByTime(2 * UNATTENDED_END_MS);
    expect(ends).toHaveLength(1);
  });

  it('does not count the time the computer slept, and stops with the turn', () => {
    const { ends, turn } = rig();
    turn.start();
    // Asleep for a night: the wall clock jumps, the timers stand still.
    vi.advanceTimersByTime(MINUTE);
    vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
    vi.advanceTimersByTime(UNATTENDED_END_MS - MINUTE);
    expect(ends).toEqual([]);
    turn.stop();
    vi.advanceTimersByTime(UNATTENDED_OPEN_MS);
    expect(ends).toEqual([]);
  });

  it('says why in words', () => {
    expect(silentMinutes(UNATTENDED_END_MS + 400)).toBe(15);
    expect(claudeStrings.en.silent(15)).toBe('Claude Code said nothing for 15 minutes');
    expect(codexStrings.es.silent(1)).toBe('Codex no dijo nada en 1 minuto');
  });
});

/** A tool's stream the test feeds; it goes on until closed. */
function feed(): { readonly query: QueryLike; push(message: unknown): void; closed(): boolean } {
  const queue: unknown[] = [];
  let wake: () => void = () => undefined;
  let over = false;
  const query = {
    async *[Symbol.asyncIterator]() {
      while (!over) {
        const next = queue.shift();
        if (next !== undefined) yield next;
        else {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
    },
    interrupt: async () => undefined,
    initializationResult: () => new Promise(() => undefined),
    close: () => {
      over = true;
      wake();
    },
  } as unknown as QueryLike;
  return {
    query,
    push: (message) => {
      queue.push(message);
      wake();
    },
    closed: () => over,
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Claude Code', () => {
  function open() {
    const events: DriverEvent[] = [];
    const tool = feed();
    const session = new ClaudeSession(
      {
        cwd: 'C:/work',
        env: {},
        controls: {},
        resume: null,
        instructions: null,
        toolServers: [],
        additionalDirectories: [],
        onEvent: (event: DriverEvent) => events.push(event),
        onRequest: () => new Promise(() => undefined),
      } as unknown as SessionOptions,
      {
        query: () => tool.query,
        executable: 'claude',
        catalog: null,
        limits: new ClaudeLimits(),
        strings: () => claudeStrings.en,
        log: silent,
        silentWords: () => 'said nothing',
        silence: { endMs: 60, openMs: 400 },
      },
    );
    const input = (unattended: boolean) => ({ text: 'Check', attachments: [], unattended });
    return { events, tool, session, input };
  }
  const call = (id: string) => ({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'm1', content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] },
  });

  it('closes a turn nobody watches that fell silent, as failed, with its reason', async () => {
    const { events, tool, session, input } = open();
    await session.send(input(true));
    await wait(150);
    expect(events.at(-1)).toEqual({ type: 'closed', error: 'said nothing' });
    expect(tool.closed()).toBe(true);
  });

  it('never ends the person’s own turn, nor one whose command runs', async () => {
    const mine = open();
    await mine.session.send(mine.input(false));
    const working = open();
    await working.session.send(working.input(true));
    working.tool.push(call('t1'));
    await wait(200);
    expect(mine.events.some((event) => event.type === 'closed')).toBe(false);
    expect(working.events.some((event) => event.type === 'closed')).toBe(false);
    await wait(400);
    expect(working.events.at(-1)).toEqual({ type: 'closed', error: 'said nothing' });
    await mine.session.close();
  });
});

describe('Codex', () => {
  it('closes a turn nobody watches that fell silent, as failed, with its reason', async () => {
    const recording = loadFixture('one-word').filter(
      (line) => line.msg.method !== 'turn/completed',
    );
    const { driver } = replayDriver(recording, { silence: { endMs: 80, openMs: 5_000 } });
    const seen = new Collector();
    const session = await driver.open(
      seen.options({ controls: { model: 'gpt-6-luna', effort: 'low' } }),
    );
    await session.send({ text: 'Say hi', attachments: [], unattended: true });
    await wait(400);
    expect(seen.of('turnEnded')).toMatchObject([
      { status: 'failed', error: 'Codex said nothing for 1 minute' },
    ]);
    expect(seen.of('closed')).toMatchObject([{ error: 'Codex said nothing for 1 minute' }]);
    await driver.dispose();
  });
});
