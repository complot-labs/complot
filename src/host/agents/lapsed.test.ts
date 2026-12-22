import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, Delegation } from '../../shared/agents';
import type { Item, PersonRequest } from '../../shared/sessions';
import type { BrowserService, LapsedPage } from '../browser/service';
import { FakeClock, makeCore, until } from './testing';

/*
 * What an agent's tool was asking when the app closed: the agent still waits for the person when
 * the app opens, and what waits on the agent (a task of the chief's, a routine) waits with it.
 * Real engine, demo tool, real tool hub; the app is closed and opened on the same folder.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const START = Date.parse('2026-12-14T09:00:00Z');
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
const call = (tool: string, args: unknown) => `call complot-agents.${tool} ${JSON.stringify(args)}`;
const requests = (items: readonly Item[]): PersonRequest[] =>
  items.flatMap((item) => (item.kind === 'request' ? [item.request] : []));
const users = (items: readonly Item[]) => items.flatMap((i) => (i.kind === 'user' ? [i] : []));
const tasks = (items: readonly Item[]) =>
  users(items).filter(
    (user) => user.origin?.kind === 'agent' && user.origin.about?.kind === 'delegation',
  );

type Core = Awaited<ReturnType<typeof makeCore>>;

async function reopen(first: Core, options: Parameters<typeof makeCore>[0] = {}): Promise<Core> {
  await first.close();
  const second = await makeCore({ ...options, dir: first.harness.dir });
  cleanup.push(second.dispose);
  return second;
}

/** An agent asks something of the demo tool's own, and the app closes on it. */
async function asking(message: string, clock = new FakeClock(START)) {
  const first = await makeCore({ clock });
  const agent = await first.core.create(draft('Scout'));
  void first.say(agent.id, message).catch(() => undefined);
  await until(() => first.core.status.get(agent.id)?.state === 'waiting');
  const thread = first.core.require(agent.id).mainThreadId as string;
  return { first, id: agent.id, thread, clock };
}

const settle = (test: Core, threadId: string, act: 'askAgain' | 'dismiss') =>
  test.sessions.settleLapsed?.({
    threadId,
    requestId: test.sessions.thread({ id: threadId })?.lapsed?.requestId ?? '',
    act,
    answer: null,
  });

describe('an agent that was asking when the app closed', () => {
  it('still waits for the person, and is counted as waiting', async () => {
    for (const [message, waitingFor, title] of [
      ['question', 'answer', 'Which color should the button be?'],
      ['approve', 'review', 'Run git status?'],
      ['propose', 'review', 'Cache the product pictures'],
    ] as const) {
      const { first, id, thread } = await asking(message);
      const second = await reopen(first);
      expect(second.core.status.get(id)).toMatchObject({
        state: 'waiting',
        waitingFor,
        lapsed: true,
        threadId: thread,
        questionId: null,
        running: 0,
      });
      expect(second.core.attentionItems()).toMatchObject([
        { kind: 'approval', agentId: id, threadId: thread, text: title },
      ]);
      expect(second.sessions.thread({ id: thread })?.state).toBe('idle');
    }
  }, 45_000);

  it('asked again, the tool asks anew and only that request is allowed', async () => {
    const { first, id, thread } = await asking('approve');
    const second = await reopen(first);
    await settle(second, thread, 'askAgain');
    await until(() => second.core.status.get(id)?.state === 'waiting');
    expect(second.core.status.get(id)?.lapsed).toBeUndefined();
    const [old, live] = requests(second.items(thread));
    expect([old?.state, live?.state]).toEqual(['cancelled', 'pending']);
    const ended = second.nextTurn(thread);
    second.sessions.answer({
      threadId: thread,
      requestId: live?.id ?? '',
      answer: { choiceId: 'allow', text: null, picks: {} },
    });
    expect((await ended).text).toBe('The command ran.');
  }, 45_000);

  it('holds the chief’s task: no turn of its own at launch, and his press carries it on', async () => {
    const clock = new FakeClock(START);
    const setup = async () => {
      const first = await makeCore({ clock });
      const writer = await first.core.create(draft('Writer'));
      const chief = await first.core.createPrimary({
        providerId: 'demo',
        controls: {},
        name: 'Lead',
      });
      await first.say(chief.id, call('assign', { agent: 'Writer', task: 'approve' }));
      await until(() => first.core.status.get(writer.id)?.state === 'waiting');
      const task = first.core.delegations.list(writer.id)[0] as Delegation;
      const second = await reopen(first, { clock });
      const thread = task.toThreadId as string;
      return { second, task, thread, writer };
    };
    const { second, task, thread } = await setup();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(second.core.delegations.get(task.id)?.state).toBe('working');
    expect(tasks(second.items(thread))).toHaveLength(1);
    await settle(second, thread, 'askAgain');
    await until(() => requests(second.items(thread)).at(-1)?.state === 'pending');
    second.sessions.answer({
      threadId: thread,
      requestId: requests(second.items(thread)).at(-1)?.id ?? '',
      answer: { choiceId: 'allow', text: null, picks: {} },
    });
    await until(() => second.core.delegations.get(task.id)?.state !== 'working');
    expect(second.core.delegations.get(task.id)).toMatchObject({ reply: 'The command ran.' });

    // Let go, the task ends as stopped, never as answered.
    const other = await setup();
    await settle(other.second, other.thread, 'dismiss');
    expect(other.second.core.delegations.get(other.task.id)).toMatchObject({
      state: 'failed',
      reason: 'stopped',
    });
  }, 60_000);

  it('a routine does not fire over it, and pausing the agent lets it go', async () => {
    const clock = new FakeClock(START);
    const first = await makeCore({ clock });
    const agent = await first.core.create(draft('Scout'));
    const routine = first.core.createRoutine({
      agentId: agent.id,
      name: 'Every hour',
      instruction: 'approve',
      schedule: { kind: 'interval', every: 1, unit: 'hours', from: null, to: null, days: null },
      timeZone: 'UTC',
      target: 'main',
    });
    await clock.advance(60 * 60_000);
    await until(() => first.core.status.get(agent.id)?.state === 'waiting');
    const thread = first.core.require(agent.id).mainThreadId as string;
    const second = await reopen(first, { clock });
    await clock.advance(60 * 60_000);
    await until(() => second.core.routines.runs(routine.id, 5).length === 2);
    expect(second.core.routines.runs(routine.id, 5)[0]).toMatchObject({
      outcome: 'skipped',
      heldBy: { reason: 'waiting' },
    });
    expect(users(second.items(thread))).toHaveLength(1);
    await second.core.pause(agent.id);
    await until(() => second.sessions.thread({ id: thread })?.lapsed == null);
    expect(second.core.attentionItems()).toEqual([]);
  }, 45_000);

  it('hears a page handed back as its next message, and nothing when it is let go', async () => {
    const listeners = new Set<(page: LapsedPage) => void>();
    const passed: string[] = [];
    const browser = {
      available: true,
      tabs: () => [],
      subscribe: () => () => undefined,
      close: async () => undefined,
      closeProfile: async () => undefined,
      tab: () => null,
      handBack: () => undefined,
      clearSite: async () => undefined,
      setSignedIn: () => () => undefined,
      onLapsedPage: (listener: (page: LapsedPage) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      lapsedPageOf: () => null,
      passLapsedPages: (threadId: string) => passed.push(threadId),
    } as unknown as BrowserService;
    const test = await makeCore({ clock: new FakeClock(START), browser });
    cleanup.push(test.dispose);
    const agent = await test.core.create(draft('Scout'));
    await test.say(agent.id, 'hello');
    const threadId = test.core.require(agent.id).mainThreadId as string;
    const page: LapsedPage = {
      tabId: 'p1',
      profile: `agent:${agent.id}`,
      threadId,
      reason: 'Sign in for me',
      outcome: 'dismissed',
      note: null,
    };
    const before = users(test.items(threadId)).length;
    for (const listener of listeners) listener(page);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(users(test.items(threadId))).toHaveLength(before);
    const ended = test.nextTurn(threadId);
    for (const listener of listeners) listener({ ...page, outcome: 'handedBack' });
    await ended;
    const told = users(test.items(threadId)).at(-1);
    expect(told?.text).toContain('«Sign in for me»');
    expect(told?.text).toContain('Read the page again before you act');
    expect(told?.origin).toMatchObject({ kind: 'answer', said: 'Page handed back', again: true });
    expect(passed).toContain(threadId);
  }, 45_000);
});

describe('an agent whose turn had failed when the app closed', () => {
  it('is still failed, says why, and is counted among what waits', async () => {
    const first = await makeCore({ clock: new FakeClock(START) });
    const agent = await first.core.create(draft('Scout'));
    await first.say(agent.id, 'fail on purpose');
    await until(() => first.core.status.get(agent.id)?.state === 'failed');
    const why = first.core.status.get(agent.id)?.error;
    expect(why).toBeTruthy();
    const said = first.core.attention().items;
    expect(said).toMatchObject([{ kind: 'failed', agentId: agent.id }]);

    const second = await reopen(first);
    expect(second.core.status.get(agent.id)).toMatchObject({ state: 'failed', error: why });
    // The same thing, in the same place: what the person saw before the app closed.
    expect(second.core.attention().items).toEqual(said);
    // A turn that goes well ends it.
    await second.say(agent.id, 'hello');
    await until(() => second.core.status.get(agent.id)?.state !== 'failed');
    expect(second.core.attention().items).toEqual([]);
  }, 45_000);
});
