import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Item, ItemOp, PersonRequest, ToolCall } from '../../../shared/sessions';
import type { DriverRequest } from '../driver';
import { DISPOSE_LIMIT_MS } from '../drivers/lifecycle';
import { sessionStrings } from '../strings';
import type { SessionsEvent } from './service';
import {
  type Harness,
  ManualDriver,
  makeHarness,
  projectScope,
  recordingLog,
  sleep,
  threadParams,
} from './testing';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function setup(
  options: {
    driver?: ManualDriver;
    settings?: Record<string, unknown>;
    log?: ReturnType<typeof recordingLog>;
  } = {},
) {
  const driver = options.driver ?? new ManualDriver();
  const harness = await makeHarness({
    drivers: [driver],
    settings: options.settings,
    ...(options.log === undefined ? {} : { log: options.log }),
  });
  cleanup.push(() => harness.dispose());
  return { harness, driver, engine: harness.engine };
}

function items(harness: Harness, threadId: string): Item[] {
  return [...harness.engine.items({ threadId, beforeSeq: null, limit: 500 }).items];
}

function opsOf(events: readonly SessionsEvent[], threadId: string): ItemOp[][] {
  return events
    .filter((e): e is Extract<SessionsEvent, { type: 'itemsChanged' }> => e.type === 'itemsChanged')
    .filter((e) => e.threadId === threadId)
    .map((e) => [...e.ops]);
}

/** Lets the engine finish what it started (opening, sending). */
const settle = () => sleep(5);

function tool(name: string, overrides: Partial<ToolCall> = {}): ToolCall {
  return {
    name,
    category: 'other',
    title: name,
    status: 'running',
    detail: null,
    startedAt: 1,
    endedAt: null,
    parentItemId: null,
    ...overrides,
  };
}

describe('session engine: turns and items', () => {
  it("names a turn's model as the tool's model list wrote it", async () => {
    const { harness, driver, engine } = await setup();
    await engine.controls({ providerId: driver.id, values: {} });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'Hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'turnStarted', model: 'large' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: 'large', error: null });
    const ends = () => items(harness, thread.id).filter((item) => item.kind === 'turnEnd');
    expect(ends().at(-1)).toMatchObject({ summary: { model: 'large', modelName: 'Large' } });
    await engine.send({ threadId: thread.id, text: 'Again', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'turnStarted', model: 'unlisted-1' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: 'unlisted-1', error: null });
    const last = ends().at(-1);
    expect(last?.kind === 'turnEnd' && last.summary.modelName).toBeUndefined();
  });

  it('turns driver events into items and one turn summary', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    const { turnId } = await engine.send({
      threadId: thread.id,
      text: 'Fix the greeting\nplease',
      attachments: [],
      whenBusy: 'auto',
    });
    expect(turnId).not.toBeNull();
    await settle();
    const session = driver.last;
    expect(session.sent).toEqual([{ text: 'Fix the greeting\nplease', attachments: [] }]);
    expect(harness.busy.count).toBe(1);
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
    expect(engine.thread({ id: thread.id })?.title).toBe('Fix the greeting');

    session.emit({ type: 'turnStarted', model: 'small-1' });
    session.emit({ type: 'reasoning', id: 'r1', delta: 'Think' });
    session.emit({ type: 'reasoning', id: 'r1', delta: 'ing' });
    session.emit({ type: 'reasoningDone', id: 'r1', text: null });
    session.emit({ type: 'text', id: 't1', delta: 'Hel' });
    session.emit({ type: 'text', id: 't1', delta: 'lo' });
    session.emit({ type: 'textDone', id: 't1', text: 'Hello' });
    session.emit({ type: 'tool', id: 'a', tool: tool('Agent', { category: 'agent' }) });
    session.emit({ type: 'tool', id: 'b', tool: tool('Read', { parentItemId: 'a' }) });
    const edit = (path: string, added: number, removed: number): ToolCall =>
      tool('Edit', {
        category: 'edit',
        status: 'done',
        detail: { type: 'edit', path, added, removed, patch: null },
      });
    session.emit({ type: 'tool', id: 'e1', tool: { ...edit('a.ts', 3, 1), status: 'running' } });
    session.emit({ type: 'tool', id: 'e1', tool: edit('a.ts', 3, 1) });
    session.emit({ type: 'tool', id: 'e2', tool: edit('a.ts', 2, 0) });
    session.emit({ type: 'tool', id: 'e3', tool: edit('b.ts', 1, 4) });
    session.emit({ type: 'tool', id: 'e4', tool: { ...edit('c.ts', 9, 9), status: 'failed' } });
    session.emit({ type: 'plan', steps: [{ text: 'One', status: 'active' }] });
    session.emit({ type: 'plan', steps: [{ text: 'One', status: 'done' }] });
    session.emit({ type: 'text', id: 't2', delta: 'Done.' });
    session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });

    const all = items(harness, thread.id);
    expect(all.map((i) => i.kind)).toEqual([
      'user',
      'reasoning',
      'text',
      'tool',
      'tool',
      'tool',
      'tool',
      'tool',
      'tool',
      'plan',
      'text',
      'turnEnd',
    ]);
    expect(all.map((i) => i.seq)).toEqual(all.map((_, index) => index + 1));
    expect(all.every((i) => i.turnId === turnId)).toBe(true);
    const [, reasoning, text, agent, read] = all;
    expect(reasoning).toMatchObject({ kind: 'reasoning', text: 'Thinking', streaming: false });
    expect(reasoning?.kind === 'reasoning' && reasoning.durationMs).not.toBeNull();
    expect(text).toMatchObject({ kind: 'text', text: 'Hello', streaming: false });
    expect(read?.kind === 'tool' && read.tool.parentItemId).toBe(agent?.id);
    expect(all.filter((i) => i.kind === 'plan')).toHaveLength(1);
    expect(all[9]).toMatchObject({ steps: [{ text: 'One', status: 'done' }] });
    expect(all[10]).toMatchObject({ kind: 'text', text: 'Done.', streaming: false });
    // The agent and the read were still running: the turn end closes them.
    expect(agent?.kind === 'tool' && agent.tool.status).toBe('done');
    expect(all.at(-1)).toMatchObject({
      kind: 'turnEnd',
      summary: {
        status: 'completed',
        model: 'small-1',
        filesChanged: 2,
        added: 6,
        removed: 5,
        error: null,
      },
    });
    const after = engine.thread({ id: thread.id });
    expect(after).toMatchObject({ state: 'idle', unread: true, preview: 'Hello' });
    expect(harness.busy.count).toBe(0);
  });

  it('lists the end of a routine, never the words the conversation folds behind it', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    const ended = (name: string, reason: string) => ({
      level: 'info' as const,
      code: 'ended',
      text: `${name} ended: ${reason}`,
      resetsAt: null,
      subject: { kind: 'routine', id: name },
      life: { kind: 'routine' as const, name, reason },
    });
    await engine.send({ threadId: thread.id, text: 'Run', attachments: [], whenBusy: 'auto' });
    await settle();
    const session = driver.last;
    session.emit({ type: 'turnStarted', model: null });
    engine.note(thread.id, ended('Order check', 'every order has arrived'));
    session.emit({
      type: 'textDone',
      id: 't1',
      text: 'All four orders are in. I stopped checking.',
    });
    session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    expect(engine.thread({ id: thread.id })?.preview).toBe(
      'Order check ended: every order has arrived',
    );
    // Ended with no turn (its date came): the list shows that line too.
    engine.note(thread.id, ended('Bet check', 'its end date came'));
    expect(engine.thread({ id: thread.id })?.preview).toBe('Bet check ended: its end date came');
  });

  it('does not show an agent’s own hello as what it said last, and shows what comes after', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    const says = async (text: string, origin: { kind: 'greeting' } | null, reply: string) => {
      const sent = { threadId: thread.id, text, attachments: [], whenBusy: 'auto' as const };
      await engine.send({ ...sent, origin });
      await settle();
      const session = driver.last;
      session.emit({ type: 'turnStarted', model: null });
      session.emit({ type: 'textDone', id: `t-${text}`, text: reply });
      session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
      await settle();
      return engine.thread({ id: thread.id })?.preview;
    };
    expect(
      await says('Say hello', { kind: 'greeting' }, 'Hello. What do I start with?'),
    ).toBeNull();
    expect(await says('The orders', null, 'Two are late.')).toBe('Two are late.');
  });

  it('batches renderer updates and streams text as appends', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    await sleep(50);
    harness.events.length = 0;
    const session = driver.last;
    session.emit({ type: 'text', id: 't', delta: 'a' });
    await sleep(50);
    for (const delta of ['b', 'c', 'd']) session.emit({ type: 'text', id: 't', delta });
    await sleep(50);
    const batches = opsOf(harness.events, thread.id);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toMatchObject([{ op: 'add', item: { kind: 'text', text: 'a' } }]);
    const textId = batches[0]?.[0]?.op === 'add' ? batches[0][0].item.id : '';
    expect(batches[1]).toEqual([{ op: 'append', id: textId, text: 'bcd' }]);

    // Many changes inside one frame make one batch.
    harness.events.length = 0;
    for (let index = 0; index < 100; index++) session.emit({ type: 'text', id: 't', delta: '.' });
    session.emit({ type: 'tool', id: 'x', tool: tool('Run') });
    session.emit({ type: 'tool', id: 'x', tool: tool('Run', { status: 'done' }) });
    await sleep(50);
    const second = opsOf(harness.events, thread.id);
    expect(second).toHaveLength(1);
    expect(second[0]).toHaveLength(2);
    expect(second[0]?.[0]).toEqual({ op: 'append', id: textId, text: '.'.repeat(100) });
    expect(second[0]?.[1]).toMatchObject({ op: 'add', item: { tool: { status: 'done' } } });
  });

  it('publishes what a page holds before the page is read', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    await sleep(50);
    const session = driver.last;
    session.emit({ type: 'text', id: 't', delta: 'a' });
    await sleep(50);
    harness.events.length = 0;
    // Mid-frame: these are in the items but not yet published.
    for (const delta of ['b', 'c']) session.emit({ type: 'text', id: 't', delta });
    const page = items(harness, thread.id);
    expect(page.at(-1)).toMatchObject({ kind: 'text', text: 'abc' });
    expect(opsOf(harness.events, thread.id)).toEqual([
      [{ op: 'append', id: page.at(-1)?.id, text: 'bc' }],
    ]);
    // Nothing of it is published again afterwards.
    await sleep(50);
    expect(opsOf(harness.events, thread.id)).toHaveLength(1);
  });

  it('writes streaming text to the database without waiting for the turn', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'text', id: 't', delta: 'partial' });
    await sleep(300);
    const row = harness.db
      .prepare(`SELECT data FROM sessions_items WHERE thread_id = ? AND kind = 'text'`)
      .get(thread.id) as { data: string };
    expect(JSON.parse(row.data)).toMatchObject({ text: 'partial', streaming: true });
  });

  it('bounds long tool output and keeps the whole in a file', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const output = `${'x'.repeat(100)}\n`.repeat(1500);
    driver.last.emit({
      type: 'tool',
      id: 'cmd',
      tool: tool('Bash', {
        category: 'command',
        status: 'done',
        detail: {
          type: 'command',
          command: 'ls',
          cwd: null,
          output,
          truncated: false,
          exitCode: 0,
        },
      }),
    });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    const item = items(harness, thread.id).find((i) => i.kind === 'tool');
    if (item?.kind !== 'tool' || item.tool.detail?.type !== 'command') throw new Error('no tool');
    expect(item.tool.detail.truncated).toBe(true);
    expect(item.tool.detail.output.length).toBeLessThanOrEqual(64 * 1024);
    expect(output.endsWith(item.tool.detail.output)).toBe(true);
    expect(engine.toolOutput({ threadId: thread.id, itemId: item.id })?.text).toBe(output);
    await engine.removeThread({ id: thread.id });
    expect(existsSync(join(harness.dir, 'outputs', thread.id))).toBe(false);
  });

  it('fails the turn with a notice when the session cannot open', async () => {
    const driver = new ManualDriver();
    driver.failOpen = new Error('not signed in');
    const { harness, engine } = await setup({ driver });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const all = items(harness, thread.id);
    expect(all.map((i) => i.kind)).toEqual(['user', 'notice', 'turnEnd']);
    expect(all[1]).toMatchObject({ notice: { level: 'error', code: 'openFailed' } });
    expect(all[2]).toMatchObject({ summary: { status: 'failed', error: 'not signed in' } });
    expect(engine.thread({ id: thread.id })?.state).toBe('failed');
    expect(harness.busy.count).toBe(0);
  });

  it('ends the turn when the tool process exits mid-turn, and reopens with resume', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'one', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'closed', error: 'exit code 3' });
    const all = items(harness, thread.id);
    expect(all.at(-2)).toMatchObject({ notice: { code: 'processExited' } });
    expect(all.at(-1)).toMatchObject({ summary: { status: 'failed', error: 'exit code 3' } });
    await engine.send({ threadId: thread.id, text: 'two', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.sessions).toHaveLength(2);
    expect(driver.last.options.resume).toBe('conv-1');
  });
});

describe('session engine: requests', () => {
  it('waits for the person and resolves the tool with the answer', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const asked = driver.last.ask();
    await sleep(40);
    const waiting = engine.thread({ id: thread.id });
    expect(waiting?.state).toBe('waiting');
    const requestId = waiting?.pendingRequestId ?? '';
    const request = items(harness, thread.id).find((i) => i.kind === 'request');
    expect(request).toMatchObject({
      request: { id: requestId, state: 'pending', title: 'Run it?' },
    });

    expect(() =>
      engine.answer({
        threadId: thread.id,
        requestId,
        answer: { choiceId: 'maybe', text: null, picks: {} },
      }),
    ).toThrow(/not one the tool offered/);
    engine.answer({
      threadId: thread.id,
      requestId,
      answer: { choiceId: 'allow', text: null, picks: {} },
    });
    await expect(asked).resolves.toEqual({ choiceId: 'allow', text: null, picks: {} });
    expect(engine.thread({ id: thread.id })).toMatchObject({
      state: 'running',
      pendingRequestId: null,
    });
    expect(items(harness, thread.id).find((i) => i.kind === 'request')).toMatchObject({
      request: { state: 'answered', answeredWith: 'allow' },
    });
    expect(() =>
      engine.answer({
        threadId: thread.id,
        requestId,
        answer: { choiceId: 'allow', text: null, picks: {} },
      }),
    ).toThrow(/already answered/);
  });

  it('asks for a side panel page tool in words, without its input as data', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const input = '{"ref":"e1"}';
    driver.last.emit({
      type: 'tool',
      id: 'p1',
      tool: tool('complot-panel_click', {
        category: 'browser',
        detail: { type: 'generic', input, output: null },
      }),
    });
    // Never answered here: the turn's end closes them.
    void driver.last
      .ask({
        toolId: 'p1',
        title: 'complot-panel_click',
        detail: { type: 'generic', input, output: null },
      })
      .catch(() => null);
    void driver.last.ask({ title: 'Run it?' }).catch(() => null);
    const asked = items(harness, thread.id).flatMap((i) =>
      i.kind === 'request' ? [i.request] : [],
    );
    expect(asked.map((request) => [request.title, request.detail])).toEqual([
      ['Press on the page', null],
      ['Run it?', null],
    ]);
  });

  it('lets a call that acts on nothing through without a card, and asks about the rest', async () => {
    const { harness, driver, engine } = await setup();
    const screened: unknown[] = [];
    const remove = engine.addRequestScreen((call) => {
      screened.push(call);
      return call.input?.includes('"d14"') === true ? 'd14 is covered by “Reload”.' : null;
    });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const call = (id: string, input: string) => {
      const detail = { type: 'generic' as const, input, output: null };
      driver.last.emit({
        type: 'tool',
        id,
        tool: tool('complot-panel_click', { category: 'browser', detail }),
      });
      return driver.last.ask({ toolId: id, title: 'complot-panel_click', detail });
    };
    const covered = '{"tabId":"device","ref":"d14"}';
    await expect(call('p1', covered)).resolves.toEqual({
      choiceId: 'allow',
      text: null,
      picks: {},
    });
    expect(items(harness, thread.id).filter((i) => i.kind === 'request')).toEqual([]);
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
    // A press that lands where it should is asked about as usual.
    void call('p2', '{"tabId":"device","ref":"d2"}').catch(() => null);
    await sleep(20);
    const asked = items(harness, thread.id).flatMap((i) =>
      i.kind === 'request' ? [i.request.title] : [],
    );
    expect(asked).toEqual(['Press on the device']);
    expect(screened).toEqual([
      { threadId: thread.id, tool: 'complot-panel_click', input: covered },
      { threadId: thread.id, tool: 'complot-panel_click', input: '{"tabId":"device","ref":"d2"}' },
    ]);
    // The app's own asks are never screened.
    void engine.ask(thread.id, personRequest(), new AbortController().signal).catch(() => null);
    expect(screened).toHaveLength(2);
    remove();
  });

  it('validates question answers and records what was picked', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const asked = driver.last.ask({
      type: 'question',
      choices: [],
      questions: [
        {
          id: 'q',
          prompt: 'Which?',
          options: [
            { id: 'a', label: 'Apple', hint: null },
            { id: 'b', label: 'Pear', hint: null },
          ],
          multiple: false,
          allowText: true,
        },
      ],
    });
    const requestId = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    expect(() =>
      engine.answer({
        threadId: thread.id,
        requestId,
        answer: { choiceId: null, text: null, picks: { q: ['a', 'b'] } },
      }),
    ).toThrow(/one answer/);
    engine.answer({
      threadId: thread.id,
      requestId,
      answer: { choiceId: null, text: null, picks: { q: ['b'] } },
    });
    await expect(asked).resolves.toMatchObject({ picks: { q: ['b'] } });
    expect(items(harness, thread.id).find((i) => i.kind === 'request')).toMatchObject({
      request: { state: 'answered', answeredWith: 'Pear' },
    });
  });

  it('cancels pending requests when the turn is interrupted', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const asked = driver.last.ask();
    const failure = expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    await engine.interrupt({ threadId: thread.id });
    await failure;
    expect(driver.last.interrupts).toBe(1);
    const all = items(harness, thread.id);
    expect(all.find((i) => i.kind === 'request')).toMatchObject({
      request: { state: 'cancelled' },
    });
    expect(all.at(-2)).toMatchObject({ notice: { code: 'interrupted' } });
    expect(all.at(-1)).toMatchObject({ summary: { status: 'interrupted' } });
    expect(engine.thread({ id: thread.id })?.state).toBe('idle');
  });

  it('marks a request withdrawn by the tool as cancelled', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const controller = new AbortController();
    const asked = driver.last.ask({}, controller.signal);
    const failure = expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await failure;
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
    expect(items(harness, thread.id).find((i) => i.kind === 'request')).toMatchObject({
      request: { state: 'cancelled' },
    });
  });

  it('closes the turn itself when the tool does not confirm a stop', async () => {
    const driver = new ManualDriver();
    driver.endOnInterrupt = false;
    const { harness, engine } = await setup({ driver });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    await engine.interrupt({ threadId: thread.id });
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
    await sleep(300);
    expect(items(harness, thread.id).at(-1)).toMatchObject({ summary: { status: 'interrupted' } });
    expect(driver.last.closed).toBe(true);
    expect(harness.busy.count).toBe(0);
  });
});

describe('session engine: who answered a request', () => {
  const asked: Partial<DriverRequest> = {
    type: 'question',
    title: 'Is invoice 2041 paid?',
    choices: [],
    questions: [
      {
        id: 'q',
        prompt: 'Is invoice 2041 paid?',
        options: [
          { id: 'yes', label: 'Yes', hint: null },
          { id: 'no', label: 'No, not yet', hint: null },
        ],
        multiple: false,
        allowText: true,
      },
    ],
  };
  const audits = (log: ReturnType<typeof recordingLog>) =>
    log.lines.filter((line) => line.message === 'request answered').map((line) => line.fields);

  it('leaves one audit line per answer: how it arrived and who gave it, never the words', async () => {
    const log = recordingLog();
    const { driver, engine } = await setup({ log });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();

    // Typed words, with a key on the card.
    const typed = driver.last.ask(asked);
    const first = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    engine.answer({
      threadId: thread.id,
      requestId: first,
      answer: { choiceId: null, text: null, picks: {}, texts: { q: 'Paid on Friday' } },
      via: 'key',
    });
    // The tool gets the answer alone: how it arrived is the app's.
    await expect(typed).resolves.toEqual({
      choiceId: null,
      text: null,
      picks: {},
      texts: { q: 'Paid on Friday' },
    });
    // An option, pressed.
    void driver.last.ask(asked);
    const second = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    engine.answer({
      threadId: thread.id,
      requestId: second,
      answer: { choiceId: null, text: null, picks: { q: ['no'] } },
      via: 'press',
    });
    // A test hook's refusal of an approval.
    void driver.last.ask();
    const third = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    engine.answer({
      threadId: thread.id,
      requestId: third,
      answer: { choiceId: 'deny', text: null, picks: {} },
      via: 'test',
    });
    // The person's message sent while a question waits (Send now) is their answer, in words.
    void driver.last.ask(asked);
    const fourth = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    const queued = await engine.send({
      threadId: thread.id,
      text: 'Not yet, next week',
      attachments: [],
      whenBusy: 'queue',
    });
    await engine.sendQueued({ threadId: thread.id, queuedId: queued.queuedId ?? '' });

    expect(audits(log)).toEqual([
      {
        thread: thread.id,
        request: first,
        kind: 'question',
        choice: 'typed',
        typed: 14,
        via: 'key',
        by: 'person',
      },
      {
        thread: thread.id,
        request: second,
        kind: 'question',
        choice: 'q:no',
        typed: null,
        via: 'press',
        by: 'person',
      },
      {
        thread: thread.id,
        request: third,
        kind: 'approval',
        choice: 'deny',
        typed: null,
        via: 'test',
        by: 'test',
      },
      {
        thread: thread.id,
        request: fourth,
        kind: 'question',
        choice: 'typed',
        typed: 18,
        via: 'sendNow',
        by: 'person',
      },
    ]);
    // Answers can be private: the log keeps their length, never their words.
    const written = JSON.stringify(log.lines);
    expect(written).not.toContain('Paid on Friday');
    expect(written).not.toContain('next week');
  });

  it('tells an app that asked how its answer arrived', async () => {
    const { engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const answered = engine.ask(
      thread.id,
      { ...personRequest(), choices: [{ id: 'allow', label: 'Allow', role: 'allow' }] },
      new AbortController().signal,
    );
    const requestId = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    engine.answer({
      threadId: thread.id,
      requestId,
      answer: { choiceId: 'allow', text: null, picks: {} },
      via: 'press',
    });
    await expect(answered).resolves.toMatchObject({ choiceId: 'allow', via: 'press' });
  });

  it('shows a request the tool closed itself as left unanswered, and tells the tool next', async () => {
    const log = recordingLog();
    const { harness, driver, engine } = await setup({ log });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const controller = new AbortController();
    const asked1 = driver.last.ask(asked, controller.signal);
    const requestId = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    const failure = expect(asked1).rejects.toMatchObject({ name: 'AbortError' });
    // The tool settles its own question (it timed out, or answered it itself) and goes on.
    controller.abort();
    await failure;
    expect(items(harness, thread.id).find((i) => i.kind === 'request')).toMatchObject({
      request: { state: 'cancelled', leftBy: 'tool', answeredWith: null },
    });
    expect(audits(log)).toEqual([
      {
        thread: thread.id,
        request: requestId,
        kind: 'question',
        choice: null,
        typed: null,
        via: 'tool',
        by: 'tool',
      },
    ]);
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    await engine.send({ threadId: thread.id, text: 'Go on', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.last.sent.at(-1)?.text).toBe(
      '(From the app: your request «Is invoice 2041 paid?» closed before the person answered. They did not answer; take no answer to it as theirs.)\n\nGo on',
    );
    // Shown as the person wrote it, and said once.
    expect(
      items(harness, thread.id)
        .filter((i) => i.kind === 'user')
        .at(-1),
    ).toMatchObject({
      text: 'Go on',
    });
    await engine.send({ threadId: thread.id, text: 'Again', attachments: [], whenBusy: 'queue' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    expect(driver.last.sent.at(-1)?.text).toBe('Again');
  });

  it('a request the person stops with the turn is cancelled, not left by the tool', async () => {
    const log = recordingLog();
    const { harness, driver, engine } = await setup({ log });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const failure = expect(driver.last.ask(asked)).rejects.toMatchObject({ name: 'AbortError' });
    await engine.interrupt({ threadId: thread.id });
    await failure;
    const request = items(harness, thread.id).find((i) => i.kind === 'request');
    expect(request).toMatchObject({ request: { state: 'cancelled' } });
    expect(request?.kind === 'request' && request.request.leftBy).toBeFalsy();
    expect(audits(log)).toEqual([]);
  });
});

describe('session engine: send guards', () => {
  it('refuses every way a message reaches the tool while a guard says so', async () => {
    const { driver, engine } = await setup();
    let refusing = false;
    const refusal = { code: 'agents.paused', message: 'Planner is paused.' } as const;
    const remove = engine.addSendGuard((thread) =>
      refusing && thread.scope.kind === 'agent' ? refusal : null,
    );
    const thread = await engine.createThread({
      ...threadParams(),
      scope: { kind: 'agent', agentId: 'a1' },
    });
    const send = (text: string, whenBusy: 'auto' | 'queue' | 'steer') =>
      engine.send({ threadId: thread.id, text, attachments: [], whenBusy });
    await send('first', 'auto');
    await settle();
    const later = await send('later', 'queue');
    refusing = true;

    await expect(send('x', 'auto')).rejects.toMatchObject(refusal);
    await expect(send('x', 'queue')).rejects.toMatchObject(refusal);
    await expect(send('x', 'steer')).rejects.toMatchObject(refusal);
    await expect(engine.sendAndWait({ threadId: thread.id, text: 'x' })).rejects.toMatchObject(
      refusal,
    );
    await expect(
      engine.sendQueued({ threadId: thread.id, queuedId: later.queuedId ?? '' }),
    ).rejects.toMatchObject(refusal);
    expect(engine.thread({ id: thread.id })?.queued.map((q) => q.text)).toEqual(['later']);

    // The running turn ends: the queued message stays queued instead of starting.
    const session = driver.last;
    session.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    expect(session.sent.map((s) => s.text)).toEqual(['first']);
    expect(engine.thread({ id: thread.id })?.queued.map((q) => q.text)).toEqual(['later']);

    // A thread the guard does not refuse is untouched.
    const other = await engine.createThread(threadParams());
    await expect(
      engine.send({ threadId: other.id, text: 'hi', attachments: [], whenBusy: 'auto' }),
    ).resolves.toMatchObject({ queuedId: null });

    // Once the guard lets go, the held message can run.
    refusing = false;
    const run = await engine.sendQueued({ threadId: thread.id, queuedId: later.queuedId ?? '' });
    expect(run.turnId).not.toBeNull();
    await settle();
    expect(session.sent.map((s) => s.text)).toEqual(['first', 'later']);
    remove();
  });
});

describe('session engine: sending while busy', () => {
  it('queues, edits, removes and drains after a completed turn', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'first', attachments: [], whenBusy: 'auto' });
    await settle();
    const a = await engine.send({
      threadId: thread.id,
      text: 'a',
      attachments: [],
      whenBusy: 'auto',
    });
    const b = await engine.send({
      threadId: thread.id,
      text: 'b',
      attachments: [],
      whenBusy: 'queue',
    });
    const c = await engine.send({
      threadId: thread.id,
      text: 'c',
      attachments: [],
      whenBusy: 'queue',
    });
    expect(a.turnId).toBeNull();
    expect(engine.thread({ id: thread.id })?.queued.map((q) => q.text)).toEqual(['a', 'b', 'c']);
    engine.editQueued({ threadId: thread.id, queuedId: a.queuedId ?? '', text: 'a2' });
    engine.editQueued({ threadId: thread.id, queuedId: b.queuedId ?? '', text: null });
    expect(engine.thread({ id: thread.id })?.queued.map((q) => q.text)).toEqual(['a2', 'c']);
    expect(() =>
      engine.editQueued({ threadId: thread.id, queuedId: b.queuedId ?? '', text: 'x' }),
    ).toThrow(/already sent or removed/);

    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    expect(driver.last.sent.map((s) => s.text)).toEqual(['first', 'a2']);
    expect(engine.thread({ id: thread.id })?.queued.map((q) => q.text)).toEqual(['c']);
    expect(harness.busy.count).toBe(1);

    // An interrupted turn holds the queue; sendQueued runs a message now.
    await engine.interrupt({ threadId: thread.id });
    await settle();
    expect(engine.thread({ id: thread.id })?.queued).toHaveLength(1);
    // Where the conversation is listed, it says it stopped, never an earlier answer.
    expect(engine.thread({ id: thread.id })?.preview).toBe('Stopped');
    const run = await engine.sendQueued({ threadId: thread.id, queuedId: c.queuedId ?? '' });
    expect(run.turnId).not.toBeNull();
    await settle();
    expect(driver.last.sent.map((s) => s.text)).toEqual(['first', 'a2', 'c']);
    expect(engine.thread({ id: thread.id })?.queued).toHaveLength(0);
  });

  it('steers into the running turn when asked and the tool can', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    const { turnId } = await engine.send({
      threadId: thread.id,
      text: 'first',
      attachments: [],
      whenBusy: 'auto',
    });
    await settle();
    const steered = await engine.send({
      threadId: thread.id,
      text: 'also this',
      attachments: [],
      whenBusy: 'steer',
    });
    expect(steered).toEqual({ turnId, queuedId: null });
    expect(driver.last.steered.map((s) => s.text)).toEqual(['also this']);
    const users = items(harness, thread.id).filter((i) => i.kind === 'user');
    expect(users.map((u) => u.turnId)).toEqual([turnId, turnId]);

    // `auto` follows the setting.
    harness.settings['sessions.whenBusy'] = 'steer';
    await engine.send({ threadId: thread.id, text: 'more', attachments: [], whenBusy: 'auto' });
    expect(driver.last.steered).toHaveLength(2);
  });

  it('queues instead of steering when the tool cannot steer', async () => {
    const driver = new ManualDriver();
    driver.capabilities = ['approvals', 'interrupt', 'resume'];
    const { engine } = await setup({ driver, settings: { 'sessions.whenBusy': 'steer' } });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'first', attachments: [], whenBusy: 'auto' });
    await settle();
    const result = await engine.send({
      threadId: thread.id,
      text: 'second',
      attachments: [],
      whenBusy: 'steer',
    });
    expect(result.queuedId).not.toBeNull();
  });

  it('resolves sendAndWait when its turn ends, also from the queue', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    const first = engine.sendAndWait({ threadId: thread.id, text: 'one' });
    await settle();
    const second = engine.sendAndWait({ threadId: thread.id, text: 'two' });
    await settle();
    driver.last.emit({ type: 'textDone', id: 'x', text: 'Answer one' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await expect(first).resolves.toMatchObject({ status: 'completed', text: 'Answer one' });
    await settle();
    driver.last.emit({ type: 'textDone', id: 'y', text: 'Answer two' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await expect(second).resolves.toMatchObject({ status: 'completed', text: 'Answer two' });
  });
});

describe('session engine: threads, controls and lifecycle', () => {
  it('remembers the last controls per provider but never unrestricted access', async () => {
    const { engine } = await setup();
    const first = await engine.createThread({
      ...threadParams(),
      controls: { model: 'large', access: 'yolo' },
    });
    expect(first.controls).toEqual({ model: 'large', access: 'yolo' });
    const second = await engine.createThread(threadParams());
    expect(second.controls).toEqual({ model: 'large', access: 'careful' });
    await expect(
      engine.createThread({ ...threadParams(), controls: { model: 'huge' } }),
    ).rejects.toMatchObject({ code: 'invalid_params' });
    await expect(engine.createThread({ ...threadParams('nope') })).rejects.toMatchObject({
      code: 'sessions.unknown_provider',
    });
  });

  it('applies control changes to the live session and restarts when the tool asks', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    await engine.updateThread({
      id: thread.id,
      title: null,
      controls: { model: 'large' },
      cwd: null,
      archived: null,
      unread: null,
    });
    expect(driver.last.controls).toEqual([['model', 'large']]);
    driver.setControlResult = 'restartNeeded';
    await engine.updateThread({
      id: thread.id,
      title: null,
      controls: { access: 'edits' },
      cwd: null,
      archived: null,
      unread: null,
    });
    expect(driver.last.closed).toBe(false);
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    expect(driver.last.closed).toBe(true);
    await engine.send({ threadId: thread.id, text: 'again', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.sessions).toHaveLength(2);
    expect(driver.last.options.resume).toBe('conv-1');
    expect(driver.last.options.controls).toEqual({ model: 'large', access: 'edits' });
  });

  it('names a thread after its first turn unless the person named it', async () => {
    const driver = new ManualDriver();
    driver.generated = '"Greeting fix"';
    const { engine } = await setup({ driver });
    const thread = await engine.createThread(threadParams());
    expect(thread).toMatchObject({ title: '', titleSource: 'placeholder' });
    await engine.send({ threadId: thread.id, text: 'Fix it', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(20);
    expect(engine.thread({ id: thread.id })).toMatchObject({
      title: 'Greeting fix',
      titleSource: 'generated',
    });

    const named = await engine.createThread({ ...threadParams(), title: 'Mine' });
    await engine.send({ threadId: named.id, text: 'go', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(20);
    expect(engine.thread({ id: named.id })).toMatchObject({ title: 'Mine', titleSource: 'person' });
  });

  it('lists, archives, forks and removes threads', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.createThread({ ...threadParams(), scope: { kind: 'agent', agentId: 'a1' } });
    expect(engine.threads({ scope: projectScope, archived: false })).toHaveLength(1);
    expect(engine.threads({ scope: null, archived: false })).toHaveLength(2);

    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'textDone', id: 't', text: 'Hello' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });

    const fork = await engine.forkThread({ id: thread.id });
    expect(items(harness, fork.id).map((i) => i.kind)).toEqual(['user', 'text', 'turnEnd']);
    await engine.send({ threadId: fork.id, text: 'branch', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.last.options).toMatchObject({ resume: 'conv-1', fork: true });

    await engine.updateThread({
      id: thread.id,
      title: null,
      controls: null,
      cwd: null,
      archived: true,
      unread: false,
    });
    expect(engine.threads({ scope: projectScope, archived: true }).map((t) => t.id)).toEqual([
      thread.id,
    ]);
    await engine.removeThread({ id: thread.id });
    expect(engine.thread({ id: thread.id })).toBeNull();
    expect(harness.events.some((e) => e.type === 'threadRemoved')).toBe(true);
  });

  it('names a fork after its source, then after its own first message', async () => {
    const driver = new ManualDriver();
    driver.generated = 'Greeting in Spanish';
    const { harness, engine } = await setup({ driver });
    const thread = await engine.createThread(threadParams());
    await engine.send({
      threadId: thread.id,
      text: 'Fix the greeting',
      attachments: [],
      whenBusy: 'auto',
    });
    await settle();
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await engine.updateThread({
      id: thread.id,
      title: 'Greeting fix',
      controls: null,
      cwd: null,
      archived: null,
      unread: null,
    });

    const fork = await engine.forkThread({ id: thread.id });
    expect(fork).toMatchObject({ title: 'Fork of “Greeting fix”', titleSource: 'placeholder' });
    // A fork of a fork that sent nothing yet is not "Fork of “Fork of …”".
    const again = await engine.forkThread({ id: fork.id });
    expect(again.title).toBe('Fork of “Greeting fix”');
    expect(engine.thread({ id: thread.id })?.title).toBe('Greeting fix');

    await engine.send({
      threadId: fork.id,
      text: 'Now in Spanish\nplease',
      attachments: [],
      whenBusy: 'auto',
    });
    await settle();
    expect(engine.thread({ id: fork.id })?.title).toBe('Now in Spanish');
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(20);
    // The title is written from the fork's own message, not the copied one.
    expect(driver.generatedFrom.at(-1)).toBe('Now in Spanish\nplease');
    expect(engine.thread({ id: fork.id })).toMatchObject({
      title: 'Greeting in Spanish',
      titleSource: 'generated',
    });
    // A second message does not rename it.
    await engine.send({
      threadId: fork.id,
      text: 'And shorter',
      attachments: [],
      whenBusy: 'auto',
    });
    await settle();
    expect(engine.thread({ id: fork.id })?.title).toBe('Greeting in Spanish');
    expect(harness.store.firstOwnUserText(thread.id)).toBe('Fix the greeting');
  });

  it('names a fork in both languages, and when its source has no title yet', () => {
    expect(sessionStrings.en.forkTitle('Saludo')).toBe('Fork of “Saludo”');
    expect(sessionStrings.es.forkTitle('Saludo')).toBe('Bifurcación de «Saludo»');
    expect(sessionStrings.es.forkTitle('')).toBe('Bifurcación');
    expect(sessionStrings.en.forkTitle('')).toBe('Fork');
  });

  it('refuses to fork when the tool cannot', async () => {
    const driver = new ManualDriver();
    driver.capabilities = ['interrupt', 'resume'];
    const { engine } = await setup({ driver });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await expect(engine.forkThread({ id: thread.id })).rejects.toMatchObject({
      code: 'sessions.unsupported',
    });
  });

  it('closes an idle session after the set minutes and resumes on the next send', async () => {
    const { driver, engine } = await setup({ settings: { 'sessions.idleCloseMinutes': 0.002 } });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(250);
    expect(driver.last.closed).toBe(true);
    await engine.send({ threadId: thread.id, text: 'again', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.sessions).toHaveLength(2);
    expect(driver.last.options.resume).toBe('conv-1');
  });

  it('persists threads and items and reloads them in a new engine', async () => {
    const driver = new ManualDriver();
    const first = await makeHarness({ drivers: [driver] });
    const thread = await first.engine.createThread(threadParams());
    await first.engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'text', id: 't', delta: 'Hel' });
    driver.last.emit({ type: 'textDone', id: 't', text: 'Hello' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: 'm', error: null });
    await first.close();

    const second = await makeHarness({ drivers: [driver], dir: first.dir });
    cleanup.push(() => second.dispose());
    expect(second.engine.thread({ id: thread.id })).toMatchObject({ state: 'idle', title: 'hi' });
    expect(items(second, thread.id).map((i) => i.kind)).toEqual(['user', 'text', 'turnEnd']);
    await second.engine.send({
      threadId: thread.id,
      text: 'next',
      attachments: [],
      whenBusy: 'auto',
    });
    await settle();
    expect(driver.last.options.resume).toBe('conv-1');
  });

  it('closes turns a crashed host left running, with a notice', async () => {
    const driver = new ManualDriver();
    const first = await makeHarness({ drivers: [driver] });
    const thread = await first.engine.createThread(threadParams());
    await first.engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    // An ask its own domain keeps; one of the tool's waits on (`lapsed.test.ts`).
    void driver.last.ask({ kept: true }).catch(() => undefined);
    driver.last.emit({ type: 'text', id: 't', delta: 'Half an ans' });
    await sleep(300); // the streaming text reaches the database; then the host "crashes"

    const second = await makeHarness({ drivers: [new ManualDriver()], dir: first.dir });
    cleanup.push(async () => {
      first.db.close();
      await second.dispose();
    });
    const all = items(second, thread.id);
    expect(all.map((i) => i.kind)).toEqual(['user', 'request', 'text', 'notice', 'turnEnd']);
    expect(all[1]).toMatchObject({ request: { state: 'cancelled' } });
    expect(all[2]).toMatchObject({ text: 'Half an ans', streaming: false });
    expect(all[3]).toMatchObject({ notice: { code: 'interrupted', level: 'warn' } });
    expect(all[4]).toMatchObject({ summary: { status: 'interrupted' } });
    expect(second.engine.thread({ id: thread.id })).toMatchObject({
      state: 'idle',
      pendingRequestId: null,
    });
  });

  it('collects session parts from contributors and creation extras', async () => {
    const { driver, engine } = await setup();
    engine.addContributor((thread) =>
      thread.scope.kind === 'agent'
        ? {
            instructions: 'Use the memory tool.',
            toolServers: [{ name: 'memory', url: 'http://127.0.0.1:1/mcp', headers: {} }],
            env: { AGENT: '1' },
          }
        : null,
    );
    const thread = await engine.createThread({
      ...threadParams(),
      scope: { kind: 'agent', agentId: 'a1' },
      instructions: 'Be brief.',
      extras: { additionalDirectories: ['C:/shared'] },
    });
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.last.options).toMatchObject({
      instructions: 'Be brief.\n\nUse the memory tool.',
      env: { AGENT: '1' },
      additionalDirectories: ['C:/shared'],
      toolServers: [{ name: 'memory' }],
    });
  });

  it('sends a domain’s note behind a message, never behind a command, and never shows it', async () => {
    const { driver, engine } = await setup();
    const off = engine.addTurnNote((thread) =>
      thread.scope.kind === 'agent' ? '(Now: 9.)' : null,
    );
    const thread = await engine.createThread({
      ...threadParams(),
      scope: { kind: 'agent', agentId: 'a1' },
    });
    const say = async (text: string): Promise<string | undefined> => {
      await engine.send({ threadId: thread.id, text, attachments: [], whenBusy: 'auto' });
      await settle();
      const sent = driver.last.sent.at(-1)?.text;
      driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
      await settle();
      return sent;
    };
    expect(await say('hi')).toBe('hi\n\n(Now: 9.)');
    expect(await say('/compact')).toBe('/compact');
    const shown = engine.items({ threadId: thread.id, beforeSeq: null, limit: 50 }).items;
    expect(shown.flatMap((item) => (item.kind === 'user' ? [item.text] : []))).toEqual([
      'hi',
      '/compact',
    ]);
    off();
    expect(await say('again')).toBe('again');
  });

  it('falls back to a plain answer when no tool can write', async () => {
    const { engine } = await setup();
    await expect(
      engine.generate({ purpose: 'branchName', input: 'Fix the Login Page!\nmore', cwd: null }),
    ).resolves.toEqual({ title: 'fix-the-login-page', body: '', source: 'plain' });
    await expect(
      engine.generate({
        purpose: 'commitMessage',
        input: 'diff --git a/x b/x\n+1\ndiff --git a/y b/y\n',
        cwd: null,
      }),
    ).resolves.toEqual({ title: 'Update 2 files', body: '', source: 'plain' });
  });
});

describe('session engine: changes the tool makes itself', () => {
  it('stores a control the tool changed, without remembering it as a choice', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread({
      ...threadParams(),
      controls: { access: 'careful' },
    });
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'control', id: 'access', value: 'edits' });
    driver.last.emit({ type: 'control', id: 'unknown', value: 'x' });
    expect(engine.thread({ id: thread.id })?.controls).toEqual({ model: 'small', access: 'edits' });
    const next = await engine.createThread(threadParams());
    expect(next.controls.access).toBe('careful');
  });
});

describe('session engine: answers and notices from tools', () => {
  it('keeps typed answers, but nothing typed into a secret question', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const question = (id: string, secret: boolean) => ({
      id,
      prompt: id,
      options: [],
      multiple: false,
      allowText: true,
      secret,
    });
    const asked = driver.last.ask({
      type: 'question',
      choices: [],
      questions: [question('name', false), question('token', true)],
    });
    const requestId = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    engine.answer({
      threadId: thread.id,
      requestId,
      answer: {
        choiceId: null,
        text: null,
        picks: {},
        texts: { name: 'Ada', token: 's3cret-value' },
      },
    });
    await expect(asked).resolves.toMatchObject({ texts: { token: 's3cret-value' } });
    expect(items(harness, thread.id).find((i) => i.kind === 'request')).toMatchObject({
      request: { state: 'answered', answeredWith: 'Ada' },
    });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    const rows = harness.db.prepare('SELECT data FROM sessions_items').all() as { data: string }[];
    expect(rows.some((row) => row.data.includes('s3cret-value'))).toBe(false);
  });

  it('passes a reason back only with a decline, and checks typed answers', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const declined = driver.last.ask();
    let requestId = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    expect(() =>
      engine.answer({
        threadId: thread.id,
        requestId,
        answer: { choiceId: 'deny', text: null, picks: {}, texts: { q: 'x' } },
      }),
    ).toThrow(/Unknown question/);
    engine.answer({
      threadId: thread.id,
      requestId,
      answer: { choiceId: 'deny', text: null, picks: {}, note: 'Not in this folder.' },
    });
    await expect(declined).resolves.toMatchObject({ note: 'Not in this folder.' });

    // A tool whose decisions have no decline at all.
    const accepted = driver.last.ask({
      choices: [
        { id: 'accept', label: 'Accept', role: 'allow' },
        { id: 'cancel', label: 'Cancel', role: 'other', dismisses: true },
      ],
    });
    requestId = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
    engine.answer({
      threadId: thread.id,
      requestId,
      answer: { choiceId: 'cancel', text: null, picks: {}, note: 'ignored' },
    });
    await expect(accepted).resolves.toMatchObject({ choiceId: 'cancel', note: null });
  });

  it('keeps a tool notice whole, with the fix it names', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const text = `${'The sandbox needs a one-time setup. '.repeat(40)}Run the command below.`;
    driver.last.emit({
      type: 'notice',
      level: 'error',
      code: 'sandboxSetup',
      text,
      resetsAt: null,
      action: { label: 'Set up', command: 'tool sandbox setup' },
    });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    expect(items(harness, thread.id).find((i) => i.kind === 'notice')).toMatchObject({
      notice: { level: 'error', text, action: { label: 'Set up', command: 'tool sandbox setup' } },
    });
  });
});

describe('session engine: a refusal on the plan limit', () => {
  it('gives a tool with no figure its own sentence until one of its turns completes', async () => {
    const { driver, engine } = await setup();
    const of = () => engine.limits().find((entry) => entry.providerId === driver.id);
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({
      type: 'notice',
      level: 'error',
      code: 'limitReached',
      text: 'Free usage limit reached.',
      resetsAt: null,
    });
    driver.last.emit({
      type: 'turnEnded',
      status: 'failed',
      model: null,
      error: 'Free usage limit reached.',
    });
    expect(of()?.refusal?.text).toBe('Free usage limit reached.');
    await engine.send({ threadId: thread.id, text: 'again', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    expect(of()?.refusal ?? null).toBeNull();
  });
});

describe('session engine: usage of a thread in an added account', () => {
  it("goes to that account, never into the tool's own figure or refusal", async () => {
    const { driver, engine } = await setup();
    const of = () => engine.limits().find((entry) => entry.providerId === driver.id);
    const before = of();
    const seen: string[] = [];
    const added = await engine.createThread(threadParams());
    engine.addLimitsRoute((threadId) =>
      threadId === added.id
        ? {
            record: (limits) => seen.push(`record ${limits.windows[0]?.usedPercent}`),
            refused: (text) => seen.push(`refused ${text}`),
            turnCompleted: () => seen.push('completed'),
          }
        : null,
    );
    await engine.send({ threadId: added.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({
      type: 'limits',
      limits: {
        providerId: driver.id,
        account: null,
        state: 'ok',
        windows: [
          { id: 'five_hour', label: '5-hour', usedPercent: 61, resetsAt: null, durationMs: null },
        ],
        updatedAt: 1,
        unavailable: null,
      },
    });
    driver.last.emit({
      type: 'notice',
      level: 'error',
      code: 'limitReached',
      text: 'Usage limit reached.',
      resetsAt: null,
    });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    expect(seen).toEqual(['record 61', 'refused Usage limit reached.', 'completed']);
    // The tool's own account saw none of it.
    expect(of()?.windows).toEqual(before?.windows);
    expect(of()?.refusal ?? null).toBeNull();
  });
});

describe('session engine: a setup the person left for later', () => {
  it("asks the tool's live session to offer it again, and opens one when none is open", async () => {
    const { driver, engine } = await setup({ settings: { 'sessions.idleCloseMinutes': 0.002 } });
    const thread = await engine.createThread(threadParams());
    // No session is open: one opens, as for a message. A tool without a setup offers nothing.
    expect(await engine.offerSetup({ threadId: thread.id })).toBe(false);
    expect(driver.sessions).toHaveLength(1);
    // That session closes when idle, like one a message opened.
    await sleep(250);
    expect(driver.last.closed).toBe(true);

    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const live = driver.last;
    let asked = 0;
    Object.assign(live, {
      offerSetupAgain: async () => {
        asked++;
        return true;
      },
    });
    expect(await engine.offerSetup({ threadId: thread.id })).toBe(true);
    // The live session was asked; none other opened, and nothing was sent for it.
    expect(asked).toBe(1);
    expect(driver.last).toBe(live);
    expect(live.sent).toHaveLength(1);
  });
});

/** A driver whose probes can be held open, and which counts what it is asked. */
class CountingDriver extends ManualDriver {
  probes = 0;
  limitReads = 0;
  hold: Promise<void> | null = null;
  /** Sessions whose close never ends, and a dispose that never ends. */
  hang = false;

  override async probe() {
    this.probes++;
    if (this.hold !== null) await this.hold;
    return super.probe();
  }

  async limits() {
    this.limitReads++;
    return null;
  }

  override async open(options: Parameters<ManualDriver['open']>[0]) {
    const session = await super.open(options);
    if (this.hang) session.close = () => new Promise(() => undefined);
    return session;
  }

  override dispose(): Promise<void> {
    return this.hang ? new Promise(() => undefined) : super.dispose();
  }
}

const personRequest = (): PersonRequest => ({
  id: 'server-request',
  type: 'approval',
  title: 'Open the page?',
  detail: null,
  questions: [],
  choices: [
    { id: 'allow', label: 'Allow', role: 'allow' },
    { id: 'deny', label: 'Deny', role: 'deny' },
  ],
  state: 'pending',
  answeredWith: null,
});

describe('session engine: after stop', () => {
  it('a probe that ends after stop reports nothing and reads no limits', async () => {
    const driver = new CountingDriver();
    const { harness, engine } = await setup({ driver });
    let release = () => undefined as void;
    driver.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const probing = engine.refreshProviders();
    await engine.stop();
    const seen = harness.events.length;
    release();
    await probing.catch(() => undefined);
    await settle();
    expect(harness.events.slice(seen)).toEqual([]);
    expect(driver.limitReads).toBe(0);
  });

  it('starts nothing after stop: no probe, no limits read, no session, no event', async () => {
    const driver = new CountingDriver();
    const { harness, engine } = await setup({ driver });
    const thread = await engine.createThread(threadParams());
    await engine.stop();
    const seen = harness.events.length;
    const probes = driver.probes;
    await engine.refreshProviders();
    engine.windowFocused();
    await expect(
      engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' }),
    ).rejects.toThrow(sessionStrings.en.stopped);
    await expect(engine.sendAndWait({ threadId: thread.id, text: 'hi' })).rejects.toThrow(
      sessionStrings.en.stopped,
    );
    await settle();
    expect(driver.probes).toBe(probes);
    expect(driver.limitReads).toBe(0);
    expect(driver.sessions).toHaveLength(0);
    expect(harness.events.slice(seen)).toEqual([]);
  });

  it('ends within its bound even when a session and a tool never finish closing', {
    timeout: 15_000,
  }, async () => {
    const driver = new CountingDriver();
    driver.hang = true;
    const { engine } = await setup({ driver });
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const started = performance.now();
    await engine.stop();
    // A driver that never stops is the error path: it is logged and let go at its limit.
    expect(performance.now() - started).toBeLessThan(DISPOSE_LIMIT_MS + 500);
  });

  it('a pending ask rejects on thread removal, on its own signal and on stop', async () => {
    const { driver, engine } = await setup();
    const removed = await engine.createThread(threadParams());
    const kept = await engine.createThread(threadParams());
    for (const thread of [removed, kept]) {
      await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    }
    await settle();
    expect(driver.sessions).toHaveLength(2);
    const aborted = { name: 'AbortError' };

    const onRemoval = engine.ask(removed.id, personRequest(), new AbortController().signal);
    const removal = expect(onRemoval).rejects.toMatchObject(aborted);
    await engine.removeThread({ id: removed.id });
    await removal;

    const controller = new AbortController();
    const bySignal = engine.ask(kept.id, personRequest(), controller.signal);
    const withdrawn = expect(bySignal).rejects.toMatchObject(aborted);
    controller.abort();
    await withdrawn;
    expect(engine.thread({ id: kept.id })?.state).toBe('running');

    const onStop = engine.ask(kept.id, personRequest(), new AbortController().signal);
    const stopping = expect(onStop).rejects.toMatchObject(aborted);
    await engine.stop();
    await stopping;
    await expect(
      engine.ask(kept.id, personRequest(), new AbortController().signal),
    ).rejects.toMatchObject(aborted);
  });
});

describe('session engine: races and restarts', () => {
  it('starts exactly one turn when two sends race on an idle thread', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    const sent = await Promise.all(
      ['one', 'two'].map((text) =>
        engine.send({ threadId: thread.id, text, attachments: [], whenBusy: 'auto' }),
      ),
    );
    await settle();
    expect(sent.filter((result) => result.turnId !== null)).toHaveLength(1);
    expect(driver.sessions).toHaveLength(1);
    expect(driver.last.sent.map((input) => input.text)).toEqual(['one']);
    expect(engine.thread({ id: thread.id })?.queued.map((queued) => queued.text)).toEqual(['two']);
  });

  it('keeps queued messages when a crashed host left the turn running', async () => {
    const driver = new ManualDriver();
    const first = await makeHarness({ drivers: [driver] });
    const thread = await first.engine.createThread(threadParams());
    for (const text of ['hi', 'later']) {
      await first.engine.send({ threadId: thread.id, text, attachments: [], whenBusy: 'auto' });
    }
    await settle();

    const second = await makeHarness({ drivers: [new ManualDriver()], dir: first.dir });
    cleanup.push(async () => {
      first.db.close();
      await second.dispose();
    });
    expect(second.engine.thread({ id: thread.id })).toMatchObject({
      state: 'idle',
      queued: [{ text: 'later' }],
    });
    // The turn the crash cut says so, and so does the message left waiting.
    expect(items(second, thread.id).at(-3)).toMatchObject({ notice: { code: 'interrupted' } });
    expect(items(second, thread.id).at(-1)).toMatchObject({ notice: { code: 'queueHeld' } });
  });
});

describe('session engine: who refused a call', () => {
  it('marks a call whose request the person declined or dismissed as refused by the person', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    const session = driver.last;
    const answerWith = async (
      toolId: string,
      choiceId: string,
      request: Partial<DriverRequest> = {},
    ) => {
      session.emit({ type: 'tool', id: toolId, tool: tool('Run') });
      const asked = session.ask({ ...request, toolId });
      const requestId = engine.thread({ id: thread.id })?.pendingRequestId ?? '';
      engine.answer({
        threadId: thread.id,
        requestId,
        answer: { choiceId, text: null, picks: {} },
      });
      await asked;
    };
    const denied = (overrides: Partial<ToolCall> = {}) =>
      tool('Run', { status: 'denied', endedAt: 2, ...overrides });

    await answerWith('declined', 'deny');
    session.emit({ type: 'tool', id: 'declined', tool: denied() });
    await answerWith('dismissed', 'cancel', {
      choices: [
        { id: 'accept', label: 'Accept', role: 'allow' },
        { id: 'cancel', label: 'Cancel', role: 'other', dismisses: true },
      ],
    });
    session.emit({ type: 'tool', id: 'dismissed', tool: denied() });
    // Allowed by the person, then refused by the tool's own settings: the driver says so.
    await answerWith('refused', 'allow');
    session.emit({ type: 'tool', id: 'refused', tool: denied({ deniedBy: 'tool' }) });
    // Refused with nobody asked: who refused it cannot be told.
    session.emit({ type: 'tool', id: 'unknown', tool: tool('Run') });
    session.emit({ type: 'tool', id: 'unknown', tool: denied() });

    const all = items(harness, thread.id);
    const calls = all.flatMap((item) => (item.kind === 'tool' ? [item.tool] : []));
    expect(calls.map((call) => [call.status, call.deniedBy])).toEqual([
      ['denied', 'person'],
      ['denied', 'person'],
      ['denied', 'tool'],
      ['denied', undefined],
    ]);
    // The link to the call is the driver's, never stored with the request.
    for (const item of all) {
      if (item.kind === 'request') expect(item.request).not.toHaveProperty('toolId');
    }
  });
});

describe('session engine: the tools’ own commands', () => {
  it('offers what a session reported, and its tool’s last list to a thread not started', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    expect(engine.commands({ providerId: 'manual', threadId: null })).toEqual([]);
    expect(engine.commands({ providerId: 'manual', threadId: thread.id })).toEqual([]);

    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({
      type: 'commands',
      commands: [
        { name: '/review', description: '  Review the\n changes ' },
        { name: 'review', description: 'twice' },
        { name: 'two words', description: null },
        { name: 'search (MCP)', description: null },
        { name: '', description: 'blank' },
        { name: 'tidy', description: '' },
      ],
    });
    const expected = [
      { name: 'review', description: 'Review the changes' },
      { name: 'search (MCP)', description: null },
      { name: 'tidy', description: null },
    ];
    expect(engine.commands({ providerId: 'manual', threadId: thread.id })).toEqual(expected);
    const fresh = await engine.createThread(threadParams());
    expect(engine.commands({ providerId: 'manual', threadId: fresh.id })).toEqual(expected);
    expect(engine.commands({ providerId: 'manual', threadId: null })).toEqual(expected);
    const changed = () => harness.events.filter((e) => e.type === 'commandsChanged');
    expect(changed()).toEqual([
      { type: 'commandsChanged', providerId: 'manual', threadId: thread.id },
    ]);
    // The same list again changes nothing.
    driver.last.emit({ type: 'commands', commands: expected });
    expect(changed()).toHaveLength(1);
    // A later report replaces it; a tool that reports an empty list offers none.
    driver.last.emit({ type: 'commands', commands: [] });
    expect(engine.commands({ providerId: 'manual', threadId: thread.id })).toEqual([]);
    expect(changed()).toHaveLength(2);
  });

  it('keeps the tool’s last list across a restart, and forgets a removed thread’s', async () => {
    const driver = new ManualDriver();
    const first = await makeHarness({ drivers: [driver] });
    const thread = await first.engine.createThread(threadParams());
    await first.engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'commands', commands: [{ name: 'review', description: null }] });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await first.close();

    const second = await makeHarness({ drivers: [new ManualDriver()], dir: first.dir });
    cleanup.push(() => second.dispose());
    const list = [{ name: 'review', description: null }];
    expect(second.engine.commands({ providerId: 'manual', threadId: null })).toEqual(list);
    expect(second.engine.commands({ providerId: 'other', threadId: null })).toEqual([]);
    await second.engine.removeThread({ id: thread.id });
    expect(second.engine.commands({ providerId: 'manual', threadId: thread.id })).toEqual(list);
  });
});

describe('session engine: a fork of a thread in an added account', () => {
  it('is told to fork listeners before it is announced, so its session opens in the same home', async () => {
    const { harness, driver, engine } = await setup();
    // What the accounts domain does: each conversation's home, by thread.
    const homes = new Map<string, Record<string, string>>();
    engine.addContributor((thread) => {
      const env = homes.get(thread.id);
      return env === undefined ? null : { env };
    });
    const source = await engine.createThread(threadParams());
    homes.set(source.id, { TOOL_HOME: 'C:/data/accounts/demo/added' });
    await engine.send({ threadId: source.id, text: 'hi', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'textDone', id: 't', text: 'Hello' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();

    const heard: string[] = [];
    engine.addForkListener((fork, sourceId, carries) => {
      const announced = harness.events.some(
        (event) => event.type === 'threadChanged' && event.thread.id === fork.id,
      );
      heard.push(`${sourceId === source.id ? 'source' : sourceId} ${carries} ${announced}`);
      const env = homes.get(sourceId);
      if (env !== undefined) homes.set(fork.id, env);
    });
    const fork = await engine.forkThread({ id: source.id });
    expect(heard).toEqual(['source true false']);
    await engine.send({ threadId: fork.id, text: 'branch', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.last.options).toMatchObject({
      resume: 'conv-1',
      fork: true,
      env: { TOOL_HOME: 'C:/data/accounts/demo/added' },
    });
  });
});
