import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import type { Goal } from '../../shared/goals';
import { RpcClient } from '../../shared/rpc/client';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { type Sandbox, sandbox, silent } from '../git/testing/sandbox';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';

/**
 * A goal from the first word to what it leaves, in a real host over RPC with the scripted tool
 * and a throwaway repository: the domains wired as they are in the app.
 */

let box: Sandbox;
const saved = {
  GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
  COMPLOT_TEST_DEMO_CALLS: process.env.COMPLOT_TEST_DEMO_CALLS,
};
const stops: (() => Promise<void>)[] = [];

beforeAll(() => {
  box = sandbox();
  process.env.GIT_CONFIG_GLOBAL = box.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  setDriverLoadersForTests(null);
});
afterAll(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  // A git that was reading when its host stopped leaves the folder a moment later.
  for (let tries = 0; ; tries++) {
    try {
      box.cleanup();
      return;
    } catch (error) {
      if (tries === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}, 60_000);

const PLAN = {
  goal: 'Spring sale',
  tasks: [
    { title: 'Prices', task: 'Compare the prices', done: 'All compared', who: 'Scout' },
    { title: 'Banner', task: 'Build the banner', done: 'It shows', who: 'Code', project: 'shop' },
  ],
};

async function host(dataDir: string) {
  setDriverLoadersForTests({
    demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
  });
  const kernel = await startKernel({ dataDir, log: silent });
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await kernel.stop();
  };
  stops.push(stop);
  const client = new RpcClient<Contract>({ timeoutMs: 200_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  await client.call('sessions.providers');
  const until = async (check: () => Promise<boolean>, what: string): Promise<void> => {
    const deadline = Date.now() + 90_000;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  };
  const waits = async (): Promise<string[]> =>
    (await client.call('agents.attention')).items.map((item) => `${item.kind}: ${item.text}`);
  return { client, stop, until, waits };
}

describe('a goal handed to the chief', { timeout: 240_000 }, () => {
  it('ends with one word, and what it leaves is the person’s in both lists until it is done', async () => {
    process.env.COMPLOT_TEST_DEMO_CALLS = JSON.stringify({
      'If you changed the plan': 'say The sale is ready.\\n\\n→ Which price is right for the lamp?',
      'Get the sale ready': `call complot-plan.plan ${JSON.stringify(PLAN)}\nsay On it.`,
      'Compare the prices': 'say One does not match.',
      'Build the banner': 'write src/banner.ts 12 lines\nsay The banner is there.',
      'The first one': 'say Noted.',
    });
    const dataDir = join(box.dir, 'data');
    mkdirSync(dataDir, { recursive: true });
    const { client, stop, until, waits } = await host(dataDir);
    const project = await client.call('projects.add', { path: box.repo('shop'), name: null });
    const chief = await client.call('agents.createPrimary', {
      providerId: 'demo',
      controls: {},
      name: 'Vera',
      briefing: null,
    });
    await client.call('agents.create', {
      name: 'Scout',
      role: 'finds sources',
      color: null,
      faceSeed: null,
      instructions: '',
      providerId: 'demo',
      controls: {},
      browserMode: null,
      tools: null,
      folders: [],
    });
    const say = (text: string) =>
      client.call('agents.send', { agentId: chief.id, threadId: null, text, whenBusy: 'queue' });
    const goal = async (): Promise<Goal | undefined> => (await client.call('goals.list'))[0];

    await say('Get the sale ready');
    // The first thread of Code in a project asks, once, as soon as the plan is made.
    await until(async () => (await waits()).length > 0, 'the question for the project');
    expect(await waits()).toEqual(['approval: Vera asks to start threads in shop']);
    await client.call('goals.allow', {
      goalId: (await goal())?.id as string,
      projectId: project.id,
      yes: true,
    });

    await until(async () => (await goal())?.state === 'done', 'the plan to end');
    await until(async () => (await waits()).length === 2, 'what it leaves');
    expect((await waits()).sort()).toEqual([
      'decide: Which price is right for the lamp?',
      'ready: “Banner” is ready to merge in shop',
    ]);
    const thread = (await goal())?.tasks[1]?.threadId as string;
    const handed = async (): Promise<boolean | undefined> =>
      (await client.call('work.overview')).find((work) => work.threadId === thread)?.handed;
    expect(await handed()).toBe(true);

    // Both stand after the app was closed: nobody answered them.
    await stop();
    const again = await host(dataDir);
    await again.until(async () => (await again.waits()).length === 2, 'both after a restart');

    // Writing to the chief answers its question; taking the work home leaves nothing.
    await again.client.call('agents.send', {
      agentId: chief.id,
      threadId: null,
      text: 'The first one',
      whenBusy: 'queue',
    });
    await again.until(async () => (await again.waits()).length === 1, 'the answer to count');
    expect(await again.waits()).toEqual(['ready: “Banner” is ready to merge in shop']);
    await again.client.call('work.merge', { threadId: thread });
    await again.until(async () => (await again.waits()).length === 0, 'the work to be home');
  });
});
