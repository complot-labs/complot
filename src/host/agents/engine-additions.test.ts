import { afterEach, describe, expect, it } from 'vitest';
import type { Item } from '../../shared/sessions';
import { ManualDriver, makeHarness, sleep, threadParams } from '../sessions/engine/testing';

/**
 * The two additions this lane made to the session engine: a message's origin
 * (another agent, a routine, a delivered answer) and notices written by other
 * domains.
 */

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function setup() {
  const driver = new ManualDriver();
  const harness = await makeHarness({ drivers: [driver] });
  cleanup.push(() => harness.dispose());
  return { harness, driver, engine: harness.engine };
}

function itemsOf(engine: Awaited<ReturnType<typeof setup>>['engine'], threadId: string): Item[] {
  return [...engine.items({ threadId, beforeSeq: null, limit: 500 }).items];
}

const planner = { kind: 'agent', agentId: 'a1', name: 'Planner' } as const;

describe('session engine additions', () => {
  it('keeps the origin of a message on its user item, also through the queue', async () => {
    const { driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    await engine.send({
      threadId: thread.id,
      text: 'first',
      attachments: [],
      whenBusy: 'queue',
      origin: planner,
    });
    await sleep(5);
    const queued = await engine.send({
      threadId: thread.id,
      text: 'second',
      attachments: [],
      whenBusy: 'queue',
      origin: { kind: 'routine', routineId: 'r1', name: 'Daily' },
    });
    expect(queued.queuedId).not.toBeNull();
    expect(engine.thread({ id: thread.id })?.queued[0]?.origin).toEqual({
      kind: 'routine',
      routineId: 'r1',
      name: 'Daily',
    });
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(5);
    const users = itemsOf(engine, thread.id).filter((item) => item.kind === 'user');
    expect(users.map((item) => (item.kind === 'user' ? item.origin : null))).toEqual([
      planner,
      { kind: 'routine', routineId: 'r1', name: 'Daily' },
    ]);
    // A plain message carries no origin at all.
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(5);
    await engine.send({ threadId: thread.id, text: 'mine', attachments: [], whenBusy: 'queue' });
    await sleep(5);
    const last = itemsOf(engine, thread.id)
      .filter((item) => item.kind === 'user')
      .at(-1);
    expect(last !== undefined && 'origin' in last).toBe(false);
  });

  it('adds a notice to an idle thread and to a running turn, and rewrites it', async () => {
    const { harness, driver, engine } = await setup();
    const thread = await engine.createThread(threadParams());
    const notice = {
      level: 'info',
      code: 'remembered',
      text: 'Remembered: kiwi',
      resetsAt: null,
      subject: { kind: 'memory', id: 'm1' },
    } as const;
    const idleId = engine.note(thread.id, notice);
    expect(itemsOf(engine, thread.id).at(-1)).toMatchObject({
      id: idleId,
      kind: 'notice',
      turnId: null,
      notice,
    });

    const { turnId } = await engine.send({
      threadId: thread.id,
      text: 'go',
      attachments: [],
      whenBusy: 'queue',
    });
    await sleep(5);
    const inTurn = engine.note(thread.id, { ...notice, subject: { kind: 'memory', id: 'm2' } });
    expect(itemsOf(engine, thread.id).find((item) => item.id === inTurn)?.turnId).toBe(turnId);

    engine.note(thread.id, { ...notice, text: 'Removed from memory: kiwi' }, idleId);
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(5);
    const rewritten = itemsOf(engine, thread.id).find((item) => item.id === idleId);
    expect(rewritten).toMatchObject({ notice: { text: 'Removed from memory: kiwi' } });
    const published = harness.events.some(
      (event) =>
        event.type === 'itemsChanged' &&
        event.ops.some((op) => op.op === 'replace' && op.item.id === idleId),
    );
    expect(published).toBe(true);
  });
});
