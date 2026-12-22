import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import { makeCore, until } from './testing';

/**
 * A plan's task is a delegation like any other, except that its end is the plan's: the chief is
 * not written to, its conversation has no event for it, and it can be taken back.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const draft = (name: string): AgentDraft => ({
  name,
  role: '',
  color: null,
  faceSeed: null,
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
});

async function team() {
  const test = await makeCore();
  cleanup.push(() => test.dispose());
  const scout = await test.core.create(draft('Scout'));
  const chief = await test.core.createPrimary({ providerId: 'demo', controls: {}, name: 'Vera' });
  await test.say(chief.id, 'Hello');
  const main = test.core.require(chief.id).mainThreadId as string;
  const port = test.core.teamPort();
  const handOut = (text: string, follows: string | null = null) =>
    port.handOut({
      chiefId: chief.id,
      fromThreadId: main,
      agentId: scout.id,
      said: 'Find the sources',
      text,
      level: 'guided',
      follows,
    });
  return { ...test, chief, handOut, main, port, scout };
}

const about = (items: readonly Item[]) =>
  items.filter(
    (item) =>
      (item.kind === 'user' && item.origin?.kind === 'agent') ||
      (item.kind === 'notice' && item.notice.subject?.kind === 'delegation'),
  );

describe('a task of a plan', () => {
  it('is worked on in the agent’s own conversation and never wakes the chief', async () => {
    const t = await team();
    const before = t.items(t.main).length;
    const task = await t.handOut('Find the sources (framed)');
    await until(() => t.port.delegation(task.id)?.state === 'replied');
    expect(t.port.delegation(task.id)).toMatchObject({ plan: true, task: 'Find the sources' });
    // The agent's side has the task; the chief's conversation has nothing of it.
    expect(about(t.items(task.toThreadId as string))).toHaveLength(2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(t.items(t.main)).toHaveLength(before);
    expect(t.core.toolHost().delegationLines(t.chief.id)).toBe('You have not assigned any tasks.');
  });

  it('goes on in the same conversation', async () => {
    const t = await team();
    const first = await t.handOut('One');
    await until(() => t.port.delegation(first.id)?.state === 'replied');
    await t.core.newConversation(t.scout.id, null, true);
    const second = await t.handOut('Two', first.id);
    expect(second).toMatchObject({ parentId: first.id, toThreadId: first.toThreadId });
  });

  it('leaves the queue when it is taken back, and its turn stops when it runs', async () => {
    const t = await team();
    const running = await t.handOut('slow');
    await until(() => t.port.delegation(running.id)?.state === 'working');
    const waiting = await t.handOut('Another');
    await t.port.takeBack(waiting.id);
    await until(() => t.port.delegation(waiting.id)?.state === 'failed');
    expect(t.port.delegation(waiting.id)?.reason).toBe('cancelled');
    expect(t.port.delegation(running.id)?.state).toBe('working');
    await t.port.takeBack(running.id);
    await until(() => t.port.delegation(running.id)?.state === 'failed');
    expect(t.port.delegation(running.id)?.reason).toBe('stopped');
  });

  it('is refused by an agent that is paused, in words', async () => {
    const t = await team();
    await t.core.pause(t.scout.id);
    await expect(t.handOut('x')).rejects.toThrow('Scout is paused');
  });

  it('counts for a plan, not for what the chief hands out by itself in an hour', async () => {
    const t = await team();
    const task = await t.handOut('x');
    await until(() => t.port.delegation(task.id)?.state === 'replied');
    expect(t.core.delegations.sentInHour(t.chief.id, Date.now())).toBe(0);
  });
});

describe('what a session is given besides', () => {
  it('has the toolsets other domains name for it', async () => {
    const t = await team();
    const off = t.hub.register({
      id: 'plan',
      parseOptions: () => ({}),
      tools: [
        {
          name: 'plan',
          description: 'x',
          inputSchema: { type: 'object', properties: {} },
          run: async () => 'planned',
        },
      ],
    });
    cleanup.push(async () => off());
    t.core.addTools((agent): Record<string, unknown> => (agent.primary ? { plan: {} } : {}));
    t.core.toolsChanged(t.chief.id);
    await t.say(t.chief.id, 'call complot-plan.plan {}');
    expect(
      t.items(t.main).some((item) => item.kind === 'tool' && item.tool.status === 'done'),
    ).toBe(true);
  });

  it('reads as read after a turn that only checked results, whatever it wrote', async () => {
    const t = await team();
    const read = t.sessions.sendAndWait({
      threadId: t.main,
      text: 'say All good so far',
      origin: { kind: 'goal', goalId: 'g', step: 'check' },
    });
    await read;
    await until(() => t.sessions.thread({ id: t.main })?.unread === false);
    await t.sessions.sendAndWait({
      threadId: t.main,
      text: 'say It is ready',
      origin: { kind: 'goal', goalId: 'g', step: 'end' },
    });
    expect(t.sessions.thread({ id: t.main })?.unread).toBe(true);
  });
});
