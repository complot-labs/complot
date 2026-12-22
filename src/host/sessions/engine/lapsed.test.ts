import { afterEach, describe, expect, it } from 'vitest';
import {
  type Item,
  type MessageOrigin,
  type PersonRequest,
  waitsForPerson,
} from '../../../shared/sessions';
import {
  type Harness,
  ManualDriver,
  makeHarness,
  recordingLog,
  sleep,
  threadParams,
} from './testing';

/*
 * What a tool was asking when the app closed (`lapsed.ts`): it waits for the person when the app
 * opens again, nothing runs until they press, and an old card never allows anything.
 */

const open: Harness[] = [];
afterEach(async () => {
  for (const harness of open.splice(0).reverse()) await harness.dispose();
});

const COLOR = {
  type: 'question' as const,
  title: 'Color',
  choices: [],
  questions: [
    {
      id: 'color',
      prompt: 'Which color?',
      options: [
        { id: 'blue', label: 'Blue', hint: null },
        { id: 'gray', label: 'Gray', hint: null },
      ],
      multiple: false,
      allowText: true,
    },
  ],
};

const agentOrigin: MessageOrigin = { kind: 'agent', agentId: 'a1', name: 'Scout' };

async function start(requests: readonly Partial<PersonRequest>[]) {
  const driver = new ManualDriver();
  const first = await makeHarness({ drivers: [driver] });
  const thread = await first.engine.createThread(threadParams());
  await first.engine.send({
    threadId: thread.id,
    text: 'Work on it',
    attachments: [],
    whenBusy: 'queue',
  });
  await sleep(10);
  const answers = requests.map((request) =>
    driver.last.ask(request).then(
      (answer) => answer,
      () => 'gone',
    ),
  );
  await sleep(10);
  return { first, driver, id: thread.id, answers };
}

/** The app is closed and opened again: the tool is another process, and nothing was opened yet. */
async function reopen(first: Harness, options: { log?: ReturnType<typeof recordingLog> } = {}) {
  await first.close();
  const driver = new ManualDriver();
  const harness = await makeHarness({ drivers: [driver], dir: first.dir, ...options });
  open.push(harness);
  return { harness, engine: harness.engine, driver };
}

const requestsOf = (harness: Harness, threadId: string): PersonRequest[] =>
  harness.engine
    .items({ threadId, beforeSeq: null, limit: 200 })
    .items.flatMap((item: Item) => (item.kind === 'request' ? [item.request] : []));

const usersOf = (harness: Harness, threadId: string) =>
  harness.engine
    .items({ threadId, beforeSeq: null, limit: 200 })
    .items.flatMap((item) => (item.kind === 'user' ? [item] : []));

const end = async (driver: ManualDriver): Promise<void> => {
  driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
  await sleep(10);
};

describe('what a tool was asking when the app closed', () => {
  it('still waits for the person, and nothing runs by itself', async () => {
    const { first, id, answers } = await start([{ title: 'Run git status?' }]);
    const { harness, engine, driver } = await reopen(first);
    await sleep(20);
    expect(await answers[0]).toBe('gone');
    const thread = engine.thread({ id });
    if (thread === null) throw new Error('no thread');
    expect(waitsForPerson(thread)).toBe(true);
    expect(thread).toMatchObject({
      state: 'idle',
      pendingRequestId: null,
      unread: false,
      preview: 'Run git status?',
      lapsed: { type: 'approval', title: 'Run git status?' },
    });
    expect(requestsOf(harness, id).map((request) => request.state)).toEqual(['lapsed']);
    // Its card says what happened: no notice, and no tool was started.
    const items = engine.items({ threadId: id, beforeSeq: null, limit: 50 }).items;
    expect(items.some((item) => item.kind === 'notice')).toBe(false);
    expect(driver.sessions).toHaveLength(0);
  });

  it('comes back the same after a crash, with the turn closed as interrupted', async () => {
    const { first, id } = await start([{ title: 'Run it?' }]);
    await first.close();
    // As a host that was killed leaves its rows: the turn runs, the request is open.
    const raw = await makeHarness({ drivers: [new ManualDriver()], dir: first.dir });
    raw.db.exec(`UPDATE sessions_threads SET state = 'waiting', lapsed = NULL;
      UPDATE sessions_turns SET status = 'running', ended_at = NULL;
      UPDATE sessions_items SET data = replace(data, '"lapsed"', '"pending"');
      DELETE FROM sessions_items WHERE kind = 'turnEnd';`);
    const { harness, engine } = await reopen(raw);
    expect(engine.thread({ id })).toMatchObject({
      state: 'idle',
      lapsed: { title: 'Run it?' },
    });
    expect(requestsOf(harness, id)[0]?.state).toBe('lapsed');
    const items = engine.items({ threadId: id, beforeSeq: null, limit: 50 }).items;
    expect(items.some((item) => item.kind === 'notice')).toBe(false);
    expect(items.find((item) => item.kind === 'turnEnd')).toMatchObject({
      summary: { status: 'interrupted' },
    });
  });

  it('the step it asked about reads as one that did not run, after a quit and after a crash', async () => {
    for (const crash of [false, true]) {
      const { first, driver, id } = await start([]);
      driver.last.emit({
        type: 'tool',
        id: 'call-1',
        tool: {
          name: 'Bash',
          category: 'command',
          title: 'git push',
          status: 'running',
          detail: null,
          startedAt: 1,
          endedAt: null,
          parentItemId: null,
        },
      });
      void driver.last.ask({ title: 'Run git push?', toolId: 'call-1' }).catch(() => undefined);
      await sleep(10);
      let from = first;
      if (crash) {
        await first.close();
        from = await makeHarness({ drivers: [new ManualDriver()], dir: first.dir });
        from.db.exec(`UPDATE sessions_threads SET state = 'waiting', lapsed = NULL;
          UPDATE sessions_turns SET status = 'running', ended_at = NULL;
          UPDATE sessions_items SET data = replace(data, '"lapsed"', '"pending"');
          UPDATE sessions_items SET data = replace(data, '"denied"', '"running"') WHERE kind = 'tool';
          DELETE FROM sessions_items WHERE kind = 'turnEnd';`);
      }
      const { harness, engine } = await reopen(from);
      const items = engine.items({ threadId: id, beforeSeq: null, limit: 50 }).items;
      const call = items.find((item) => item.kind === 'tool');
      expect(call).toMatchObject({ tool: { status: 'denied' } });
      expect(call?.kind === 'tool' ? call.tool.deniedBy : 'none').toBeUndefined();
      expect(requestsOf(harness, id)[0]).toMatchObject({ state: 'lapsed', callItemId: call?.id });
    }
  }, 30_000);

  it('an old approval allows nothing, in any way it can be pressed', async () => {
    const { first, id } = await start([{ title: 'Delete it?' }]);
    const { harness, engine, driver } = await reopen(first);
    const [old] = requestsOf(harness, id);
    const requestId = old?.id ?? '';
    const allow = { choiceId: 'allow', text: null, picks: {} };
    // The live request's own way: there is nobody to give the answer to.
    expect(() => engine.answer({ threadId: id, requestId, answer: allow })).toThrow();
    // The lapsed request's way takes no choice, and no words for an approval.
    for (const answer of [allow, { choiceId: null, text: 'yes', picks: {} }]) {
      await expect(
        engine.settleLapsed({ threadId: id, requestId, act: 'answer', answer }),
      ).rejects.toThrow();
    }
    await sleep(10);
    expect(driver.sessions).toHaveLength(0);
    expect(requestsOf(harness, id)[0]).toMatchObject({ state: 'lapsed', answeredWith: null });
  });

  it('asked again, the tool goes on and asks anew: only the new request can be allowed', async () => {
    const { first, id } = await start([
      {
        title: 'Run command',
        detail: {
          type: 'command',
          command: 'git push',
          cwd: null,
          output: '',
          truncated: false,
          exitCode: null,
        },
      },
    ]);
    const { harness, engine, driver } = await reopen(first);
    const oldId = requestsOf(harness, id)[0]?.id ?? '';
    await engine.settleLapsed({ threadId: id, requestId: oldId, act: 'askAgain', answer: null });
    await sleep(10);
    // The conversation is resumed, and what the tool hears is no permission.
    expect(driver.last.options.resume).toBe('conv-1');
    const heard = driver.last.sent[0]?.text ?? '';
    expect(heard).toContain('«Run command» (git push)');
    expect(heard).toContain('it was not allowed and it was not done');
    expect(heard).toContain('not a permission');
    expect(heard.endsWith('\n\nAsk again')).toBe(true);
    // The person reads their own words alone.
    expect(usersOf(harness, id).at(-1)).toMatchObject({
      text: 'Ask again',
      origin: { kind: 'answer', questionId: oldId, again: true },
    });
    expect(engine.thread({ id })?.lapsed).toBeUndefined();
    expect(requestsOf(harness, id)[0]).toMatchObject({ state: 'cancelled', leftBy: 'app' });

    const asked = driver.last.ask({ title: 'Run command' });
    await sleep(10);
    const live = requestsOf(harness, id)[1];
    expect(live?.state).toBe('pending');
    const answer = { choiceId: 'allow', text: null, picks: {} };
    expect(() => engine.answer({ threadId: id, requestId: oldId, answer })).toThrow();
    await expect(
      engine.settleLapsed({ threadId: id, requestId: oldId, act: 'askAgain', answer: null }),
    ).rejects.toThrow();
    engine.answer({ threadId: id, requestId: live?.id ?? '', answer });
    expect((await asked).choiceId).toBe('allow');
  });

  it('a question is answered with the next message, which says what it answers', async () => {
    const { first, id } = await start([COLOR]);
    const log = recordingLog();
    const { harness, engine, driver } = await reopen(first, { log });
    const requestId = requestsOf(harness, id)[0]?.id ?? '';
    expect(engine.thread({ id })?.lapsed).toMatchObject({
      type: 'question',
      title: 'Which color?',
    });
    // An answer says something, and only what was offered.
    for (const picks of [{}, { color: ['red'] }] as Record<string, string[]>[]) {
      await expect(
        engine.settleLapsed({
          threadId: id,
          requestId,
          act: 'answer',
          answer: { choiceId: null, text: null, picks },
        }),
      ).rejects.toThrow();
    }
    await engine.settleLapsed({
      threadId: id,
      requestId,
      act: 'answer',
      answer: { choiceId: null, text: null, picks: { color: ['blue'] } },
      via: 'press',
    });
    await sleep(10);
    const heard = driver.last.sent[0]?.text ?? '';
    expect(heard).toContain('«Which color?»');
    expect(heard).toContain('the message below is their answer');
    expect(heard.endsWith('\n\nBlue')).toBe(true);
    expect(requestsOf(harness, id)[0]).toMatchObject({ state: 'answered', answeredWith: 'Blue' });
    expect(usersOf(harness, id).at(-1)).toMatchObject({
      text: 'Blue',
      origin: { kind: 'answer', questionId: requestId, said: 'Blue' },
    });
    expect(log.lines.find((line) => line.message === 'request answered')?.fields).toMatchObject({
      request: requestId,
      kind: 'question',
      choice: 'color:blue',
      via: 'press',
      by: 'person',
    });
  });

  it('never takes a late answer to a secret, or to a question that permits something', async () => {
    const secret = {
      ...COLOR,
      questions: [{ ...COLOR.questions[0], id: 'token', options: [], secret: true }],
    } as Partial<PersonRequest>;
    const setup = {
      type: 'question' as const,
      title: 'Set it up?',
      choices: [{ id: 'yes', label: 'Set up', role: 'allow' as const }],
    };
    for (const [request, answer] of [
      [secret, { choiceId: null, text: null, picks: {}, texts: { token: 'hunter2' } }],
      [setup, { choiceId: 'yes', text: null, picks: {} }],
      [setup, { choiceId: null, text: 'yes', picks: {} }],
    ] as const) {
      const { first, id } = await start([request]);
      const { harness, engine, driver } = await reopen(first);
      const requestId = requestsOf(harness, id)[0]?.id ?? '';
      await expect(
        engine.settleLapsed({ threadId: id, requestId, act: 'answer', answer }),
      ).rejects.toThrow();
      await sleep(5);
      expect(driver.sessions).toHaveLength(0);
      expect(engine.thread({ id })?.lapsed).not.toBeUndefined();
    }
  });

  it('let go one by one, nothing runs and the thread waits no more', async () => {
    const { first, id } = await start([{ title: 'One?' }, { title: 'Two?' }]);
    const { harness, engine, driver } = await reopen(first);
    const [one, two] = requestsOf(harness, id);
    const dismiss = (requestId = '') =>
      engine.settleLapsed({ threadId: id, requestId, act: 'dismiss', answer: null });
    await dismiss(one?.id);
    expect(engine.thread({ id })?.lapsed).toMatchObject({ title: 'Two?' });
    await dismiss(two?.id);
    const thread = engine.thread({ id });
    expect(thread?.lapsed).toBeUndefined();
    expect(thread?.preview).toBe('Stopped');
    expect(requestsOf(harness, id).map((request) => request.state)).toEqual([
      'cancelled',
      'cancelled',
    ]);
    await sleep(10);
    expect(driver.sessions).toHaveLength(0);
  });

  it('answered or asked again, the ones that waited with it are said to have no answer', async () => {
    const { first, id } = await start([COLOR, { title: 'Delete it?' }]);
    const { harness, engine, driver } = await reopen(first);
    await engine.settleLapsed({
      threadId: id,
      requestId: requestsOf(harness, id)[0]?.id ?? '',
      act: 'answer',
      answer: { choiceId: null, text: null, picks: {}, texts: { color: 'Green' } },
    });
    await sleep(10);
    const heard = driver.last.sent[0]?.text ?? '';
    expect(heard).toContain('You had also asked «Delete it?»: that got no answer');
    expect(requestsOf(harness, id).map((request) => request.state)).toEqual([
      'answered',
      'cancelled',
    ]);
  });

  it('a message of the person goes on without it, and the tool hears that it got no answer', async () => {
    const { first, id } = await start([{ title: 'Delete it?' }]);
    const { harness, engine, driver } = await reopen(first);
    await engine.send({ threadId: id, text: 'Leave it', attachments: [], whenBusy: 'auto' });
    await sleep(10);
    const heard = driver.last.sent[0]?.text ?? '';
    expect(heard).toContain('«Delete it?»: it got no answer, it was not allowed');
    expect(heard.endsWith('\n\nLeave it')).toBe(true);
    expect(engine.thread({ id })?.lapsed).toBeUndefined();
    await end(driver);
    // Said once.
    await engine.send({ threadId: id, text: 'Go on', attachments: [], whenBusy: 'auto' });
    await sleep(10);
    expect(driver.last.sent.at(-1)?.text).toBe('Go on');
    expect(requestsOf(harness, id)[0]).toMatchObject({ state: 'cancelled', leftBy: 'app' });
  });

  it('what nobody watches waits behind it and starts no turn', async () => {
    const { first, id } = await start([{ title: 'Delete it?' }]);
    const { harness, engine, driver } = await reopen(first);
    const sent = await engine.send({
      threadId: id,
      text: 'News from another agent',
      attachments: [],
      whenBusy: 'auto',
      origin: agentOrigin,
    });
    await sleep(10);
    expect(sent.turnId).toBeNull();
    expect(driver.sessions).toHaveLength(0);
    expect(engine.thread({ id })?.lapsed).toMatchObject({ title: 'Delete it?' });
    await engine.settleLapsed({
      threadId: id,
      requestId: requestsOf(harness, id)[0]?.id ?? '',
      act: 'askAgain',
      answer: null,
    });
    await sleep(10);
    await end(driver);
    expect(driver.last.sent.map((input) => input.text.split('\n').at(-1))).toEqual([
      'Ask again',
      'News from another agent',
    ]);
  });

  it('waits through another restart, and a fork of the thread does not', async () => {
    const { first, id } = await start([{ title: 'Delete it?' }]);
    const second = await reopen(first);
    open.pop();
    const { harness, engine } = await reopen(second.harness);
    expect(engine.thread({ id })?.lapsed).toMatchObject({ title: 'Delete it?' });
    const fork = await engine.forkThread({ id });
    expect(fork.lapsed).toBeUndefined();
    expect(requestsOf(harness, fork.id)[0]).toMatchObject({ state: 'cancelled', leftBy: 'app' });
    expect(requestsOf(harness, id)[0]?.state).toBe('lapsed');
  });

  it('refused by a guard, it stands as it was', async () => {
    const { first, id } = await start([{ title: 'Delete it?' }]);
    const { harness, engine } = await reopen(first);
    const off = engine.addSendGuard(() => ({ code: 'agents.paused', message: 'Paused' }));
    const again = () =>
      engine.settleLapsed({
        threadId: id,
        requestId: requestsOf(harness, id)[0]?.id ?? '',
        act: 'askAgain',
        answer: null,
      });
    await expect(again()).rejects.toThrow('Paused');
    expect(engine.thread({ id })?.lapsed).toMatchObject({ title: 'Delete it?' });
    off();
    await again();
    expect(engine.thread({ id })?.state).toBe('running');
  });

  it('a tool that did not open hears it with the next try', async () => {
    const { first, id } = await start([COLOR]);
    const { harness, engine, driver } = await reopen(first);
    driver.failOpen = new Error('signed out');
    await engine.settleLapsed({
      threadId: id,
      requestId: requestsOf(harness, id)[0]?.id ?? '',
      act: 'answer',
      answer: { choiceId: null, text: null, picks: { color: ['gray'] } },
    });
    await sleep(10);
    expect(engine.thread({ id })?.state).toBe('failed');
    driver.failOpen = null;
    await engine.send({ threadId: id, text: 'Gray', attachments: [], whenBusy: 'auto' });
    await sleep(10);
    expect(driver.last.sent[0]?.text).toContain('«Which color?»');
  });

  it('an ask its own domain keeps does not lapse, nor does a turn that asked nothing', async () => {
    const kept = await start([{ title: 'Keep it?', kept: true }]);
    const one = await reopen(kept.first);
    expect(one.engine.thread({ id: kept.id })?.lapsed).toBeUndefined();
    expect(requestsOf(one.harness, kept.id)[0]?.state).toBe('cancelled');

    const working = await start([]);
    const two = await reopen(working.first);
    expect(two.engine.thread({ id: working.id })).toMatchObject({
      state: 'idle',
      unread: true,
      preview: 'Stopped',
    });
    expect(two.engine.thread({ id: working.id })?.lapsed).toBeUndefined();
  });

  it('a request the person had stopped does not come back', async () => {
    const { first, driver, id } = await start([{ title: 'Delete it?' }]);
    driver.endOnInterrupt = false;
    await first.engine.interrupt({ threadId: id });
    const { harness, engine } = await reopen(first);
    expect(engine.thread({ id })?.lapsed).toBeUndefined();
    expect(requestsOf(harness, id)[0]?.state).toBe('cancelled');
  });

  it('a domain that speaks for the thread takes the message itself', async () => {
    const { first, id } = await start([{ title: 'Delete it?' }]);
    const { harness, engine, driver } = await reopen(first);
    const taken: string[] = [];
    engine.addLapsedCarrier((threadId, message) => {
      taken.push(`${threadId === id} ${message.origin.kind} ${message.text}`);
      return true;
    });
    await engine.settleLapsed({
      threadId: id,
      requestId: requestsOf(harness, id)[0]?.id ?? '',
      act: 'askAgain',
      answer: null,
    });
    await sleep(10);
    expect(driver.sessions).toHaveLength(0);
    expect(taken).toHaveLength(1);
    expect(taken[0]).toMatch(/^true answer \(From the app: .*Ask again$/s);
  });
});
