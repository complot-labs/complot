import { afterEach, describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import type { DriverSession, SessionOptions } from '../driver';
import { sessionStrings } from '../strings';
import { saysSessionLost } from './lost';
import { type Harness, ManualDriver, makeHarness, sleep, threadParams } from './testing';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const settle = () => sleep(5);

function items(harness: Harness, threadId: string): Item[] {
  return [...harness.engine.items({ threadId, beforeSeq: null, limit: 500 }).items];
}

describe('a tool saying the conversation to resume is gone', () => {
  const id = 'ses_d85c58600ffelwNyKuRNoIbdXx';

  it("recognizes each tool's own words", () => {
    // OpenCode 2.5.1, recorded in a scratch home (2026-12-15), as the driver reports it.
    expect(
      saysSessionLost(`OpenCode could not start: Invalid params: session not found: ${id}`, id),
    ).toBe(true);
    // OpenCode 1.19.6 (its program text).
    expect(saysSessionLost(`Session not found: ${id}`, id)).toBe(true);
    // Claude Code (its program text).
    expect(
      saysSessionLost(
        `Claude Code process exited with code 1 No conversation found with session ID: ${id}`,
        id,
      ),
    ).toBe(true);
    // Codex (its program text).
    expect(saysSessionLost(`Codex could not start: no rollout found for thread id ${id}`, id)).toBe(
      true,
    );
    expect(saysSessionLost(`thread not found: ${id}`, id)).toBe(true);
    // Grok 1.0.112 (its program text).
    expect(saysSessionLost(`Grok could not start: unknown session id: ${id}`, id)).toBe(true);
    // Antigravity (its program text).
    expect(saysSessionLost(`conversation "${id}" not found`, id)).toBe(true);
    expect(saysSessionLost(`trajectory not found: ${id}`, id)).toBe(true);
    // Any other tool that names the id as missing (Cursor names no such error).
    expect(saysSessionLost(`Cursor could not start: chat ${id} does not exist`, id)).toBe(true);
  });

  it('leaves every other failure alone', () => {
    expect(saysSessionLost('Method not found: session/resume', id)).toBe(false);
    expect(saysSessionLost('Invalid params: model not found: opencode/big-pickle', id)).toBe(false);
    expect(saysSessionLost(`session ${id} does not belong to cwd: C:/work`, id)).toBe(false);
    expect(saysSessionLost('Authentication required', id)).toBe(false);
    expect(saysSessionLost(`The tool stopped: exit code 3 (${id})`, id)).toBe(false);
    expect(saysSessionLost('', id)).toBe(false);
  });
});

/** A driver whose tool has lost some conversations: resuming one fails with the tool's words. */
class LosingDriver extends ManualDriver {
  readonly lost = new Set<string>();
  readonly opened: SessionOptions[] = [];
  words = (id: string) => `OpenCode could not start: Invalid params: session not found: ${id}`;

  override async open(options: SessionOptions): Promise<DriverSession> {
    this.opened.push(options);
    if (options.resume !== null && this.lost.has(options.resume)) {
      throw new Error(this.words(options.resume));
    }
    return super.open(options);
  }
}

async function setup() {
  const driver = new LosingDriver();
  const harness = await makeHarness({ drivers: [driver] });
  cleanup.push(() => harness.dispose());
  return { harness, driver, engine: harness.engine };
}

/** One finished turn on conv-1, its process then closed, so the next message resumes it. */
async function earlierTurn(setupResult: Awaited<ReturnType<typeof setup>>) {
  const { driver, engine } = setupResult;
  const thread = await engine.createThread(threadParams());
  await engine.send({
    threadId: thread.id,
    text: 'Plan the week',
    attachments: [],
    whenBusy: 'auto',
  });
  await settle();
  driver.last.emit({ type: 'text', id: 't1', delta: 'Monday: reviews.' });
  driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
  driver.last.emit({ type: 'closed', error: null });
  await settle();
  return thread;
}

describe('session engine: a lost session never ends the conversation', () => {
  it('passes on the whole conversation in order, not only its first and last words', async () => {
    const context = await setup();
    const { driver, engine } = context;
    const thread = await earlierTurn(context);
    await engine.send({
      threadId: thread.id,
      text: 'And Tuesday?',
      attachments: [],
      whenBusy: 'auto',
    });
    await settle();
    driver.last.emit({ type: 'text', id: 't2', delta: 'Tuesday: demos.' });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    driver.last.emit({ type: 'closed', error: null });
    await settle();
    driver.lost.add('conv-1');

    await engine.send({ threadId: thread.id, text: 'hola', attachments: [], whenBusy: 'auto' });
    await settle();
    const sent = driver.last.sent[0]?.text ?? '';
    const order = ['Plan the week', 'Monday: reviews.', 'And Tuesday?', 'Tuesday: demos.', 'hola'];
    const at = order.map((part) => sent.indexOf(part));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('starts one new session with the brief and sends the message when opening fails', async () => {
    const context = await setup();
    const { harness, driver, engine } = context;
    const thread = await earlierTurn(context);
    driver.lost.add('conv-1');

    await engine.send({ threadId: thread.id, text: 'hola', attachments: [], whenBusy: 'auto' });
    await settle();

    expect(driver.opened.map((options) => options.resume)).toEqual([null, 'conv-1', null]);
    expect(driver.sessions).toHaveLength(2);
    const sent = driver.last.sent[0]?.text ?? '';
    expect(sent.startsWith(sessionStrings.en.renewedIntro('Manual'))).toBe(true);
    expect(sent).toContain('Plan the week');
    expect(sent).toContain('Monday: reviews.');
    expect(sent.endsWith(`## ${sessionStrings.en.renewedMessage}\n\nhola`)).toBe(true);
    // The message being sent is not also told as an earlier one.
    expect(sent.split('hola')).toHaveLength(2);

    const notices = items(harness, thread.id).filter((item) => item.kind === 'notice');
    expect(notices).toEqual([
      expect.objectContaining({
        notice: expect.objectContaining({
          level: 'info',
          code: 'sessionRenewed',
          text: sessionStrings.en.sessionRenewed,
        }),
      }),
    ]);
    // The new conversation is the one the next message resumes.
    expect(harness.store.getThread(thread.id)?.providerSessionId).toBe('conv-2');
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await settle();
    expect(engine.thread({ id: thread.id })?.state).not.toBe('failed');
    // The person's own message stays as they wrote it.
    const users = items(harness, thread.id).filter((item) => item.kind === 'user');
    expect(users.at(-1)).toMatchObject({ text: 'hola' });
  });

  it('starts over when the tool says so as the message goes, once per turn', async () => {
    const context = await setup();
    const { harness, driver, engine } = context;
    const thread = await earlierTurn(context);

    await engine.send({ threadId: thread.id, text: 'hola', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.last.options.resume).toBe('conv-1');
    // Claude Code's way: the process ends at the first message with its own words.
    driver.last.emit({
      type: 'closed',
      error: 'Claude Code process exited with code 1 No conversation found with session ID: conv-1',
    });
    await settle();
    expect(driver.sessions).toHaveLength(3);
    expect(driver.last.options.resume).toBeNull();
    expect(driver.last.sent[0]?.text).toContain('Plan the week');

    // The new session failing the same way ends the turn as before: never a loop.
    driver.last.emit({
      type: 'closed',
      error: 'Claude Code process exited with code 1 No conversation found with session ID: conv-1',
    });
    await settle();
    expect(driver.sessions).toHaveLength(3);
    expect(engine.thread({ id: thread.id })?.state).toBe('failed');
    const codes = items(harness, thread.id).flatMap((item) =>
      item.kind === 'notice' ? [item.notice.code] : [],
    );
    expect(codes).toEqual(['sessionRenewed', 'processExited']);
  });

  it('closes the old session when the failure comes as the turn ends', async () => {
    const context = await setup();
    const { driver, engine } = context;
    const thread = await earlierTurn(context);

    await engine.send({ threadId: thread.id, text: 'hola', attachments: [], whenBusy: 'auto' });
    await settle();
    const old = driver.last;
    old.emit({
      type: 'turnEnded',
      status: 'failed',
      model: null,
      error: 'conversation "conv-1" not found',
    });
    await settle();
    expect(old.closed).toBe(true);
    expect(driver.sessions).toHaveLength(3);
    expect(driver.last.options.resume).toBeNull();
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
  });

  it('ends the turn as before on any other failure to resume', async () => {
    const context = await setup();
    const { harness, driver, engine } = context;
    const thread = await earlierTurn(context);
    driver.lost.add('conv-1');
    driver.words = () => 'OpenCode could not start: Invalid params: model not found: big-pickle';

    await engine.send({ threadId: thread.id, text: 'hola', attachments: [], whenBusy: 'auto' });
    await settle();
    expect(driver.opened.map((options) => options.resume)).toEqual([null, 'conv-1']);
    expect(engine.thread({ id: thread.id })?.state).toBe('failed');
    expect(harness.store.getThread(thread.id)?.providerSessionId).toBe('conv-1');
  });

  it('does not start over once the tool has answered in the turn', async () => {
    const context = await setup();
    const { driver, engine } = context;
    const thread = await earlierTurn(context);

    await engine.send({ threadId: thread.id, text: 'hola', attachments: [], whenBusy: 'auto' });
    await settle();
    driver.last.emit({ type: 'text', id: 't2', delta: 'Working on it' });
    driver.last.emit({ type: 'closed', error: 'session not found: conv-1' });
    await settle();
    expect(driver.sessions).toHaveLength(2);
    expect(engine.thread({ id: thread.id })?.state).toBe('failed');
  });
});
