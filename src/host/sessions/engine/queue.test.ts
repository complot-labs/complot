import { afterEach, describe, expect, it } from 'vitest';
import type { Item, MessageOrigin, RequestAnswer, ToolCall } from '../../../shared/sessions';
import { openDatabase } from '../../kernel/database';
import { runMigrations } from '../../kernel/migrations';
import { sessionsMigrations } from '../migrations';
import { SessionStore } from './store';
import { type Harness, ManualDriver, makeHarness, silent, sleep, threadParams } from './testing';

/**
 * The queue and Send now, as the person meets them: messages typed while the
 * agent works wait in order; Send now delivers one at once, without losing
 * what the agent had done (into the running turn when the tool takes it,
 * otherwise by stopping at the next safe point and sending it first); a
 * message sent while the tool asks something answers that ask in words.
 */

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const NO_STEER = ['approvals', 'questions', 'interrupt', 'resume', 'fork'] as const;

async function setup(
  options: { steer?: boolean; endOnInterrupt?: boolean; stopTimeoutMs?: number; dir?: string } = {},
) {
  const driver = new ManualDriver();
  if (options.steer === false) driver.capabilities = [...NO_STEER];
  if (options.endOnInterrupt === false) driver.endOnInterrupt = false;
  const harness = await makeHarness({
    drivers: [driver],
    ...(options.stopTimeoutMs === undefined ? {} : { stopTimeoutMs: options.stopTimeoutMs }),
    ...(options.dir === undefined ? {} : { dir: options.dir }),
  });
  cleanup.push(() => harness.dispose());
  const engine = harness.engine;
  const thread = await engine.createThread(threadParams());
  const send = (text: string, origin: MessageOrigin | null = null) =>
    engine.send({ threadId: thread.id, text, attachments: [], whenBusy: 'queue', origin });
  const queued = () => engine.thread({ id: thread.id })?.queued ?? [];
  const texts = () => queued().map((q) => q.text);
  const idOf = (text: string) => queued().find((q) => q.text === text)?.id ?? '';
  const end = (status: 'completed' | 'failed' | 'interrupted' = 'completed', error = null) =>
    driver.last.emit({ type: 'turnEnded', status, model: null, error });
  return { harness, driver, engine, thread, send, queued, texts, idOf, end };
}

const settle = () => sleep(5);
const items = (harness: Harness, threadId: string): Item[] => [
  ...harness.engine.items({ threadId, beforeSeq: null, limit: 500 }).items,
];
const sentTexts = (driver: ManualDriver) =>
  driver.sessions.flatMap((s) => s.sent.map((i) => i.text));
const notices = (harness: Harness, threadId: string) =>
  items(harness, threadId).flatMap((i) => (i.kind === 'notice' ? [i.notice] : []));

describe('the queue: order', () => {
  it('keeps the order; edits, removes, and removes the last one', async () => {
    const { engine, thread, send, texts, idOf, end, driver } = await setup();
    await send('first');
    await settle();
    for (const text of ['a', 'b', 'c']) await send(text);
    expect(texts()).toEqual(['a', 'b', 'c']);
    engine.editQueued({ threadId: thread.id, queuedId: idOf('b'), text: 'b2' });
    engine.editQueued({ threadId: thread.id, queuedId: idOf('a'), text: null });
    expect(texts()).toEqual(['b2', 'c']);
    engine.editQueued({ threadId: thread.id, queuedId: idOf('c'), text: null });
    engine.editQueued({ threadId: thread.id, queuedId: idOf('b2'), text: null });
    expect(texts()).toEqual([]);
    end();
    await settle();
    expect(sentTexts(driver)).toEqual(['first']);
  });

  it('puts the person’s messages before a routine’s fire that was queued earlier', async () => {
    const { engine, thread, send, texts, end, driver } = await setup();
    await send('first');
    await settle();
    const fire = engine.sendAndWait({
      threadId: thread.id,
      text: 'routine fire',
      origin: { kind: 'routine', routineId: 'r1', name: 'Check' },
    });
    await send('agent reply', { kind: 'agent', agentId: 'a2', name: 'Helper' });
    await send('mine');
    expect(texts()).toEqual(['agent reply', 'mine', 'routine fire']);
    end();
    await settle();
    end();
    await settle();
    end();
    await settle();
    expect(sentTexts(driver)).toEqual(['first', 'agent reply', 'mine', 'routine fire']);
    end();
    await expect(fire).resolves.toMatchObject({ status: 'completed' });
  });
});

describe('Send now', () => {
  it('steers into the running turn when the tool takes it, the rest keep their order', async () => {
    const { engine, thread, send, texts, idOf, driver } = await setup();
    await send('first');
    await settle();
    for (const text of ['a', 'b', 'c']) await send(text);
    await engine.sendQueued({ threadId: thread.id, queuedId: idOf('b') });
    expect(driver.last.steered.map((s) => s.text)).toEqual(['b']);
    expect(texts()).toEqual(['a', 'c']);
    expect(driver.last.interrupts).toBe(0);
  });

  it('stops a tool that cannot take it mid-turn and sends that message at once', async () => {
    const { harness, engine, thread, send, texts, idOf, driver, end } = await setup({
      steer: false,
    });
    await send('first');
    await settle();
    driver.last.emit({ type: 'text', id: 't1', delta: 'Working on it' });
    for (const text of ['a', 'b', 'c']) await send(text);
    await engine.sendQueued({ threadId: thread.id, queuedId: idOf('b') });
    await settle();
    expect(driver.last.interrupts).toBe(1);
    // What the agent had written stays; the chosen message goes first, the rest wait in order.
    expect(items(harness, thread.id).some((i) => i.kind === 'text')).toBe(true);
    expect(sentTexts(driver)).toEqual(['first', 'b']);
    expect(texts()).toEqual(['a', 'c']);
    // No "messages wait" line: the person asked for this one now.
    expect(notices(harness, thread.id).filter((n) => n.code === 'queueHeld')).toEqual([]);
    end();
    await settle();
    expect(sentTexts(driver)).toEqual(['first', 'b', 'a']);
  });

  it('sends it after the stop wait when a long call does not stop', async () => {
    const { engine, thread, send, idOf, driver } = await setup({
      steer: false,
      endOnInterrupt: false,
      stopTimeoutMs: 50,
    });
    await send('first');
    await settle();
    driver.last.emit({ type: 'tool', id: 'x', tool: longCall() });
    await send('now please');
    await engine.sendQueued({ threadId: thread.id, queuedId: idOf('now please') });
    await sleep(150);
    expect(sentTexts(driver)).toEqual(['first', 'now please']);
    expect(engine.thread({ id: thread.id })?.queued).toEqual([]);
  });

  it('answers an open ask with the message, in words, and the turn goes on', async () => {
    const { harness, engine, thread, send, texts, idOf, driver } = await setup();
    await send('first');
    await settle();
    const asked = driver.last.ask({ title: 'Open shop.example?' });
    await send('Use the other shop');
    await engine.sendQueued({ threadId: thread.id, queuedId: idOf('Use the other shop') });
    const answer: RequestAnswer = await asked;
    expect(answer).toMatchObject({ choiceId: 'deny', note: 'Use the other shop' });
    expect(texts()).toEqual([]);
    expect(driver.last.interrupts).toBe(0);
    const card = items(harness, thread.id).find((i) => i.kind === 'request');
    expect(card).toMatchObject({
      request: { state: 'answered', answeredWith: 'deny', note: 'Use the other shop' },
    });
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
  });

  it('answers an open question with the message as the answer', async () => {
    const { engine, thread, send, idOf, driver } = await setup();
    await send('first');
    await settle();
    const asked = driver.last.ask({
      type: 'question',
      title: 'Which color?',
      choices: [],
      questions: [
        { id: 'q', prompt: 'Which color?', options: [], multiple: false, allowText: true },
      ],
    });
    await send('Blue');
    await engine.sendQueued({ threadId: thread.id, queuedId: idOf('Blue') });
    await expect(asked).resolves.toMatchObject({ texts: { q: 'Blue' } });
  });
});

const PICTURE = { kind: 'image', path: 'C:/pictures/shot.png', name: 'shot.png' } as const;

describe('what a queued message attaches', () => {
  it('goes with it when Send now meets an open ask: the turn stops and the message goes next', async () => {
    for (const steer of [true, false]) {
      const { engine, thread, send, texts, driver } = await setup({ steer });
      await send('first');
      await settle();
      const asked = driver.last.ask({ title: 'Which one?' }).catch(() => 'withdrawn');
      await send('waits');
      const { queuedId } = await engine.send({
        threadId: thread.id,
        text: 'This one',
        attachments: [PICTURE],
        whenBusy: 'queue',
      });
      await engine.sendQueued({ threadId: thread.id, queuedId: queuedId ?? '' });
      await settle();
      expect(await asked).toBe('withdrawn');
      expect(driver.last.steered).toEqual([]);
      expect(driver.last.sent.at(-1)).toMatchObject({ text: 'This one', attachments: [PICTURE] });
      expect(texts()).toEqual(['waits']);
    }
  });

  it('is kept by an edit of its words, and changed by an edit that says so', async () => {
    const { engine, thread, send, queued } = await setup();
    await send('first');
    await settle();
    const { queuedId } = await engine.send({
      threadId: thread.id,
      text: 'Look at it',
      attachments: [PICTURE],
      whenBusy: 'queue',
    });
    await send('second');
    const id = queuedId ?? '';
    engine.editQueued({ threadId: thread.id, queuedId: id, text: 'Look\nat both' });
    expect(queued()[0]).toMatchObject({ id, text: 'Look\nat both', attachments: [PICTURE] });
    engine.editQueued({ threadId: thread.id, queuedId: id, text: 'No picture', attachments: [] });
    expect(queued().map((q) => [q.text, q.attachments])).toEqual([
      ['No picture', []],
      ['second', []],
    ]);
  });
});

describe('a message on its way into a turn that ends first', () => {
  /** A tool that takes a message into its turn only when the test lets it. */
  async function slowSteer(status: 'completed' | 'failed' | 'interrupted', refuse = false) {
    const rig = await setup();
    await rig.send('first');
    await settle();
    const gate = Promise.withResolvers<void>();
    (rig.driver.last as { steer: unknown }).steer = () => gate.promise;
    const endFirst = async () => {
      rig.end(status);
      if (refuse) gate.reject(new Error('no turn is running'));
      else gate.resolve();
      await settle();
    };
    return { ...rig, endFirst };
  }

  it('starts the next turn instead of waiting in a queue nothing sends', async () => {
    for (const [status, refuse] of [
      ['completed', false],
      ['completed', true],
      ['failed', true],
      ['interrupted', true],
    ] as const) {
      const { engine, thread, driver, queued, endFirst } = await slowSteer(status, refuse);
      const sending = engine.send({
        threadId: thread.id,
        text: 'also this',
        attachments: [PICTURE],
        whenBusy: 'steer',
      });
      await endFirst();
      await expect(sending).resolves.toMatchObject({ queuedId: null });
      expect(queued()).toEqual([]);
      expect(driver.last.sent.at(-1)).toMatchObject({ text: 'also this', attachments: [PICTURE] });
      expect(engine.thread({ id: thread.id })?.state).toBe('running');
    }
  });

  it('Send now: goes once, whether the queue took it first or nothing did', async () => {
    // Completed: the queue goes on by itself, with this message. Stopped: it is sent here.
    for (const status of ['completed', 'interrupted'] as const) {
      const { engine, thread, send, driver, queued, idOf, endFirst } = await slowSteer(
        status,
        true,
      );
      await send('mine');
      const sending = engine.sendQueued({ threadId: thread.id, queuedId: idOf('mine') });
      await endFirst();
      await expect(sending).resolves.toMatchObject({ queuedId: null });
      expect(queued()).toEqual([]);
      expect(sentTexts(driver)).toEqual(['first', 'mine']);
    }
  });
});

describe('a message written after Stop', () => {
  it('goes when the turn has stopped; what was queued before keeps waiting its turn', async () => {
    const { engine, thread, send, texts, end, driver } = await setup({ endOnInterrupt: false });
    await send('first');
    await settle();
    await send('before');
    await engine.interrupt({ threadId: thread.id });
    await send('do this instead');
    end('interrupted');
    await settle();
    expect(sentTexts(driver)).toEqual(['first', 'do this instead']);
    expect(texts()).toEqual(['before']);
  });
});

describe('the queue when the turn does not complete', () => {
  it('waits after Stop, says so, and lets a routine’s fire go', async () => {
    const { harness, engine, thread, send, texts, end, driver } = await setup();
    await send('first');
    await settle();
    await send('a');
    await send('b');
    const fire = engine.sendAndWait({
      threadId: thread.id,
      text: 'routine fire',
      origin: { kind: 'routine', routineId: 'r1', name: 'Check' },
    });
    await engine.interrupt({ threadId: thread.id });
    await settle();
    expect(texts()).toEqual(['a', 'b']);
    await expect(fire).resolves.toMatchObject({ status: 'cancelled' });
    expect(notices(harness, thread.id).find((n) => n.code === 'queueHeld')?.text).toBe(
      '2 messages wait in the queue. Send them when you are ready.',
    );
    expect(sentTexts(driver)).toEqual(['first']);
    void end;
  });

  it('waits after a failed turn, and says so', async () => {
    const { harness, thread, send, texts, end, driver } = await setup();
    await send('first');
    await settle();
    await send('a');
    end('failed');
    await settle();
    expect(texts()).toEqual(['a']);
    expect(sentTexts(driver)).toEqual(['first']);
    expect(notices(harness, thread.id).find((n) => n.code === 'queueHeld')?.text).toBe(
      '1 message waits in the queue. Send it when you are ready.',
    );
  });

  it('waits at a plan limit: the limit line first, then what waits', async () => {
    const { harness, thread, send, texts, end, driver } = await setup();
    await send('first');
    await settle();
    await send('a');
    await send('b');
    driver.last.emit({
      type: 'notice',
      level: 'error',
      code: 'usageLimit',
      text: 'You reached your plan limit.',
      resetsAt: Date.now() + 3_600_000,
    });
    end('failed');
    await settle();
    expect(texts()).toEqual(['a', 'b']);
    expect(notices(harness, thread.id).map((n) => n.code)).toEqual(['usageLimit', 'queueHeld']);
  });
});

describe('what nobody would see wait in the queue', () => {
  const task: MessageOrigin = {
    kind: 'agent',
    agentId: 'chief',
    name: 'Lead',
    about: { kind: 'delegation', id: 'd1', direction: 'task' },
  };
  const watch: MessageOrigin = {
    kind: 'watch',
    watchId: 'w1',
    app: 'Mail',
    count: 1,
    said: 'Tell me.',
  };

  it('leaves it when the turn ahead fails, and its sender hears why', async () => {
    const { engine, thread, send, texts, driver } = await setup();
    await send('mine');
    await settle();
    const ask = (text: string, origin: MessageOrigin) =>
      engine.sendAndWait({ threadId: thread.id, text, origin });
    const fire = ask('new mail', watch);
    const work = ask('a task', task);
    await send('an answer back', {
      ...task,
      about: { ...task.about, direction: 'answer' },
    } as MessageOrigin);
    await settle();
    const resetsAt = Date.now() + 3_600_000;
    driver.last.emit({
      type: 'notice',
      level: 'error',
      code: 'limitReached',
      text: 'The usage limit was reached',
      resetsAt,
    });
    driver.last.emit({ type: 'turnEnded', status: 'failed', model: null, error: 'limit' });
    const dropped = {
      status: 'cancelled',
      turnId: null,
      dropped: 'failed',
      waitsFor: { for: 'limit', until: resetsAt },
    };
    await expect(fire).resolves.toMatchObject(dropped);
    await expect(work).resolves.toMatchObject(dropped);
    // An answer is the conversation's: it waits, as the person's messages do.
    expect(texts()).toEqual(['an answer back']);
  });

  it('a failed turn says when its tool waits for a sign-in, and nothing when it only failed', async () => {
    const { engine, thread, driver } = await setup();
    const ends = async (error: string) => {
      const turn = engine.sendAndWait({ threadId: thread.id, text: 'go' });
      await settle();
      driver.last.emit({ type: 'turnEnded', status: 'failed', model: null, error });
      return turn;
    };
    expect((await ends('Invalid API key · Please run /login')).waitsFor).toEqual({
      for: 'signIn',
      until: null,
    });
    const failed = await ends('Network down');
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed.waitsFor).toBeUndefined();
  });
});

describe('the queue across a restart', () => {
  it('keeps who each message came from, says it waits, and drops a routine’s fire', async () => {
    const first = await setup();
    await first.send('first');
    await settle();
    await first.send('agent reply', { kind: 'agent', agentId: 'a2', name: 'Helper' });
    await first.send('mine');
    void first.engine.sendAndWait({
      threadId: first.thread.id,
      text: 'routine fire',
      origin: { kind: 'routine', routineId: 'r1', name: 'Check' },
    });
    await settle();
    await first.harness.close();
    cleanup.splice(0);

    const again = await setup({ dir: first.harness.dir });
    const queued = again.engine.thread({ id: first.thread.id })?.queued ?? [];
    expect(queued.map((q) => [q.text, q.origin?.kind ?? null])).toEqual([
      ['agent reply', 'agent'],
      ['mine', null],
    ]);
    expect(notices(again.harness, first.thread.id).find((n) => n.code === 'queueHeld')?.text).toBe(
      '2 messages wait in the queue. Send them when you are ready.',
    );
  });
});

function longCall(): ToolCall {
  return {
    name: 'Bash',
    category: 'other',
    title: 'Run a long build',
    status: 'running',
    detail: null,
    startedAt: 1,
    endedAt: null,
    parentItemId: null,
  };
}

describe('the queue after a crash', () => {
  it('keeps the person’s messages, drops a routine’s fire, and says what waits', async () => {
    const first = await makeHarness({ drivers: [new ManualDriver()] });
    const thread = await first.engine.createThread(threadParams());
    for (const text of ['hi', 'later']) {
      await first.engine.send({ threadId: thread.id, text, attachments: [], whenBusy: 'auto' });
    }
    void first.engine.sendAndWait({
      threadId: thread.id,
      text: 'routine fire',
      origin: { kind: 'routine', routineId: 'r1', name: 'Check' },
    });
    await settle();
    // The host dies: nothing is closed.
    const second = await makeHarness({ drivers: [new ManualDriver()], dir: first.dir });
    cleanup.push(async () => {
      first.db.close();
      await second.dispose();
    });
    expect(second.engine.thread({ id: thread.id })?.queued.map((q) => q.text)).toEqual(['later']);
    expect(notices(second, thread.id).map((n) => n.code)).toEqual(['interrupted', 'queueHeld']);
  });
});

describe('the owner’s data from before', () => {
  it('reads a queue kept before origins were stored: each message is the person’s', () => {
    const db = openDatabase(':memory:');
    const at = sessionsMigrations.findIndex((m) => m.name === 'queue-origins');
    expect(sessionsMigrations[at - 1]?.name).toBe('provider-commands');
    runMigrations(
      db,
      [{ domain: 'sessions', migrations: sessionsMigrations.slice(0, at) }],
      silent,
    );
    db.prepare(
      `INSERT INTO sessions_threads (id, scope_kind, scope_id, title, title_source, provider_id,
         controls, cwd, state, unread, created_at, updated_at)
       VALUES ('t1', 'project', 'p', '', 'placeholder', 'demo', '{}', 'C:/x', 'idle', 0, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO sessions_queue (id, thread_id, position, text, attachments, created_at)
       VALUES ('q1', 't1', 1, 'later', '[]', 1)`,
    ).run();
    runMigrations(db, [{ domain: 'sessions', migrations: sessionsMigrations }], silent);
    expect(new SessionStore(db).listQueue('t1')).toEqual([
      { id: 'q1', text: 'later', attachments: [] },
    ]);
  });
});

describe('turns nobody watches', () => {
  it('reach the tool marked unattended: fires, greetings and other agents, never the person', async () => {
    const { engine, thread, send, end, driver } = await setup();
    const marks = () => driver.sessions.flatMap((s) => s.sent.map((i) => i.unattended === true));
    await send('mine');
    await settle();
    end();
    void engine.sendAndWait({
      threadId: thread.id,
      text: 'routine fire',
      origin: { kind: 'routine', routineId: 'r1', name: 'Check' },
    });
    await settle();
    end();
    await send('a task', { kind: 'agent', agentId: 'a2', name: 'Helper' });
    await settle();
    end();
    await send('hello', { kind: 'greeting' });
    await settle();
    end();
    await send('my answer', { kind: 'answer', questionId: 'q1' });
    await settle();
    end();
    expect(sentTexts(driver)).toEqual(['mine', 'routine fire', 'a task', 'hello', 'my answer']);
    expect(marks()).toEqual([false, true, true, true, false]);
  });
});

describe('a message the window drew as it was sent', () => {
  const drawn = () => ({ itemId: crypto.randomUUID(), turnId: crypto.randomUUID() });
  const sendDrawn = (
    engine: Harness['engine'],
    threadId: string,
    text: string,
    ids: { readonly itemId: string; readonly turnId: string },
  ) => engine.send({ threadId, text, attachments: [], whenBusy: 'queue', drawn: ids });

  it('is the same item and the same turn in the conversation', async () => {
    const { harness, engine, thread } = await setup();
    const ids = drawn();
    const sent = await sendDrawn(engine, thread.id, 'first', ids);
    expect(sent).toEqual({ turnId: ids.turnId, queuedId: null });
    const own = items(harness, thread.id).filter((item) => item.kind === 'user');
    expect(own.map((item) => [item.id, item.turnId])).toEqual([[ids.itemId, ids.turnId]]);
  });

  it('waits in the queue under an id of the queue while a turn runs', async () => {
    const { harness, engine, thread, send, queued } = await setup();
    await send('first');
    await settle();
    const ids = drawn();
    const sent = await sendDrawn(engine, thread.id, 'second', ids);
    expect(sent.turnId).toBeNull();
    expect(sent.queuedId).toBe(queued()[0]?.id);
    expect(items(harness, thread.id).some((item) => item.id === ids.itemId)).toBe(false);
  });

  it('gets ids of its own when the ones it came with are taken', async () => {
    const { harness, engine, thread, end } = await setup();
    const ids = drawn();
    await sendDrawn(engine, thread.id, 'first', ids);
    await settle();
    end();
    await settle();
    const again = await sendDrawn(engine, thread.id, 'second', ids);
    expect(again.queuedId).toBeNull();
    expect(again.turnId).not.toBe(ids.turnId);
    const own = items(harness, thread.id).filter((item) => item.kind === 'user');
    expect(own).toHaveLength(2);
    expect(new Set(own.map((item) => item.id)).size).toBe(2);
  });

  /** The person's messages in the conversation, with the turn each is in. */
  const own = (harness: Harness, threadId: string) =>
    items(harness, threadId).flatMap((item) =>
      item.kind === 'user' ? [[item.id, item.turnId]] : [],
    );

  it('leaves nothing behind when the send is refused', async () => {
    const { harness, engine, thread, driver } = await setup();
    engine.addSendGuard(() => ({ code: 'agents.paused', message: 'Paused' }));
    await expect(sendDrawn(engine, thread.id, 'first', drawn())).rejects.toThrow('Paused');
    await settle();
    expect(items(harness, thread.id)).toEqual([]);
    expect(driver.sessions).toHaveLength(0);
    expect(engine.thread({ id: thread.id })?.state).toBe('idle');
  });

  it.each([
    ['its tool cannot start', 'openFailed'],
    ['its folder is lost', 'openFailed'],
    ['the plan is at its limit', 'limitReached'],
  ])('is in the conversation once, under its ids, when its turn fails: %s', async (why, code) => {
    const { harness, engine, thread, driver, end } = await setup();
    if (why === 'its tool cannot start') driver.failOpen = new Error('not signed in');
    if (why === 'its folder is lost') {
      engine.addBeforeMessage(async () => {
        throw new Error('there is no folder');
      });
    }
    const ids = drawn();
    const sent = await sendDrawn(engine, thread.id, 'first', ids);
    expect(sent).toEqual({ turnId: ids.turnId, queuedId: null });
    await sleep(10);
    if (code === 'limitReached') {
      driver.last.emit({
        type: 'notice',
        level: 'error',
        code,
        text: 'Limit reached',
        resetsAt: null,
      });
      end('failed');
      await settle();
    }
    expect(own(harness, thread.id)).toEqual([[ids.itemId, ids.turnId]]);
    expect(notices(harness, thread.id).map((notice) => notice.code)).toContain(code);
    expect(items(harness, thread.id).at(-1)).toMatchObject({
      kind: 'turnEnd',
      turnId: ids.turnId,
    });
  });
});
