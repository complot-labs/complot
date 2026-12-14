import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderProbe } from '../driver';
import { ManualDriver, makeHarness, sleep, threadParams } from './testing';

/** A tool whose version the test changes, and that counts what it was asked to let go of. */
class UpdatingDriver extends ManualDriver {
  version = '1.0.0';
  released = 0;
  probes = 0;
  override async probe(): Promise<ProviderProbe> {
    this.probes++;
    return { ...(await super.probe()), version: this.version };
  }
  async release(): Promise<void> {
    this.released++;
  }
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function setup() {
  const tool = new UpdatingDriver('tool', 'Tool');
  const other = new UpdatingDriver('other', 'Other');
  const harness = await makeHarness({ drivers: [tool, other] });
  cleanup.push(() => harness.dispose());
  return { harness, tool, other, engine: harness.engine };
}

const settle = () => sleep(5);

describe('session engine: a tool kept quiet while it updates', () => {
  it('closes the tool’s idle sessions and what its driver keeps open, and only the tool’s', async () => {
    const { engine, tool, other } = await setup();
    const mine = await engine.createThread(threadParams('tool'));
    const theirs = await engine.createThread(threadParams('other'));
    for (const [thread, driver] of [
      [mine, tool],
      [theirs, other],
    ] as const) {
      await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'queue' });
      await settle();
      driver.last.emit({ type: 'turnEnded', status: 'completed', model: null, error: null });
      await settle();
    }
    const wake = await engine.quiet('tool');
    expect(tool.last.closed).toBe(true);
    expect(tool.released).toBe(1);
    expect(other.last.closed).toBe(false);
    expect(other.released).toBe(0);
    await wake();
  });

  it('holds a new session of the tool until it is woken, then opens it on the new version', async () => {
    const { engine, tool, harness } = await setup();
    const thread = await engine.createThread(threadParams('tool'));
    const wake = await engine.quiet('tool');
    const probes = tool.probes;
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'queue' });
    await sleep(30);
    // The turn waits (it says it runs) but nothing of the tool started.
    expect(engine.thread({ id: thread.id })?.state).toBe('running');
    expect(tool.sessions).toHaveLength(0);
    // Not probed while quiet: a probe would start the tool mid-update.
    await engine.refreshProviders();
    expect(tool.probes).toBe(probes);
    tool.version = '1.1.0';
    await wake();
    await settle();
    // Asked again before anything waited went on.
    expect(harness.providers.status('tool')?.version).toBe('1.1.0');
    expect(tool.sessions).toHaveLength(1);
    expect(tool.last.sent.map((input) => input.text)).toEqual(['hi']);
  });

  it('leaves its controls, plan usage and one-shot writing alone until woken', async () => {
    const { engine, tool, harness } = await setup();
    tool.generated = 'A title';
    harness.settings['sessions.writerProvider'] = 'tool';
    const wake = await engine.quiet('tool');
    // One-shot writing goes to the plain answer instead of starting the tool.
    await expect(
      engine.generate({ purpose: 'branchName', input: 'Fix it', cwd: null }),
    ).resolves.toMatchObject({ source: 'plain' });
    expect(tool.generatedFrom).toEqual([]);
    let controls = false;
    const asking = engine.controls({ providerId: 'tool', values: {} }).then(() => {
      controls = true;
    });
    await sleep(20);
    expect(controls).toBe(false);
    await wake();
    await asking;
    expect(controls).toBe(true);
  });

  it('a second quiet of the same tool holds it until both are woken', async () => {
    const { engine, tool } = await setup();
    const thread = await engine.createThread(threadParams('tool'));
    const first = await engine.quiet('tool');
    const second = await engine.quiet('tool');
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'queue' });
    await first();
    await sleep(20);
    expect(tool.sessions).toHaveLength(0);
    await second();
    await settle();
    expect(tool.sessions).toHaveLength(1);
  });

  it('lets what waits go on when the engine stops', async () => {
    const { engine, tool } = await setup();
    const thread = await engine.createThread(threadParams('tool'));
    await engine.quiet('tool');
    await engine.send({ threadId: thread.id, text: 'hi', attachments: [], whenBusy: 'queue' });
    // Stopping does not wait on a tool that is never woken, and opens nothing of it.
    await engine.stop();
    await settle();
    expect(tool.sessions).toHaveLength(0);
  });
});
