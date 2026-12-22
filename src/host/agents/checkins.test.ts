import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, AgentStatus, AttentionItem, AttentionList } from '../../shared/agents';
import type { NotifyRequest, NotifyTarget } from '../../shared/notify';
import type { Item } from '../../shared/sessions';
import { attentionCauses, statusCause } from './checkins';
import { FakeClock, makeCore, until } from './testing';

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

const notices = (items: readonly Item[]) =>
  items.flatMap((i) => (i.kind === 'notice' ? [{ id: i.id, ...i.notice }] : []));
const ask = (question: string) => `call complot-person.ask ${JSON.stringify({ question })}`;
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A notify service that records what it was asked, with the person looking at `looking`. */
function notifier(looking: (target: NotifyTarget) => boolean = () => false) {
  const sent: NotifyRequest[] = [];
  return {
    sent,
    service: {
      notify: async (request: NotifyRequest) => {
        sent.push(request);
        return true;
      },
      onScreen: looking,
    },
  };
}

async function team(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await makeCore({ waitMs: 50, ...options });
  cleanup.push(test.dispose);
  const writer = await test.core.create(draft('Writer'));
  const scout = await test.core.create(draft('Scout'));
  const chief = await test.core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
  const main = (agentId: string) => test.core.require(agentId).mainThreadId as string;
  return { ...test, writer, scout, chief, main };
}

describe('attention', () => {
  it('lists what waits for the person and says when it changes, never on a timer', async () => {
    const clock = new FakeClock(Date.now());
    const { core, say, events, writer, main } = await team({ clock });
    expect(core.attention()).toEqual({
      items: [],
      counts: {
        question: 0,
        approval: 0,
        takeOver: 0,
        proposal: 0,
        routinePaused: 0,
        signedOut: 0,
        failed: 0,
        decide: 0,
        ready: 0,
      },
    });
    expect(clock.armed()).toBeNull();

    await say(writer.id, ask('Which tone?'));
    await until(() => core.questions.list(writer.id)[0]?.state === 'open');
    const question = core.questions.list(writer.id)[0];
    await until(() => core.attention().items.length === 1);
    const list = core.attention();
    expect(list.counts.question).toBe(1);
    expect(list.items[0]).toMatchObject({
      key: `question:${question?.id}`,
      kind: 'question',
      agentId: writer.id,
      threadId: main(writer.id),
      subjectId: question?.id,
      text: 'Which tone?',
    });
    expect(list.items[0]?.itemId).not.toBeNull();
    const changes = () =>
      events
        .filter((e) => e.event === 'attentionChanged')
        .map((e) => (e.payload as AttentionList).items.length);
    await until(() => changes().at(-1) === 1);

    core.questions.answer(question?.id as string, 'Warm');
    await until(() => changes().at(-1) === 0);
    expect(core.attention().items).toEqual([]);
    // Nothing waits and nothing is due: no timer runs.
    await until(() => clock.armed() === null);
  });

  it('lists a request waiting in a conversation as an approval', async () => {
    const { core, say, writer, main, sessions } = await team();
    void say(writer.id, 'approve');
    await until(() => core.attention().items.some((i) => i.kind === 'approval'));
    const [item] = core.attention().items as AttentionItem[];
    const thread = sessions.thread({ id: main(writer.id) });
    expect(item).toMatchObject({
      kind: 'approval',
      agentId: writer.id,
      threadId: main(writer.id),
      subjectId: thread?.pendingRequestId,
    });
    expect(item?.itemId).not.toBeNull();
  });
});

describe('check-ins', () => {
  it('checks in once when something waited past the setting, and never at rest', async () => {
    const clock = new FakeClock(Date.now());
    const notify = notifier();
    const { core, say, items, writer, chief, main } = await team({
      clock,
      notify: notify.service,
    });
    await say(writer.id, ask('Which tone?'));
    await until(() => core.attention().items.length === 1);
    const question = core.questions.list(writer.id)[0];

    await clock.advance(19 * 60_000);
    expect(core.listCheckIns(null)).toEqual([]);
    await clock.advance(2 * 60_000);
    await until(() => core.listCheckIns(null).length === 1);
    const [checkIn] = core.listCheckIns(null);
    expect(checkIn).toMatchObject({
      agentId: chief.id,
      threadId: main(chief.id),
      facts: [
        {
          cause: 'waiting',
          agentId: writer.id,
          threadId: main(writer.id),
          itemId: core.attention().items[0]?.itemId,
          subjectId: question?.id,
        },
      ],
    });
    const notice = notices(items(main(chief.id))).find((n) => n.code === 'checkIn');
    expect(notice).toMatchObject({
      id: checkIn?.itemId,
      subject: { kind: 'checkIn', id: checkIn?.id },
    });
    expect(notice?.text).toMatch(/^Writer has waited 2\d min for you: Which tone\?$/);
    // The question itself was announced once when it was asked; the check-in is its own line.
    const checkIns = () => notify.sent.filter((n) => 'kind' in n);
    expect(notify.sent.filter((n) => !('kind' in n))).toHaveLength(1);
    expect(checkIns()).toEqual([
      expect.objectContaining({
        kind: 'needsYou',
        target: { kind: 'agent', agentId: chief.id, threadId: main(chief.id) },
      }),
    ]);

    // One per cause: more time changes nothing.
    await clock.advance(60 * 60_000);
    expect(core.listCheckIns(null)).toHaveLength(1);
    expect(checkIns()).toHaveLength(1);
    core.questions.answer(question?.id as string, 'Warm');
    await until(() => clock.armed() === null);
  }, 30_000);

  // Several turns run here: seconds on a loaded machine, hence the timeouts below.
  it('checks in when a specialist fails, unless its delegation reports it or the person is there', async () => {
    const notify = notifier((target) => target.kind === 'agent' && target.agentId === 'looked-at');
    const { core, say, items, writer, scout, chief, main, settings } = await team({
      notify: notify.service,
    });
    const outcome = await say(writer.id, 'fail');
    await until(() => core.listCheckIns(null).length === 1);
    expect(core.listCheckIns(null)[0]?.facts).toEqual([
      expect.objectContaining({
        cause: 'failed',
        agentId: writer.id,
        threadId: main(writer.id),
        subjectId: outcome.turnId,
      }),
    ]);
    const notice = notices(items(main(chief.id))).find((n) => n.code === 'checkIn');
    expect(notice?.text).toBe('Writer failed: The demo tool failed on purpose');
    expect(notify.sent.at(-1)?.kind).toBe('info');

    // A failed task the chief assigned comes back as the delegation's answer instead.
    await say(chief.id, 'call complot-agents.assign {"agent":"Scout","task":"fail on purpose"}');
    await until(() => core.delegations.list(scout.id)[0]?.state === 'failed');
    await settle();
    expect(core.listCheckIns(null)).toHaveLength(1);

    // The setting turns check-ins off.
    settings.checkIns = false;
    await say(scout.id, 'fail');
    await settle();
    expect(core.listCheckIns(null)).toHaveLength(1);
  }, 30_000);

  it('stays quiet about a conversation the person is looking at', async () => {
    let looked = '';
    const notify = notifier((target) => target.kind === 'agent' && target.agentId === looked);
    const { core, say, writer } = await team({ notify: notify.service });
    looked = writer.id;
    await say(writer.id, 'fail');
    await settle();
    await settle();
    expect(core.listCheckIns(null)).toEqual([]);
  });

  it('checks in when a routine is skipped because its previous run still ran', async () => {
    const clock = new FakeClock(Date.now());
    const { core, writer, chief } = await team({ clock });
    const routine = core.createRoutine({
      agentId: writer.id,
      name: 'Digest',
      instruction: 'slow digest',
      schedule: { kind: 'interval', every: 5, unit: 'minutes', from: null, to: null, days: null },
      timeZone: 'UTC',
      target: 'main',
    });
    await clock.advance(5 * 60_000);
    await clock.advance(5 * 60_000);
    await until(() => core.routines.runs(routine.id, 5).some((r) => r.outcome === 'skipped'));
    await until(() => core.listCheckIns(null).length === 1);
    expect(core.listCheckIns(null)[0]).toMatchObject({
      agentId: chief.id,
      facts: [expect.objectContaining({ cause: 'skipped', agentId: writer.id })],
    });
  }, 30_000);

  it('finds causes from the attention list and an agent status', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const item = (kind: AttentionItem['kind'], minutes: number): AttentionItem => ({
      key: `${kind}:x`,
      kind,
      agentId: 'a1',
      threadId: 't1',
      itemId: 'i1',
      subjectId: 'x',
      since: now - minutes * 60_000,
      text: 'Which tone?',
    });
    const seen = new Set<string>();
    const causes = attentionCauses(
      [item('question', 25), item('approval', 5), item('proposal', 90), item('signedOut', 0)],
      now,
      20 * 60_000,
      (key) => seen.has(key),
    );
    expect(causes.map((c) => [c.key, c.fact.cause])).toEqual([
      ['waiting:question:x', 'waiting'],
      [`signedOut:x:${now}`, 'signedOut'],
    ]);
    const limited = { agentId: 'a1', state: 'limited', resetsAt: now + 3_600_000 } as AgentStatus;
    expect(statusCause(limited)?.key).toBe(`limited:a1:${now + 3_600_000}`);
    expect(statusCause({ ...limited, state: 'idle' })).toBeNull();
  });
});
