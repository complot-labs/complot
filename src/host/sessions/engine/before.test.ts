import { afterEach, describe, expect, it } from 'vitest';
import type { MessageBefore } from './service';
import { ManualDriver, makeHarness, sleep, threadParams } from './testing';

/* What a domain does and says before a message reaches the tool (`addBeforeMessage`). */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function setup() {
  const driver = new ManualDriver('manual', 'Manual');
  const harness = await makeHarness({ drivers: [driver] });
  cleanup.push(() => harness.dispose());
  const { engine } = harness;
  const thread = await engine.createThread(threadParams());
  const send = (text: string) =>
    engine.send({ threadId: thread.id, text, attachments: [], whenBusy: 'queue' });
  const end = async (): Promise<void> => {
    driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
    await sleep(5);
  };
  return { driver, engine, thread, send, end };
}

describe('session engine: before a message reaches the tool', () => {
  it('waits for the domain, puts its note in front of the message, and says it once taken', async () => {
    const { driver, engine, thread, send, end } = await setup();
    const ready = Promise.withResolvers<void>();
    let notes: MessageBefore | null = null;
    let taken = 0;
    engine.addBeforeMessage(async (asked) => {
      expect(asked.id).toBe(thread.id);
      await ready.promise;
      return notes;
    });
    notes = { note: 'Two files went back.', folderMade: false, taken: () => taken++ };
    await send('Go on');
    await sleep(20);
    // On screen as a turn that runs; the tool is not started before the folder is ready.
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
    expect(driver.sessions).toHaveLength(0);
    ready.resolve();
    await sleep(20);
    expect(driver.last.sent.map((input) => input.text)).toEqual(['Two files went back.\n\nGo on']);
    expect(taken).toBe(1);
    // The person's message stays theirs.
    const said = engine.items({ threadId: thread.id, beforeSeq: null, limit: 10 }).items[0];
    expect(said?.kind === 'user' ? said.text : null).toBe('Go on');
    await end();
  });

  it('closes a tool that is open in the folder before the one made again', async () => {
    const { driver, engine, send, end } = await setup();
    let made = false;
    engine.addBeforeMessage(async () => ({ note: null, folderMade: made }));
    await send('One');
    await sleep(10);
    await end();
    made = true;
    await send('Two');
    await sleep(10);
    expect(driver.sessions).toHaveLength(2);
    expect(driver.sessions[0]?.closed).toBe(true);
    expect(driver.last.sent.map((input) => input.text)).toEqual(['Two']);
    await end();
  });

  it('ends the turn, and starts nothing, when the domain cannot make the folder', async () => {
    const { driver, engine, thread, send } = await setup();
    engine.addBeforeMessage(async () => {
      throw new Error('there is no folder');
    });
    await send('Go on');
    await sleep(10);
    expect(driver.sessions).toHaveLength(0);
    const notice = engine
      .items({ threadId: thread.id, beforeSeq: null, limit: 10 })
      .items.find((item) => item.kind === 'notice');
    expect(notice?.kind === 'notice' ? notice.notice : null).toMatchObject({ code: 'openFailed' });
    expect(engine.thread({ id: thread.id })?.state).not.toBe('running');
  });
});
