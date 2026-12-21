/**
 * What an agent costs before it does anything. The person pays for each turn with the limit of
 * their own subscription, and every session of every agent sends its instructions and all of its
 * tools' definitions: these tests hold their size, and hold the instructions still between two
 * openings (a changed word makes the model's maker read the whole conversation again).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Agent, AgentDraft, Memory, RoutineDraft } from '../../shared/agents';
import type { Thread } from '../../shared/sessions';
import { BrowserTools } from '../browser/toolset';
import { codeToolset, planToolset } from '../goals/tools';
import { offered } from '../tools/schema';
import type { ToolsetDefinition } from '../tools/types';
import { repliesToolset } from './drafts';
import { composeInstructions } from './instructions';
import { RUNS_KEPT } from './routines';
import { FakeClock, makeCore, results, until } from './testing';
import { agentsToolset, memoryToolset, personToolset, routinesToolset } from './toolsets';
import { TurnNotes } from './turn-notes';
import { watchesToolset, watchLifeOf } from './watch-tools';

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

const HOUR = 60 * 60_000;

// ------------------------------------------------------------ definitions

const nobody = {} as never;
const browserOptions = {
  profile: 'agent:a',
  mode: 'guided',
  uploadRoots: ['C:/work'],
  spending: 'ask',
  evaluate: false,
};

const PROJECTS = ['storefront', 'orders-api', 'field-notes'];

/** Every tool an agent with everything on is offered, as its coding tool sends them. */
function definitions(chief: boolean, creates: 'itself' | 'ask' = 'itself') {
  const browser = new BrowserTools({ core: { onTab: () => () => {} } } as never);
  const sets: [ToolsetDefinition<never>, unknown][] = [
    [personToolset(nobody) as never, {}],
    [memoryToolset(nobody) as never, {}],
    [routinesToolset(nobody) as never, {}],
    [agentsToolset(nobody) as never, { chief, creates }],
    [browser.definition() as never, browserOptions],
    [watchesToolset(nobody) as never, { browser: browserOptions, apps: true }],
    [repliesToolset(nobody) as never, {}],
    ...(chief
      ? [
          [planToolset(nobody) as never, { projects: PROJECTS }] as [
            ToolsetDefinition<never>,
            unknown,
          ],
        ]
      : []),
  ];
  const tools = sets.flatMap(([set, raw]) => {
    const options = set.parseOptions(raw);
    return set.tools
      .filter((tool) => tool.available?.(options) ?? true)
      .map((tool) => ({
        name: tool.name,
        description: tool.describeFor?.(options) ?? tool.description,
        inputSchema: offered(tool.inputSchema),
      }));
  });
  const said = sets.reduce((sum, [set]) => sum + (set.instructions ?? '').length, 0);
  return { tools, size: JSON.stringify(tools).length + said };
}

const namesOf = (chief: boolean): string[] =>
  (['itself', 'ask'] as const).flatMap((creates) =>
    definitions(chief, creates).tools.map((tool) => tool.name),
  );

describe('the size of the tools', () => {
  it('keeps every agent’s tools within the budget', () => {
    // The same 39 tools took 36,765 characters: the schedule said three times over, a watch's
    // life and wake three times, and limits that only the hub needs.
    const agent = definitions(false);
    expect(agent.tools).toHaveLength(39);
    expect(agent.size).toBeLessThan(17_000);
    // The chief of staff's took 40,676.
    expect(definitions(true, 'itself').size).toBeLessThan(20_000);
    expect(definitions(true, 'ask').size).toBeLessThan(20_000);
  });

  it('adds little for an agent the person lets work in Code', () => {
    const set = codeToolset(nobody);
    const said = set.tools.map((tool) => ({
      name: tool.name,
      description: tool.describeFor?.({ projects: PROJECTS }) ?? tool.description,
      inputSchema: offered(tool.inputSchema),
    }));
    expect(JSON.stringify(said).length).toBeLessThan(750);
  });

  it('offers names, types, choices and words: the limits are the hub’s to hold', () => {
    const text = JSON.stringify(definitions(true, 'ask').tools);
    for (const limit of ['maxLength', 'maxItems', 'minimum', 'additionalProperties', 'unlisted']) {
      expect(text).not.toContain(`"${limit}"`);
    }
    // What an older conversation still writes is taken, not offered.
    for (const before of ['own_conversation', 'end_condition', '"expression"']) {
      expect(text).not.toContain(before);
    }
  });

  it('keeps every name an agent may have learned', () => {
    const names = new Set([...namesOf(true), ...namesOf(false)]);
    const learned =
      'ask notify remember recall forget list_agents send_message create_agent list_routines create_routine update_routine pause_routine delete_routine end_routine set_routine_life suggest_routine assign team_status read_agent answer_question remove_ended delegations team_digest propose_agent propose_team watch_page watch_address watch_app list_watches stop_watch prepare_reply tabs navigate read find text click hover type press select scroll drag wait screenshot upload ask_person request_purchase';
    for (const name of learned.split(' ')) expect(names, name).toContain(name);
  });
});

// ------------------------------------------------------------ instructions

const untouched = {
  name: null,
  role: null,
  color: null,
  faceSeed: null,
  instructions: null,
  providerId: null,
  controls: null,
  browserMode: null,
  tools: null,
  folders: null,
  pinned: null,
} as const;

describe('the instructions', () => {
  const compose = (team: boolean): string =>
    composeInstructions({
      agent: {
        name: 'Scout',
        role: 'finds sources',
        instructions: '',
        workspace: 'C:\\data\\agents\\a1\\workspace',
        folders: [],
      },
      language: 'en',
      tools: {
        memory: true,
        browser: true,
        routines: true,
        watches: true,
        agents: true,
        person: true,
        apps: [],
        spending: 'ask',
      },
      toolsMissing: null,
      memories: { included: [], omitted: 0 },
      team: team ? { members: [], tools: true, creates: 'itself', plans: true } : null,
    });

  it('stay within their budget', () => {
    // 3,047 and 5,425 before.
    expect(compose(false).length).toBeLessThan(2_500);
    expect(compose(true).length).toBeLessThan(4_600);
  });

  it('are the same words an hour later, whatever moved meanwhile', async () => {
    const clock = new FakeClock(Date.parse('2026-12-21T09:00:00Z'));
    const { core, sessions, say } = await setup({ clock });
    const scout = await core.create(draft('Scout', { role: 'finds sources' }));
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    await say(chief.id, 'hello');
    const thread = sessions.thread({
      id: core.require(chief.id).mainThreadId as string,
    }) as Thread;
    const opened = await core.contribute(thread);
    expect(opened?.instructions).toContain('- Scout (finds sources).');

    // An hour on: another agent paused, a turn behind, another last message.
    await clock.advance(HOUR);
    await core.pause(scout.id);
    await say(chief.id, 'something else');
    const later = sessions.thread({ id: thread.id }) as Thread;
    expect((await core.contribute(later))?.instructions).toBe(opened?.instructions);

    // What the person sets changes them.
    await core.update(chief.id, { ...untouched, instructions: 'Answer in one line.' });
    expect((await core.contribute(later))?.instructions).not.toBe(opened?.instructions);
  }, 30_000);

  it('leave the time and what the team does to the message', async () => {
    const clock = new FakeClock(Date.parse('2026-12-21T14:04:00Z'));
    const { core } = await setup({ clock });
    const scout = await core.create(draft('Scout'));
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    await core.pause(scout.id);
    const { thread } = await core.newConversation(chief.id, null, true);
    const first = core.turnNote(thread);
    expect(first).toMatch(/^\(Now: Monday,? 21 December 2026/);
    expect(first).toContain('Your team now: Scout paused.');
    // Said once, until it changes.
    const second = core.turnNote(thread);
    expect(second).toContain('(Now: ');
    expect(second).not.toContain('Your team now');
    core.resume(scout.id);
    expect(core.turnNote(thread)).toContain('Your team now: everyone is free.');
    // An agent that leads no one hears the time alone; a Code thread is nobody's agent.
    const mine = await core.newConversation(scout.id, null, true);
    expect(core.turnNote(mine.thread)).not.toContain('Your team now');
    const code = { ...thread, scope: { kind: 'free' } } as unknown as Thread;
    expect(core.turnNote(code)).toBeNull();
  }, 30_000);
});

describe('the person’s own setup of the tool', () => {
  it('stays out of an agent’s sessions until the person turns it on', async () => {
    const { core, sessions, say } = await setup();
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'hello');
    const id = core.require(agent.id).mainThreadId as string;
    const thread = () => sessions.thread({ id }) as Thread;
    expect((await core.contribute(thread()))?.withoutPersonSetup).toBe(true);
    await core.update(agent.id, { ...untouched, personSetup: true });
    expect(core.require(agent.id).personSetup).toBe(true);
    expect((await core.contribute(thread()))?.withoutPersonSetup).toBe(false);
    expect((await core.duplicate(agent.id)).personSetup).toBe(true);
    // A Code thread is never asked to leave it out.
    const code = { ...thread(), scope: { kind: 'free' } } as unknown as Thread;
    expect((await core.contribute(code))?.withoutPersonSetup).toBeUndefined();
  }, 30_000);
});

describe('what the agent remembers, while its conversation is warm', () => {
  const fact = (id: string, text: string, threadId: string | null = null): Memory => ({
    id,
    agentId: 'a1',
    text,
    kind: 'fact',
    origin: 'agent',
    createdAt: 0,
    updatedAt: 0,
    lastUsedAt: null,
    threadId,
  });
  const kiwi = fact('m1', 'The word is kiwi.');
  const here = fact('m2', 'Learned in this conversation.', 't1');
  const there = fact('m3', 'Learned in a routine.', 't2');

  function warm() {
    const notes = new TurnNotes();
    const facts = new Map([[kiwi.id, kiwi]]);
    const open = (at: number) =>
      notes.memories(
        't1',
        { included: [...facts.values()], omitted: 0 },
        at,
        (id) => facts.get(id) ?? null,
      ).included;
    const note = (at: number) => notes.note('t1', at, 'UTC', null);
    expect(open(0)).toEqual([kiwi]);
    notes.turnEnded('t1', 1_000);
    return { notes, facts, open, note };
  }

  it('keeps the facts it was opened with; what was learned elsewhere is told once', () => {
    const { facts, open, note } = warm();
    facts.set(here.id, here).set(there.id, there);
    expect(open(30 * 60_000)).toEqual([kiwi]);
    const told = note(30 * 60_000);
    expect(told).toContain('- Learned in a routine.');
    expect(told).not.toContain('Learned in this conversation');
    expect(note(30 * 60_000)).not.toContain('New in your notes');
    expect(open(31 * 60_000)).toEqual([kiwi]);
    expect(note(31 * 60_000)).not.toContain('Learned');
  });

  it('takes them as they are when one was forgotten or changed, or the conversation is cold', () => {
    const forgotten = warm();
    forgotten.facts.clear();
    forgotten.facts.set(there.id, there);
    expect(forgotten.open(2_000)).toEqual([there]);

    const changed = warm();
    changed.facts.set(kiwi.id, { ...kiwi, text: 'The word is mango.' });
    expect(changed.open(2_000)[0]?.text).toBe('The word is mango.');

    const cold = warm();
    cold.facts.set(here.id, here);
    expect(cold.open(1_000 + HOUR)).toEqual([kiwi, here]);

    const compacted = warm();
    compacted.facts.set(here.id, here);
    compacted.notes.forget('t1');
    expect(compacted.open(2_000)).toEqual([kiwi, here]);
  });
});

// --------------------------------------------------- a new one for each run

const routine = (agent: Agent, extra: Partial<RoutineDraft> = {}): RoutineDraft => ({
  agentId: agent.id,
  name: 'News',
  instruction: 'say The news.',
  schedule: { kind: 'daily', time: '09:00' },
  timeZone: 'UTC',
  target: 'each',
  life: null,
  ...extra,
});

describe('a routine that starts anew each time', () => {
  async function made() {
    const test = await setup();
    const { core } = test;
    const agent = await core.create(draft('Reader'));
    const news = core.createRoutine(routine(agent));
    const run = async (): Promise<string> => {
      const before = core.routines.runs(news.id, RUNS_KEPT).length;
      core.runRoutine(news.id);
      await until(() => {
        const runs = core.routines.runs(news.id, RUNS_KEPT);
        return runs.length > before && runs[0]?.outcome === 'completed';
      });
      return core.routines.runs(news.id, 1)[0]?.threadId as string;
    };
    const listed = () => new Set(core.conversations(agent.id, false).map((c) => c.thread.id));
    return { ...test, agent, news, run, listed };
  }

  it('gives each run its own conversation; the agent’s list holds the last one alone', async () => {
    const { core, agent, news, run, listed, items } = await made();
    const first = await run();
    expect(listed()).toEqual(new Set([first]));
    const second = await run();
    expect(second).not.toBe(first);
    expect(listed()).toEqual(new Set([second]));
    const asked = items(second).flatMap((item) => (item.kind === 'user' ? [item] : []));
    expect(asked).toHaveLength(1);
    expect(asked[0]?.text).toContain('This conversation is new');
    expect(core.require(agent.id).mainThreadId).toBeNull();
    expect(core.conversations(agent.id, false)[0]?.routineId).toBe(news.id);
    // The one before opens from the routine, and says whose it is.
    const before = core.conversations(agent.id, true);
    expect(before.map((entry) => [entry.thread.id, entry.routineId])).toEqual([[first, news.id]]);
  }, 30_000);

  it('deletes them with the routine, and never one the person wrote in', async () => {
    const { core, agent, news, run, listed, sessions } = await made();
    const first = await run();
    const second = await run();
    await core.send(agent.id, first, 'tell me more', 'queue');
    await until(() => sessions.thread({ id: first })?.state === 'idle');
    expect(listed()).toEqual(new Set([first, second]));
    const third = await run();
    expect(listed()).toEqual(new Set([first, third]));
    core.removeRoutine(news.id);
    await until(() => sessions.thread({ id: third }) === null);
    expect(sessions.thread({ id: second })).toBeNull();
    expect(listed()).toEqual(new Set([first]));
  }, 30_000);

  it('gives up a run’s conversation when the run leaves the history, and only then', async () => {
    const { core, news, run, agent } = await made();
    const oldest = await run();
    const at = Date.now() + 1_000;
    for (let index = 0; index < RUNS_KEPT; index++) {
      const dropped = core.routines.addRun({
        id: `run-${index}`,
        routineId: news.id,
        agentId: agent.id,
        threadId: null,
        turnId: null,
        scheduledFor: at + index,
        startedAt: null,
        endedAt: null,
        outcome: 'skipped',
        catchUp: false,
        missedCount: 0,
        error: null,
        nothingNew: false,
      });
      expect(dropped).toEqual(index === RUNS_KEPT - 1 ? [oldest] : []);
    }
  }, 30_000);

  it('goes on in one conversation when the person says so', async () => {
    const { core, news, run, listed } = await made();
    const last = await run();
    const none = { name: null, instruction: null, schedule: null, timeZone: null };
    expect(core.updateRoutine(news.id, { ...none, target: 'own' }).threadId).toBeNull();
    await until(() => !listed().has(last));
    const own = await run();
    expect(await run()).toBe(own);
  }, 30_000);
});

// ------------------------------------------------- what the tools still take

describe('the tools an agent calls', () => {
  async function calling() {
    const test = await setup();
    const { core, sessions, items } = test;
    const agent = await core.create(draft('Planner'));
    // The person allows what it asks.
    const off = sessions.subscribe((event) => {
      if (event.type !== 'itemsChanged') return;
      for (const op of event.ops) {
        if (op.op === 'append' || op.item.kind !== 'request') continue;
        const { request } = op.item;
        const allow = request.choices.find((choice) => choice.role === 'allow');
        if (request.state !== 'pending' || allow === undefined) continue;
        const answer = { choiceId: allow.id, text: null, picks: {} };
        queueMicrotask(() =>
          sessions.answer({ threadId: event.threadId, requestId: request.id, answer }),
        );
      }
    });
    cleanup.push(async () => off());
    const call = async (tool: string, input: unknown): Promise<string> => {
      await test.say(agent.id, `call ${tool} ${JSON.stringify(input)}`);
      return results(items(core.require(agent.id).mainThreadId as string)).at(-1) ?? '';
    };
    return { ...test, agent, call };
  }

  it('makes a routine from one line, with where it runs', async () => {
    const { core, agent, call } = await calling();
    const said = await call('complot-routines.create_routine', {
      name: 'News',
      instruction: 'Read the news.',
      schedule: 'weekly mon,thu 09:00',
      conversation: 'new',
      reason: 'Keep up with the news',
      lasts: '2030-01-31',
    });
    expect(said).toContain('Created:');
    expect(core.routineList(agent.id)[0]).toMatchObject({
      schedule: { kind: 'weekly', days: [1, 4], time: '09:00' },
      target: 'each',
      life: { kind: 'until', at: '2030-01-31T23:59' },
    });
  }, 30_000);

  it('still takes the arguments it took before', async () => {
    const { core, agent, call } = await calling();
    const said = await call('complot-routines.create_routine', {
      name: 'Bets',
      instruction: 'Look at the bets.',
      schedule: { kind: 'interval', every: 2, unit: 'hours' },
      own_conversation: true,
      reason: 'Know how they went',
      lasts: 'until_condition',
      end_condition: 'the four bets are settled',
    });
    expect(said).toContain('Created:');
    expect(core.routineList(agent.id)[0]).toMatchObject({
      schedule: { kind: 'interval', every: 2, unit: 'hours' },
      target: 'own',
      life: { kind: 'when', condition: 'the four bets are settled' },
    });
  }, 30_000);

  it('reads a watch’s life in one argument, and as it was before', () => {
    expect(watchLifeOf({ lasts: 'once' })).toEqual({ kind: 'once' });
    expect(watchLifeOf({ lasts: '2030-05-30 18:00' })).toEqual({
      kind: 'until',
      at: '2030-05-30T18:00',
    });
    expect(watchLifeOf({ lasts: 'the parcel arrived' })).toEqual({
      kind: 'when',
      condition: 'the parcel arrived',
    });
    expect(watchLifeOf({ lasts: 'until_date', end_date: '2030-05-30' })).toEqual({
      kind: 'until',
      at: '2030-05-30T23:59',
    });
    expect(() => watchLifeOf({ lasts: 'until_condition' })).toThrow(/what must be true/);
    expect(() => watchLifeOf({})).toThrow(/Give lasts/);
  });
});
