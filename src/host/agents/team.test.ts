import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft, AgentStatus, Delegation, Proposal } from '../../shared/agents';
import type { Item } from '../../shared/sessions';
import { refusalOf } from './delegations';
import { FakeClock, makeCore, results, until } from './testing';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

async function setup(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await makeCore(options);
  cleanup.push(test.dispose);
  return test;
}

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

const texts = (items: readonly Item[]) =>
  items.filter((i) => i.kind === 'text').map((i) => (i as { text: string }).text);
const notices = (items: readonly Item[]) =>
  items.flatMap((i) => (i.kind === 'notice' ? [{ id: i.id, ...i.notice }] : []));
const users = (items: readonly Item[]) => items.flatMap((i) => (i.kind === 'user' ? [i] : []));
const call = (tool: string, args: unknown) => `call complot-agents.${tool} ${JSON.stringify(args)}`;

/** A team: a chief and two specialists. */
async function team(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await setup(options);
  const writer = await test.core.create(
    draft('Writer', { role: 'drafts posts', instructions: 'Write plainly.' }),
  );
  const scout = await test.core.create(draft('Scout', { role: 'finds sources' }));
  const chief = await test.core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
  /** Waits until a conversation has nothing running and nothing queued (a delivered answer ran). */
  const settled = (threadId: string) =>
    until(() => {
      const thread = test.sessions.thread({ id: threadId });
      return thread?.state === 'idle' && thread.queued.length === 0;
    });
  return { ...test, writer, scout, chief, settled };
}

describe('team tools', () => {
  it('belong to the chief only; the chief creates agents itself, or proposes them when it asks first', async () => {
    const { core, hub, say, writer, chief, settings } = await team();
    await say(chief.id, 'hello');
    await say(writer.id, 'hello');
    const toolsOf = (agentId: string) =>
      hub
        .tools(`thread:${core.require(agentId).mainThreadId}`)
        .map((t) => `${t.toolset}.${t.name}`);
    const chiefTools = toolsOf(chief.id);
    for (const name of [
      'agents.team_status',
      'agents.assign',
      'agents.delegations',
      'agents.team_digest',
      'agents.create_agent',
      'agents.read_agent',
      'agents.answer_question',
      'routines.suggest_routine',
    ]) {
      expect(chiefTools).toContain(name);
    }
    expect(chiefTools).not.toContain('agents.propose_agent');
    expect(chiefTools).not.toContain('agents.propose_team');
    const writerTools = toolsOf(writer.id);
    expect(writerTools).toContain('agents.create_agent');
    expect(writerTools).toContain('routines.suggest_routine');
    expect(
      writerTools.filter((t) => /team_|assign|delegations|propose_|read_agent|answer_q/.test(t)),
    ).toEqual([]);

    // Asking first, it proposes: one tool for one thing, the setting decides which.
    settings.chiefCreates = 'ask';
    core.chiefCreatesChanged();
    await say(chief.id, 'hello');
    const asking = toolsOf(chief.id);
    expect(asking).toContain('agents.propose_agent');
    expect(asking).toContain('agents.propose_team');
    expect(asking).not.toContain('agents.create_agent');
    settings.chiefCreates = 'itself';
    core.chiefCreatesChanged();
    await say(chief.id, 'hello');

    // The tools themselves steer work through assign (recorded with a real model: told what
    // send_message does as "ask another agent for something", a chief handed a task with it).
    const describe = (agentId: string, name: string) =>
      hub
        .tools(`thread:${core.require(agentId).mainThreadId}`)
        .filter((t) => t.toolset === 'agents' && t.name === name)
        .map((t) => t.description);
    const [chiefMessage] = describe(chief.id, 'send_message');
    expect(describe(chief.id, 'send_message')).toHaveLength(1);
    expect(chiefMessage).toContain('hands over no work');
    expect(chiefMessage).toContain('assign');
    expect(chiefMessage).not.toMatch(/^Ask another agent for something/);
    expect(describe(chief.id, 'assign')[0]).toContain('not send_message');
    // An agent that leads no one has no assign: its message still asks for things.
    expect(describe(writer.id, 'send_message')).toHaveLength(1);
    expect(describe(writer.id, 'send_message')[0]).not.toContain('assign');

    // The role moves: the old chief's next session has no team tools, the new one has.
    core.setPrimary(writer.id);
    await say(chief.id, 'hello');
    await say(writer.id, 'hello');
    expect(toolsOf(chief.id)).not.toContain('agents.assign');
    expect(toolsOf(writer.id)).toContain('agents.assign');
  }, 30_000);

  it('shows every agent: state, last active, open questions, last failure', async () => {
    const { core, say, items, writer, scout, chief } = await team({ waitMs: 50 });
    await say(scout.id, 'fail');
    await say(writer.id, 'call complot-person.ask {"question":"Which tone?"}');
    await core.pause(scout.id);
    await say(chief.id, call('team_status', {}));
    const thread = core.require(chief.id).mainThreadId as string;
    const status = results(items(thread)).at(-1) ?? '';
    expect(status).toMatch(/^complot-agents\.team_status: /);
    expect(status).toContain(
      '- Writer (drafts posts): waiting for the person to answer a question',
    );
    expect(status).toContain('1 open question');
    expect(status).toContain('- Scout (finds sources): paused');
    expect(status).toContain('last failure: The demo tool failed on purpose.');
    expect(status).toMatch(/last active \d{4}-\d\d-\d\dT/);
    expect(status).not.toContain('- Lead');
  });

  it('tidies what has ended: lists it with how and why, removes only ended ones it names', async () => {
    const { core, say, items, writer, scout, chief } = await team();
    // Kept in the store as the app keeps them (addresses are read only inside the app).
    const watch = (agentId: string, name: string, reason: string) =>
      core.watches.create(
        {
          agentId,
          kind: 'address',
          name,
          target: { kind: 'address', url: 'http://127.0.0.1:9/feed.json', part: null },
          instruction: 'Tell me.',
          reason,
          life: { kind: 'always' },
        },
        Date.now(),
      );
    const match = watch(writer.id, 'Match', 'you want the live score');
    const fare = watch(scout.id, 'Fare', 'you want the fare to drop');
    const live = watch(scout.id, 'Live', 'you want each post');
    core.watches.end(match.id, { at: Date.now(), by: 'person', reason: 'the match is over' });
    core.watches.end(fare.id, { at: Date.now(), by: 'agent', reason: 'paused for now' });
    await say(chief.id, call('remove_ended', {}));
    const thread = core.require(chief.id).mainThreadId as string;
    const listed = results(items(thread)).at(-1) ?? '';
    expect(listed).toContain(`[${match.id}] watch "Match" of Writer`);
    expect(listed).toContain('the person ended it · because the match is over');
    expect(listed).toContain('"Fare" of Scout');
    expect(listed).not.toContain('"Live"');
    await say(chief.id, call('remove_ended', { ids: [match.id, 'Live'] }));
    expect(results(items(thread)).at(-1)).toContain('Removed: Match.');
    expect(core.watches.get(match.id)).toBeNull();
    expect(core.watches.get(fare.id)?.ended).not.toBeNull();
    expect(core.watches.get(live.id)?.ended).toBeNull();
  });

  it('assigns a task, returns at once, and brings the answer back naming the delegation', async () => {
    const { core, say, items, events, writer, chief, settled } = await team();
    await say(chief.id, call('assign', { agent: 'Writer', task: 'Draft the launch note.' }));
    const chiefThread = core.require(chief.id).mainThreadId as string;
    const result = results(items(chiefThread)).at(-1) ?? '';
    expect(result).toMatch(
      /^complot-agents\.assign: Assigned to Writer \(delegation [0-9a-f-]{36}\)/,
    );

    await until(() => core.delegations.list(null)[0]?.state === 'replied');
    const [delegation] = core.delegations.list(null) as Delegation[];
    const writerThread = core.require(writer.id).mainThreadId as string;
    expect(delegation).toMatchObject({
      fromAgentId: chief.id,
      toAgentId: writer.id,
      task: 'Draft the launch note.',
      fromThreadId: chiefThread,
      toThreadId: writerThread,
      error: null,
    });
    expect(delegation?.reply).toContain('Here is a short answer');
    expect(delegation?.toTurnId).not.toBeNull();
    const states = events
      .filter((e) => e.event === 'delegationChanged')
      .map((e) => (e.payload as Delegation).state);
    expect(states).toEqual(['sent', 'working', 'replied']);

    // Both conversations mark it with a notice the interface can jump between.
    const subject = { kind: 'delegation', id: delegation?.id };
    const mark = notices(items(chiefThread)).find((n) => n.code === 'delegation');
    expect(mark).toMatchObject({ id: delegation?.fromItemId, subject });
    expect(mark?.text).toBe('Writer answered: Draft the launch note.');
    const taken = notices(items(writerThread)).find((n) => n.code === 'delegation');
    expect(taken).toMatchObject({ id: delegation?.toItemId, subject });
    const task = users(items(writerThread)).at(-1);
    expect(task?.origin).toEqual({
      kind: 'agent',
      agentId: chief.id,
      name: 'Lead',
      about: { kind: 'delegation', id: delegation?.id, direction: 'task' },
      said: 'Draft the launch note.',
    });
    expect(task?.text).toContain('Draft the launch note.');
    // The task's card says it was handed on: no words repeat it, and never the tool's result.
    expect(texts(items(chiefThread)).some((text) => text.includes('Writer'))).toBe(false);

    // The answer arrives as the chief's next message, without polling.
    await until(() =>
      users(items(chiefThread)).some(
        (u) => u.origin?.kind === 'agent' && u.origin.agentId === writer.id,
      ),
    );
    const answer = users(items(chiefThread)).at(-1);
    expect(answer?.text).toContain(`(delegation ${delegation?.id})`);
    expect(answer?.text).toContain('Here is a short answer');
    expect(answer?.origin).toMatchObject({
      kind: 'agent',
      agentId: writer.id,
      name: 'Writer',
      about: { kind: 'delegation', id: delegation?.id, direction: 'answer' },
      said: delegation?.reply,
    });

    // The chief's turn that read the answer ended without asking for more: the task is done.
    await settled(chiefThread);
    expect(core.delegations.get(delegation?.id as string)?.state).toBe('done');
    await say(chief.id, call('delegations', {}));
    expect(results(items(chiefThread)).at(-1)).toContain(
      `[${delegation?.id}] Writer: done — Draft the launch note.`,
    );
  }, 30_000);

  // Each of these runs several turns of three agents: seconds on a loaded machine, hence the timeouts.
  it('reports a failed task back and refuses what would loop, duplicate or pile up', async () => {
    const { core, say, items, settings, writer, scout, chief, settled } = await team({
      settings: { delegationsPerAgent: 1 },
    });
    await say(chief.id, 'hello');
    const chiefThread = core.require(chief.id).mainThreadId as string;

    await say(chief.id, call('assign', { agent: 'Scout', task: 'fail on purpose' }));
    await until(() => core.delegations.list(scout.id)[0]?.state === 'failed');
    expect(core.delegations.list(scout.id)[0]).toMatchObject({
      reason: 'failed',
      error: 'The demo tool failed on purpose.',
      toolError: 'The demo tool failed on purpose.',
    });
    const about = (u: Item, direction: string) =>
      u.kind === 'user' &&
      u.origin?.kind === 'agent' &&
      u.origin.about?.kind === 'delegation' &&
      u.origin.about.direction === direction;
    await until(() => users(items(chiefThread)).some((u) => about(u, 'failure')));
    expect(users(items(chiefThread)).find((u) => about(u, 'failure'))?.origin).toMatchObject({
      name: 'Scout',
      said: 'The demo tool failed on purpose.',
    });

    await settled(chiefThread);

    // One owner per stage: the same task twice is refused; so is a second open task when the cap is one.
    await say(
      chief.id,
      [
        call('assign', { agent: 'Writer', task: 'slow summary of the week' }),
        call('assign', { agent: 'Scout', task: 'Slow  summary of the week' }),
        call('assign', { agent: 'Writer', task: 'Another thing' }),
      ].join('\n'),
    );
    const said = results(items(chiefThread)).slice(-3);
    expect(said[0]).toContain('Assigned to Writer');
    expect(said[1]).toContain('That task is already with Writer');
    expect(said[2]).toContain('Writer already has 1 open task from you');
    // Each refusal is kept with its code; the interface words it from that.
    const refused = core.delegations
      .list(null)
      .filter((d) => d.state === 'refused')
      .map((d) => [d.toName, d.reason]);
    expect(refused).toEqual(
      expect.arrayContaining([
        ['Scout', 'duplicate'],
        ['Writer', 'capacity'],
      ]),
    );
    await until(
      () =>
        core.delegations.list(writer.id).find((d) => d.task === 'slow summary of the week')
          ?.state === 'replied',
    );
    await until(() => users(items(chiefThread)).some((u) => about(u, 'answer')));
    await settled(chiefThread);

    // A paused specialist refuses, and the refusal is recorded with its reason.
    await core.pause(writer.id);
    await say(chief.id, call('assign', { agent: 'Writer', task: 'Polish it.' }));
    expect(results(items(chiefThread)).at(-1)).toContain('Refused: Writer is paused.');
    expect(core.delegations.list(writer.id)[0]).toMatchObject({
      state: 'refused',
      reason: 'paused',
      error: 'Writer is paused.',
    });
    const mark = notices(items(chiefThread)).at(-1);
    expect(mark).toMatchObject({
      code: 'delegation',
      subject: { kind: 'delegation', id: core.delegations.list(writer.id)[0]?.id },
    });
    await core.resume(writer.id);

    // An agent that does not exist, and the chief itself, are refused with their codes.
    await say(chief.id, call('assign', { agent: 'Nobody', task: 'Anything.' }));
    await say(chief.id, call('assign', { agent: 'Lead', task: 'Anything else.' }));
    const latest = core.delegations.list(null).filter((d) => d.state === 'refused');
    expect(latest.map((d) => [d.toAgentId, d.toName, d.reason])).toEqual(
      expect.arrayContaining([
        ['', 'Nobody', 'unknownAgent'],
        [chief.id, 'Lead', 'self'],
      ]),
    );

    // The hourly cap counts delegations with messages.
    settings.perHour = 2;
    await say(chief.id, call('assign', { agent: 'Writer', task: 'One more.' }));
    expect(results(items(chiefThread)).at(-1)).toContain('in the last hour');
    expect(core.delegations.list(writer.id)[0]?.reason).toBe('rate');
    await expect(
      core.toolHost().assign({
        agentId: writer.id,
        threadId: null,
        agent: 'Lead',
        task: 'Back to you.',
      }),
    ).rejects.toThrow('Only the chief of staff assigns tasks');
  }, 30_000);

  it('refuses a specialist at its plan limit, saying until when', () => {
    const status = (state: AgentStatus['state'], resetsAt: number | null) =>
      ({ state, resetsAt }) as AgentStatus;
    const reset = Date.parse('2026-12-05T18:00:00Z');
    expect(refusalOf('Writer', false, status('limited', reset))).toEqual({
      reason: 'limited',
      error: 'Writer is at its plan limit until 2026-12-05T18:00:00.000Z.',
      resetsAt: reset,
    });
    expect(refusalOf('Writer', true, status('idle', null))).toMatchObject({
      reason: 'paused',
      error: 'Writer is paused.',
    });
    expect(refusalOf('Writer', false, status('working', null))).toBeNull();
  });

  it('refuses a task once the demo tool reports its plan limit reached, and takes it after', async () => {
    const { core, say, items, scout, chief } = await team();
    await say(scout.id, 'limit reached');
    await until(() => core.status.get(scout.id)?.state === 'limited');
    const resetsAt = core.status.get(scout.id)?.resetsAt ?? null;
    expect(resetsAt).not.toBeNull();
    await say(chief.id, call('assign', { agent: 'Scout', task: 'Find the sources.' }));
    expect(core.delegations.list(scout.id)[0]).toMatchObject({
      state: 'refused',
      reason: 'limited',
      toName: 'Scout',
    });
    // The words for the model stay in the tool's card; the chief says its own.
    const chiefThread = core.require(chief.id).mainThreadId as string;
    expect(results(items(chiefThread)).at(-1)).toContain('Refused: Scout is at its plan limit');
    // A later report below the limit lifts it.
    await say(scout.id, 'limit');
    await until(() => core.status.get(scout.id)?.state !== 'limited');
  }, 30_000);

  it('gathers the facts for a briefing without spending a turn', async () => {
    const { core, say, items, writer, scout, chief } = await team({ waitMs: 50 });
    const since = Date.now() - 1000;
    await say(writer.id, 'hello there');
    writeFileSync(join(writer.workspace, 'draft.md'), '# Draft');
    await say(scout.id, 'fail');
    await say(scout.id, 'call complot-person.ask {"question":"Which source?"}');
    await until(() => core.questions.list(scout.id)[0]?.state === 'open');

    const digest = core.digest(since);
    const writerFacts = digest.agents.find((a) => a.agentId === writer.id);
    expect(writerFacts?.turns.map((t) => t.firstLine)).toEqual(['hello there']);
    expect(writerFacts?.files).toEqual(['draft.md']);
    const scoutFacts = digest.agents.find((a) => a.agentId === scout.id);
    expect(scoutFacts?.failures).toContain('The demo tool failed on purpose.');
    expect(digest.waiting.map((w) => w.kind)).toEqual(['question']);
    expect(digest.empty).toBe(false);
    expect(core.digest(Date.now() + 60_000).agents.every((a) => a.turns.length === 0)).toBe(true);

    await say(chief.id, call('team_digest', { since: new Date(since).toISOString() }));
    const thread = core.require(chief.id).mainThreadId as string;
    const text = results(items(thread)).at(-1) ?? '';
    expect(text).toContain('## Writer');
    expect(text).toContain('- Conversation: hello there');
    expect(text).toContain('- File: draft.md');
    expect(text).toContain('## Waits for the person');
    expect(text).toContain('Which source?');
  }, 30_000);

  it('keeps an open task with the agent that assigned it when the lead moves', async () => {
    const { core, say, items, writer, scout, chief } = await team();
    await say(chief.id, call('assign', { agent: 'Writer', task: 'slow recap' }));
    const chiefThread = core.require(chief.id).mainThreadId as string;
    expect(core.delegations.list(null)[0]?.state).not.toBe('replied');
    await core.setPrimary(scout.id);
    await until(() => core.delegations.list(null)[0]?.state === 'replied');
    // The former chief still gets the answer it was promised.
    await until(() =>
      users(items(chiefThread)).some(
        (u) => u.origin?.kind === 'agent' && u.origin.agentId === writer.id,
      ),
    );
    await expect(
      core.toolHost().assign({ agentId: chief.id, threadId: null, agent: 'Writer', task: 'x' }),
    ).rejects.toThrow('Only the chief of staff');
  }, 30_000);
});

describe('proposals', () => {
  it('suggests a routine as a card; accepting creates exactly that routine', async () => {
    const { core, say, items, events, writer } = await team();
    await say(
      writer.id,
      call('suggest_routine', {
        name: 'Morning drafts',
        prompt: 'Draft three ideas.',
        schedule: { kind: 'daily', time: '08:30' },
      }).replace('complot-agents', 'complot-routines'),
    );
    const thread = core.require(writer.id).mainThreadId as string;
    expect(results(items(thread)).at(-1)).toContain('The person will see it as a card');
    const [proposal] = core.proposals.list(writer.id) as Proposal[];
    expect(proposal).toMatchObject({
      kind: 'routine',
      state: 'open',
      agentId: writer.id,
      threadId: thread,
      routine: {
        name: 'Morning drafts',
        instruction: 'Draft three ideas.',
        schedule: { kind: 'daily', time: '08:30' },
      },
    });
    const card = notices(items(thread)).find((n) => n.code === 'agentProposal');
    expect(card).toMatchObject({
      id: proposal?.itemId,
      subject: { kind: 'proposal', id: proposal?.id },
    });
    expect(core.routineList(writer.id)).toEqual([]);

    const accepted = await core.acceptProposal(proposal?.id as string, null);
    expect(accepted.state).toBe('accepted');
    const [routine] = core.routineList(writer.id);
    expect(routine).toMatchObject({
      name: 'Morning drafts',
      instruction: 'Draft three ideas.',
      schedule: { kind: 'daily', time: '08:30' },
    });
    expect(accepted.created).toEqual([routine?.id]);
    expect(notices(items(thread)).find((n) => n.code === 'agentProposal')?.text).toContain('Added');
    expect(events.filter((e) => e.event === 'proposalChanged')).toHaveLength(2);
    await expect(core.acceptProposal(proposal?.id as string, null)).rejects.toThrow('already');
  });

  it('proposes agents and a team for the person to pick from; nothing is created until then', async () => {
    const { core, say, chief } = await team({ settings: { chiefCreates: 'ask' } });
    await say(
      chief.id,
      [
        call('propose_agent', {
          name: 'Editor',
          role: 'checks drafts',
          instructions: 'Check every draft.',
        }),
        call('propose_team', {
          members: [
            { name: 'Ana', role: 'a', instructions: 'A.' },
            { name: 'Bo', role: 'b', instructions: 'B.' },
            { name: 'Cy', role: 'c', instructions: 'C.' },
          ],
        }),
        call('propose_team', {
          members: Array.from({ length: 6 }, (_, i) => ({
            name: `M${i}`,
            role: '',
            instructions: '',
          })),
        }),
      ].join('\n'),
    );
    const open = core.proposals.list(chief.id).filter((p) => p.state === 'open');
    expect(open.map((p) => p.kind).sort()).toEqual(['agent', 'team']);
    expect(core.list()).toHaveLength(3);

    const one = open.find((p) => p.kind === 'agent') as Proposal;
    const made = await core.acceptProposal(one.id, null);
    const editor = core.get(made.created[0] as string);
    expect(editor).toMatchObject({
      name: 'Editor',
      role: 'checks drafts',
      instructions: 'Check every draft.',
      createdBy: chief.id,
      providerId: 'demo',
    });
    expect(editor?.controls.access).toBe('ask');

    const group = open.find((p) => p.kind === 'team') as Proposal;
    await expect(core.acceptProposal(group.id, [])).rejects.toThrow('Pick at least one');
    const picked = await core.acceptProposal(group.id, [0, 2]);
    expect(picked.created.map((id) => core.get(id)?.name)).toEqual(['Ana', 'Cy']);

    await say(chief.id, call('propose_agent', { name: 'Later', role: '', instructions: '' }));
    const later = core.proposals.list(chief.id).find((p) => p.state === 'open') as Proposal;
    expect(core.dismissProposal(later.id).state).toBe('dismissed');
    expect(core.list().map((a) => a.name)).not.toContain('Later');
  });

  it('lets an open proposal expire quietly after seven days', async () => {
    const clock = new FakeClock(Date.now());
    const { core, say, events, writer } = await team({ clock });
    await say(
      writer.id,
      'call complot-routines.suggest_routine {"name":"Weekly","prompt":"Sum up.","schedule":{"kind":"weekly","days":[1],"time":"09:00"}}',
    );
    const [proposal] = core.proposals.list(writer.id);
    expect(proposal?.expiresAt).toBe(clock.now() + 7 * 24 * 3_600_000);
    clock.wall += 7 * 24 * 3_600_000 + 1;
    expect(core.listProposals(writer.id)[0]?.state).toBe('expired');
    await expect(core.acceptProposal(proposal?.id as string, null)).rejects.toThrow('expired');
    const last = events.filter((e) => e.event === 'proposalChanged').at(-1)?.payload as Proposal;
    expect(last.state).toBe('expired');
  });
});
