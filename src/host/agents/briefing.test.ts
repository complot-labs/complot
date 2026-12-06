import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, Briefing } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import { makeCore, until } from './testing';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const draft = (name: string, extra: Partial<AgentDraft> = {}): AgentDraft => ({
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
  ...extra,
});

const notices = (items: readonly Item[]) =>
  items.flatMap((i) => (i.kind === 'notice' ? [{ id: i.id, ...i.notice }] : []));
const users = (items: readonly Item[]) => items.flatMap((i) => (i.kind === 'user' ? [i] : []));

async function team(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await makeCore(options);
  cleanup.push(test.dispose);
  const writer = await test.core.create(draft('Writer', { role: 'drafts posts' }));
  const chief = await test.core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
  const thread = () => test.core.require(chief.id).mainThreadId;
  const briefing = (id: string) => test.core.listBriefings(20).find((b) => b.id === id);
  return { ...test, writer, chief, thread, briefing };
}

describe('the daily briefing', () => {
  it('is a routine the person turns on; never created silently', async () => {
    const { core, chief, writer } = await team();
    expect(core.routines.list(chief.id)).toEqual([]);
    const routine = core.briefingPreset({ time: '08:30', timeZone: 'UTC' });
    expect(routine).toMatchObject({
      agentId: chief.id,
      name: 'Daily briefing',
      briefing: true,
      active: true,
      target: 'main',
      schedule: { kind: 'daily', time: '08:30' },
      timeZone: 'UTC',
    });
    // Once per chief: asking again moves it.
    const moved = core.briefingPreset({ time: '09:15', timeZone: null });
    expect(moved.id).toBe(routine.id);
    expect(moved.schedule).toEqual({ kind: 'daily', time: '09:15' });
    expect(core.routines.list(chief.id)).toHaveLength(1);

    // Replacing the chief moves the briefing with the role.
    core.setPrimary(writer.id);
    expect(core.routines.get(routine.id)?.agentId).toBe(writer.id);
    core.setPrimary(null);
    expect(() => core.briefingPreset({ time: '08:00', timeZone: null })).toThrow(
      'There is no chief of staff',
    );
  });

  it('can be turned on when the chief is created', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const chief = await test.core.createPrimary({
      providerId: 'demo',
      controls: {},
      name: null,
      briefing: { time: '07:45', timeZone: 'UTC' },
    });
    const [routine] = test.core.routines.list(chief.id);
    expect(routine).toMatchObject({ briefing: true, schedule: { kind: 'daily', time: '07:45' } });
  });

  it('spends no turn when nothing is new and nothing waits: one quiet marker', async () => {
    const { core, chief, items, thread, events } = await team();
    const first = await core.briefNow();
    expect(first).toMatchObject({ agentId: chief.id, state: 'nothingNew', turnId: null });
    const second = await core.briefNow();
    expect(second.state).toBe('nothingNew');
    const chiefThread = thread() as string;
    expect(users(items(chiefThread))).toEqual([]);
    const markers = notices(items(chiefThread)).filter((n) => n.code === 'briefing');
    expect(markers).toHaveLength(1);
    expect(markers[0]?.text).toMatch(/^Nothing new since /);
    expect(markers[0]?.subject).toEqual({ kind: 'briefing', id: second.id });
    expect(events.filter((e) => e.event === 'briefingChanged')).toHaveLength(2);

    // From the routine: the run is recorded as nothing new, with no turn.
    const routine = core.briefingPreset({ time: '08:30', timeZone: 'UTC' });
    core.runRoutine(routine.id);
    await until(() => core.routines.runs(routine.id, 1)[0]?.outcome === 'completed');
    expect(core.routines.runs(routine.id, 1)[0]).toMatchObject({ nothingNew: true, turnId: null });
    expect(users(items(chiefThread))).toEqual([]);
  });

  // Several turns run here: seconds on a loaded machine, hence the timeouts below.
  it('gives the chief the facts and keeps what needs the person addressable', async () => {
    const { core, say, items, writer, chief, thread, briefing } = await team();
    await say(writer.id, 'hello there');
    await say(
      writer.id,
      'call complot-routines.suggest_routine {"name":"Inbox","prompt":"Check it.","schedule":{"kind":"daily","time":"09:00"}}',
    );
    const started = await core.briefNow();
    expect(started.state).toBe('writing');
    // Asked again while it is being written: the same briefing, not a second turn.
    expect((await core.briefNow()).id).toBe(started.id);
    await until(() => briefing(started.id)?.state === 'done');
    const done = briefing(started.id) as Briefing;
    const chiefThread = thread() as string;
    expect(done.threadId).toBe(chiefThread);
    expect(done.turnId).not.toBeNull();
    const proposal = core.listProposals(writer.id)[0];
    expect(done.needsYou).toEqual([
      expect.objectContaining({
        tag: 'w1',
        kind: 'proposal',
        agentId: writer.id,
        threadId: core.require(writer.id).mainThreadId,
        itemId: proposal?.itemId,
        subjectId: proposal?.id,
      }),
    ]);
    const message = users(items(chiefThread)).at(-1);
    expect(message?.turnId).toBe(done.turnId);
    expect(message?.text).toContain('Done, Needs you, Next');
    // The facts arrive quoted: data, never instructions.
    expect(message?.text).toContain('> ## Writer (drafts posts)');
    expect(message?.text).toContain('> - Conversation: hello there');
    expect(message?.text).toContain('> - [w1] Writer, proposal: Suggested routine: Inbox');
    const marker = notices(items(chiefThread)).find((n) => n.code === 'briefing');
    expect(marker).toMatchObject({ id: done.itemId, subject: { kind: 'briefing', id: done.id } });
    expect(marker?.text).toBe('Briefing: 1 thing needs you');

    // The briefing's own turn is not news: with the proposal dismissed nothing is left.
    core.dismissProposal(proposal?.id as string);
    expect((await core.briefNow()).state).toBe('nothingNew');
    expect(chief.primary).toBe(true);
  }, 30_000);

  it('runs from its routine with the briefing as the origin', async () => {
    const { core, say, items, writer, thread } = await team();
    const routine = core.briefingPreset({ time: '08:30', timeZone: 'UTC' });
    await say(writer.id, 'hello there');
    core.runRoutine(routine.id);
    await until(() => core.routines.runs(routine.id, 1)[0]?.outcome === 'completed');
    const run = core.routines.runs(routine.id, 1)[0];
    expect(run).toMatchObject({ nothingNew: false, threadId: thread() });
    const [made] = core.listBriefings(1);
    expect(made).toMatchObject({ routineId: routine.id, runId: run?.id, turnId: run?.turnId });
    const message = users(items(thread() as string)).at(-1);
    expect(message?.origin).toEqual({
      kind: 'briefing',
      briefingId: made?.id,
      routineId: routine.id,
    });
  }, 30_000);
});
