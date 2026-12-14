import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type StandIn, startStandIn } from '../../../scripts/lib/standin-mail';
import type { AgentDraft } from '../../shared/agents';
import type { Presence } from '../../shared/notify';
import { type Greeting, greetingParts, type Nudge, type PresenceFact } from '../../shared/presence';
import type { Item } from '../../shared/sessions';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { demoGreeting } from '../sessions/drivers/demo/greeting';
import { silent } from '../sessions/engine/testing';
import {
  DraftStore,
  repliesToolset,
  type SendShape,
  sendInput,
  sendShapeOf,
  sourceItem,
} from './drafts';
import {
  AWAY_MS,
  CEILING,
  type CodeReader,
  citedTags,
  decideGreeting,
  endedOnTheirOwn,
  type FactSource,
  firstLine,
  gatherFacts,
  greetingPrompt,
  LATER_MS,
  localDay,
  nextTip,
  staleProject,
  tagFacts,
} from './greetings';
import { agentsMigrations } from './migrations';
import { FakeClock, makeCore, until } from './testing';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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

const here: Presence = {
  focused: true,
  visible: true,
  threadId: null,
  agentId: null,
  typedAt: null,
};
const away: Presence = { ...here, focused: false, visible: false };

/** 09:00 today, local time: the facts made by the engine carry the real time, near this one. */
function nineToday(): number {
  const date = new Date();
  date.setHours(9, 0, 0, 0);
  return date.getTime();
}

const users = (items: readonly Item[]) => items.flatMap((i) => (i.kind === 'user' ? [i] : []));

async function office(
  options: { code?: CodeReader; speaksFirst?: 'back' | 'daily' | 'never' } = {},
) {
  // The team was made yesterday: a chief made today said its hello when it was made.
  const clock = new FakeClock(nineToday() - DAY);
  const test = await makeCore({
    clock,
    ...(options.code === undefined ? {} : { code: options.code }),
    settings: { speaksFirst: options.speaksFirst ?? 'back' },
    // An ask the person has not answered ends its turn at once and stays open.
    waitMs: 100,
  });
  cleanup.push(test.dispose);
  const chief = await test.core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
  const writer = await test.core.create(draft('Writer', { role: 'drafts posts' }));
  await clock.advance(DAY);
  const greeter = test.core.greeter;
  /** The person leaves now and is back after `ms`. */
  const leave = async (ms: number): Promise<Greeting | null> => {
    await greeter.heard(away);
    await clock.advance(ms);
    return greeter.heard(here);
  };
  const done = async (greeting: Greeting | null): Promise<Greeting> => {
    if (greeting === null) throw new Error('no greeting');
    await until(() => greeter.greetings.get(greeting.id)?.state !== 'writing', 10_000);
    return greeter.greetings.get(greeting.id) as Greeting;
  };
  const chiefThread = () => test.core.require(chief.id).mainThreadId as string;
  /** The agent asks the person something; the question stays open. */
  const ask = (agentId: string) =>
    test.say(agentId, 'call complot-person.ask {"question":"Which tone should the post take?"}');
  return { ...test, clock, chief, writer, greeter, leave, done, chiefThread, ask };
}

// ------------------------------------------------------------------ policy

describe('when the chief speaks first', () => {
  const base = {
    setting: 'back' as const,
    chief: true,
    today: 0,
    skipped: false,
    awayMs: null,
    fresh: 0,
    hold: null,
  };

  it('greets on the first activity of the day, even with nothing new', () => {
    expect(decideGreeting(base)).toEqual({ kind: 'greet', greeting: 'first' });
    expect(decideGreeting({ ...base, awayMs: 60_000 })).toEqual({
      kind: 'greet',
      greeting: 'first',
    });
  });

  it('greets a return after hours only with something new', () => {
    const back = { ...base, today: 1, awayMs: 3 * HOUR };
    expect(decideGreeting({ ...back, fresh: 2 })).toEqual({ kind: 'greet', greeting: 'back' });
    expect(decideGreeting({ ...back, fresh: 0 })).toEqual({ kind: 'quiet', reason: 'nothingNew' });
    expect(decideGreeting({ ...back, fresh: 2, awayMs: AWAY_MS - 1 })).toEqual({
      kind: 'quiet',
      reason: 'notAway',
    });
  });

  it('holds while the person types or a turn runs, and never cancels for it', () => {
    expect(decideGreeting({ ...base, hold: 'typing' })).toEqual({
      kind: 'hold',
      greeting: 'first',
      hold: 'typing',
    });
    expect(
      decideGreeting({ ...base, today: 1, awayMs: 5 * HOUR, fresh: 1, hold: 'midTurn' }),
    ).toEqual({
      kind: 'hold',
      greeting: 'back',
      hold: 'midTurn',
    });
  });

  it('stops at the ceiling of turns a day, and follows the setting', () => {
    expect(CEILING).toBe(4);
    const back = { ...base, awayMs: 3 * HOUR, fresh: 3 };
    expect(decideGreeting({ ...back, today: CEILING - 1 }).kind).toBe('greet');
    expect(decideGreeting({ ...back, today: CEILING })).toEqual({
      kind: 'quiet',
      reason: 'ceiling',
    });
    expect(decideGreeting({ ...back, setting: 'never' })).toEqual({
      kind: 'quiet',
      reason: 'never',
    });
    expect(decideGreeting({ ...back, setting: 'daily' }).kind).toBe('greet');
    expect(decideGreeting({ ...back, setting: 'daily', today: 1 })).toEqual({
      kind: 'quiet',
      reason: 'daily',
    });
    expect(decideGreeting({ ...back, chief: false })).toEqual({ kind: 'quiet', reason: 'noChief' });
    // The person talked to the chief before the day's greeting could be said: no first one later.
    expect(decideGreeting({ ...base, skipped: true, awayMs: 60_000, fresh: 1 })).toEqual({
      kind: 'quiet',
      reason: 'notAway',
    });
  });

  it('turns the day at 04:00 local time', () => {
    const late = new Date(2026, 11, 15, 1, 30).getTime();
    const early = new Date(2026, 11, 15, 4, 0).getTime();
    expect(localDay(late)).toBe('2026-12-14');
    expect(localDay(early)).toBe('2026-12-15');
  });
});

// ------------------------------------------------------------------- facts

describe('the facts of a greeting', () => {
  const source = (extra: Partial<FactSource> = {}): FactSource => ({
    chiefId: 'chief',
    chiefThreadId: 'chief-thread',
    agents: [
      { id: 'chief', name: 'Lead' },
      { id: 'w', name: 'Writer' },
      { id: 'r', name: 'Research' },
    ],
    states: [],
    attention: [],
    threads: [],
    projects: [{ id: 'p', name: 'Shop' }],
    failedRuns: [],
    failedWatches: [],
    ended: [],
    drafts: [],
    ship: [],
    ...extra,
  });
  const thread = (id: string, extra: Record<string, unknown>) =>
    ({
      id,
      title: id,
      scope: { kind: 'project', projectId: 'p' },
      state: 'idle',
      unread: false,
      preview: null,
      pendingRequestId: null,
      updatedAt: 1000,
      ...extra,
    }) as FactSource['threads'][number];

  it('say a failed routine run once, as the routine, not again as the agent turn', () => {
    const facts = gatherFacts(
      source({
        states: [
          {
            agentId: 'w',
            state: 'failed',
            threadId: 't-w',
            error: 'x',
            resetsAt: null,
            since: 5_000,
          },
          {
            agentId: 'r',
            state: 'failed',
            threadId: 't-r',
            error: 'y',
            resetsAt: null,
            since: 5_000,
          },
        ],
        failedRuns: [
          {
            runId: 'run1',
            routine: 'Export',
            agentId: 'w',
            threadId: 't-w',
            at: 5_200,
            error: 'x',
          },
        ],
      }),
    );
    expect(facts.map((fact) => [fact.kind, fact.about]).sort()).toEqual([
      ['failed', 'Research'],
      ['runFailed', 'Writer'],
    ]);
  });

  it('come from every source, what needs the person first', () => {
    const facts = gatherFacts(
      source({
        attention: [
          {
            key: 'question:q1',
            kind: 'question',
            agentId: 'w',
            threadId: 't-w',
            itemId: 'i-q',
            since: 10,
            text: 'Which tone?',
          },
        ],
        states: [
          {
            agentId: 'r',
            state: 'limited',
            threadId: 't-r',
            error: null,
            resetsAt: null,
            since: 5,
          },
          {
            agentId: 'chief',
            state: 'failed',
            threadId: 'chief-thread',
            error: 'x',
            resetsAt: null,
            since: 5,
          },
        ],
        threads: [
          thread('login', { state: 'waiting', pendingRequestId: 'req' }),
          thread('docs', { unread: true, preview: 'Wrote the guide.' }),
          thread('build', { unread: true, state: 'failed' }),
          thread('quiet', {}),
          {
            ...thread('w-run', { unread: true, preview: 'Three posts drafted.' }),
            scope: { kind: 'agent', agentId: 'w' },
          },
          // The chief's own conversation: the greeting goes there; it is no news.
          {
            ...thread('chief-thread', { unread: true }),
            scope: { kind: 'agent', agentId: 'chief' },
          },
        ],
        failedRuns: [
          {
            runId: 'run1',
            routine: 'Inbox',
            agentId: 'r',
            threadId: 't-r',
            at: 7,
            error: 'Signed out',
          },
        ],
        failedWatches: [
          { lookId: 3, watchId: 'wa', agentId: 'w', app: 'Mail', at: 8, reason: 'unreachable' },
        ],
        drafts: [
          {
            id: 'd1',
            agentId: 'chief',
            threadId: 'chief-thread',
            itemId: 'i-d',
            app: 'Mail',
            to: 'ana@example.com',
            subject: 'Re: Invoice',
            at: 9,
          },
        ],
        ship: [{ projectId: 'p', threadId: 'docs', files: 3, ahead: 1, at: 4 }],
      }),
    );
    expect(facts.map((fact) => fact.kind)).toEqual([
      'question',
      'codeWaiting',
      'draft',
      'runFailed',
      'watchFailed',
      'codeFailed',
      'limited',
      'unread',
      'codeDone',
      'codeShip',
    ]);
    expect(facts.map((fact) => fact.source)).toContain('apps');
    // Each one is a place one click away.
    expect(facts[0]?.place).toEqual({
      kind: 'agent',
      agentId: 'w',
      threadId: 't-w',
      itemId: 'i-q',
    });
    expect(facts[1]?.place).toEqual({ kind: 'thread', threadId: 'login' });
    expect(facts[2]?.text).toContain('ana@example.com');
    expect(facts.find((fact) => fact.kind === 'codeShip')?.text).toBe(
      'Shop has 3 changed files not committed and 1 commit not pushed: ready to ship when the person wants',
    );
    // At most five reach the chief, tagged in order.
    expect(tagFacts(facts).map((fact) => fact.tag)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('are quoted to the chief as data, with how to write the items', () => {
    const facts = tagFacts(
      gatherFacts(
        source({ threads: [thread('login', { state: 'waiting', pendingRequestId: 'r' })] }),
      ),
    );
    const prompt = greetingPrompt({
      kind: 'back',
      at: new Date(2026, 11, 14, 15, 0).getTime(),
      awayMs: 3 * HOUR,
      language: 'es',
      facts,
      older: 2,
      more: 0,
    });
    expect(prompt).toContain('came back after 3 hours away; it is afternoon');
    // A return says how long; the facts keep their order.
    expect(prompt).toContain('a short hello that says they were away 3 hours');
    expect(prompt).toContain('in the order given');
    expect(prompt).toContain('Write in Spanish');
    expect(prompt).toContain(
      '> [1] Code thread «login» in Shop waits for an answer or an approval',
    );
    expect(prompt).toContain('> (2 from before still wait; already said, do not list them)');
    const empty = greetingPrompt({
      kind: 'first',
      at: 0,
      awayMs: null,
      language: 'en',
      facts: [],
      older: 0,
      more: 0,
    });
    expect(empty).toContain('write those two lines only, with no list');
    expect(empty).toContain('no "welcome back"');
    expect(empty).toContain('> (none)');
  });

  it('are named by tag: a line that cites no known fact is no item', () => {
    const facts = [{ tag: '1' }, { tag: '2' }] as PresenceFact[];
    expect(
      citedTags(
        'Hi.\nAll calm.\n- Answer Writer [2]\n- Something invented [7]\n- Login [1] [2]',
        facts,
      ),
    ).toEqual(['2', '1']);
    expect(citedTags('Hi [1].\nNothing new.', facts)).toEqual([]);
    expect(citedTags('Hi.\n1. Answer Writer [2]', facts)).toEqual(['2']);
    expect(firstLine('**Good morning, Ana.**\nTwo things.')).toBe('Good morning, Ana.');
  });

  it('are drawn from what was gathered, never from the words alone', () => {
    const fact = (tag: string, about: string) =>
      ({ tag, key: `k${tag}`, about }) as unknown as PresenceFact;
    const facts = [fact('1', 'Login'), fact('2', 'Writer'), fact('3', 'Deploy'), fact('4', 'Docs')];
    const cited = greetingParts(
      'Hi, Ana.\nTwo things.\n\n- Writer asks [2]\n- Login [1]\n\nI can look at the login first.',
      facts,
    );
    expect(cited.words).toBe('Hi, Ana.\nTwo things.');
    // The rows keep the app's order, the most useful first, whatever order the words chose.
    expect(cited.items.map((f) => f.about)).toEqual(['Login', 'Writer']);
    // An idea after the list stays after it.
    expect(cited.after).toBe('I can look at the login first.');
    // A list that names nothing known shows the most useful facts, at most three.
    const loose = greetingParts('Hi.\n- Something [9]\n- Other', facts);
    expect(loose.words).toBe('Hi.');
    expect(loose.items.map((f) => f.about)).toEqual(['Login', 'Writer', 'Deploy']);
    // With nothing gathered, an invented list is not drawn at all.
    const empty = greetingParts('Hi.\nAll quiet.\n- A made-up task [1]', []);
    expect(empty).toEqual({ words: 'Hi.\nAll quiet.', items: [], after: '' });
  });

  it('show a project left aside, unless it was put off', () => {
    const now = 100 * DAY;
    const projects = [
      { id: 'a', name: 'Old', threadId: 't1', lastAt: now - 40 * DAY, open: 2 },
      { id: 'b', name: 'Shop', threadId: 't2', lastAt: now - 5 * DAY, open: 1 },
      { id: 'c', name: 'Fresh', threadId: 't3', lastAt: now - HOUR, open: 1 },
      { id: 'd', name: 'Done', threadId: null, lastAt: now - 4 * DAY, open: 0 },
    ];
    expect(staleProject(projects, now, () => false)?.name).toBe('Shop');
    expect(staleProject(projects, now, (id) => id === 'b')).toBeNull();
  });

  it('offer one ability a day, made from the person own material, until all are seen', () => {
    const source = {
      briefing: false,
      team: true,
      apps: false,
      watch: false,
      project: { name: 'Shop', path: 'C:/work/shop' },
      app: null,
    };
    const started = new Date(2026, 11, 14, 8, 47).getTime();
    const first = nextTip(source, () => false, started);
    expect(first.offer).toEqual({
      capability: 'briefing',
      subject: null,
      ref: null,
      time: '08:30',
    });
    expect(first.marks).toEqual([
      { capability: 'briefing', seen: false },
      { capability: 'team', seen: true },
      { capability: 'apps', seen: false },
      { capability: 'watch', seen: false },
    ]);
    // A watch needs an app the chief can use: with none, it is skipped, not faked.
    const second = nextTip(source, (c) => c === 'briefing', started);
    expect(second.offer?.capability).toBe('apps');
    const last = nextTip(source, (c) => c === 'briefing' || c === 'apps', started);
    expect(last.offer).toBeNull();
  });

  it('are written by the demo tool only from what it was given', () => {
    const prompt = greetingPrompt({
      kind: 'first',
      at: new Date(2026, 11, 14, 9, 0).getTime(),
      awayMs: null,
      language: 'en',
      facts: [
        { tag: '1', text: 'Writer asks: «Which tone?»' },
        { tag: '2', text: 'Code thread «login» waits for an answer or an approval' },
      ] as PresenceFact[],
      older: 0,
      more: 0,
    });
    expect(demoGreeting(prompt)).toBe(
      'Good morning.\n2 things are worth a look.\n- Writer asks [1]\n- Code thread «login» waits for an answer or an approval [2]',
    );
    // A return says how long the person was away, in the screen's language.
    const back = greetingPrompt({
      kind: 'back',
      at: 0,
      awayMs: 3 * HOUR,
      language: 'es',
      facts: [],
      older: 0,
      more: 0,
    });
    expect(demoGreeting(back)?.split('\n')[0]).toBe('Hola de nuevo, tras 3 horas fuera.');
    const days = greetingPrompt({
      kind: 'back',
      at: 0,
      awayMs: DAY,
      language: 'en',
      facts: [],
      older: 0,
      more: 0,
    });
    expect(demoGreeting(days)?.split('\n')[0]).toBe('Welcome back after 1 day.');
  });
});

// ------------------------------------------------------------- the engine

describe('the greeting in the chief conversation', () => {
  it('comes on the first activity of the day, once, as the chief newest message', async () => {
    const { greeter, leave, done, chiefThread, items, events } = await office();
    const first = await done(await greeter.heard(here));
    expect(first).toMatchObject({ kind: 'first', state: 'done', facts: [], older: 0 });
    expect(first.said).toBe('Good morning.');
    const asked = users(items(chiefThread())).at(-1);
    expect(asked?.origin).toEqual({ kind: 'presence', greetingId: first.id });
    expect(greeter.spokeFirst(chiefThread())).toBe(true);
    // Nothing new: two lines and no list, and no second greeting on a short absence.
    const text = items(chiefThread())
      .flatMap((i) => (i.kind === 'text' ? [i.text] : []))
      .at(-1);
    expect(text).toBe('Good morning.\nNothing new needs you; all is quiet.');
    expect(await leave(30 * 60_000)).toBeNull();
    expect(greeter.last?.decision).toEqual({ kind: 'quiet', reason: 'notAway' });
    // Back after hours with nothing new: no turn at all.
    expect(await leave(3 * HOUR)).toBeNull();
    expect(greeter.last?.decision).toEqual({ kind: 'quiet', reason: 'nothingNew' });
    // Said three times: asked, its turn known as it starts (the conversation draws it as it is
    // written), and done.
    const said = events
      .filter((e) => e.event === 'greetingChanged')
      .map((e) => e.payload as Greeting)
      .map((g) => [g.state, g.turnId !== null]);
    expect(said).toEqual([
      ['writing', false],
      ['writing', true],
      ['done', true],
    ]);
  });

  it('greets a return with only what is new, never the same fact twice', async () => {
    const { core, greeter, leave, done, ask, writer, chiefThread, items } = await office();
    await ask(writer.id);
    const first = await done(await greeter.heard(here));
    expect(first.facts.map((fact) => fact.kind)).toEqual(['question']);
    // The same question still waits: not new, so no greeting on the return.
    expect(await leave(3 * HOUR)).toBeNull();
    expect(greeter.last?.decision).toEqual({ kind: 'quiet', reason: 'nothingNew' });
    // Something new: greeted, the old one only counted.
    const research = await core.create(draft('Research'));
    await ask(research.id);
    const back = await done(await leave(3 * HOUR));
    expect(back).toMatchObject({ kind: 'back', older: 1, awayMs: 3 * HOUR + 0 });
    expect(back.facts.map((fact) => [fact.kind, fact.about])).toEqual([['question', 'Research']]);
    const asked = users(items(chiefThread())).at(-1)?.text ?? '';
    expect(asked).toContain('> [1] Research asks:');
    expect(asked).not.toContain('Writer asks');
    expect(asked).toContain('> (1 from before still wait; already said, do not list them)');
  });

  it('decides one report at a time: a return seen while another is decided is not lost', async () => {
    const { greeter, clock, done, ask, writer } = await office();
    await done(await greeter.heard(here));
    await ask(writer.id);
    await greeter.heard(away);
    await clock.advance(3 * HOUR);
    // Another report is being decided (the window said something at that very moment).
    const [other, back] = await Promise.all([greeter.consider(0), greeter.heard(here)]);
    expect(other).toBeNull();
    expect(back).toMatchObject({ kind: 'back' });
    await done(back);
    expect(greeter.greetings.list(10)).toHaveLength(2);
  });

  it('holds while the person types and speaks once they stop', async () => {
    const { clock, greeter, done } = await office();
    const typing = await greeter.heard({ ...here, typedAt: clock.now() - 1000 });
    expect(typing).toBeNull();
    expect(greeter.last?.decision).toMatchObject({ kind: 'hold', hold: 'typing' });
    expect(greeter.greetings.list(5)).toEqual([]);
    await clock.advance(7000);
    await until(() => greeter.greetings.list(5).length === 1);
    await done(greeter.greetings.list(1)[0] ?? null);
  });

  it('holds while the person is mid-turn in the conversation on screen', async () => {
    const { sessions, greeter, writer, core, clock } = await office();
    const threadId = (await core.newConversation(writer.id, null, true)).thread.id;
    await sessions.send({ threadId, text: 'slow', attachments: [], whenBusy: 'queue' });
    await until(() => sessions.thread({ id: threadId })?.state === 'running');
    expect(await greeter.heard({ ...here, threadId })).toBeNull();
    expect(greeter.last?.decision).toMatchObject({ kind: 'hold', hold: 'midTurn' });
    await until(() => sessions.thread({ id: threadId })?.state !== 'running', 10_000);
    await clock.advance(16_000);
    await until(() => greeter.greetings.list(5).length === 1);
  });

  it('spends at most four turns a day', async () => {
    const { core, greeter, leave, done, ask } = await office();
    await done(await greeter.heard(here));
    for (let i = 0; i < CEILING + 1; i++) {
      const agent = await core.create(draft(`Helper ${i}`));
      await ask(agent.id);
      const greeting = await leave(2 * HOUR + 60_000);
      if (i < CEILING - 1) await done(greeting);
      else expect(greeting).toBeNull();
    }
    expect(greeter.last?.decision).toEqual({ kind: 'quiet', reason: 'ceiling' });
    expect(greeter.greetings.list(20)).toHaveLength(CEILING);
  }, 15_000);

  it('follows the setting: never, or once a day', async () => {
    const never = await office({ speaksFirst: 'never' });
    expect(await never.greeter.heard(here)).toBeNull();
    expect(never.greeter.last?.decision).toEqual({ kind: 'quiet', reason: 'never' });

    const daily = await office({ speaksFirst: 'daily' });
    await daily.done(await daily.greeter.heard(here));
    await daily.ask(daily.writer.id);
    expect(await daily.leave(4 * HOUR)).toBeNull();
    expect(daily.greeter.last?.decision).toEqual({ kind: 'quiet', reason: 'daily' });
    // The next day it greets again, with what waits.
    const next = await daily.done(await daily.leave(20 * HOUR));
    expect(next.kind).toBe('first');
    expect(next.facts.map((fact) => fact.kind)).toEqual(['question']);
  });

  it('does not greet again the day the chief was made: its hello was that day greeting', async () => {
    const clock = new FakeClock(nineToday());
    const test = await makeCore({ clock, waitMs: 100 });
    cleanup.push(test.dispose);
    await test.core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    const greeter = test.core.greeter;
    expect(await greeter.heard(here)).toBeNull();
    expect(greeter.last?.decision.kind).toBe('quiet');
    expect(greeter.greetings.list(10)).toHaveLength(0);
    // The next morning it is the first activity of a day like any other.
    await greeter.heard(away);
    await clock.advance(DAY);
    const next = await greeter.heard(here);
    expect(next).toMatchObject({ kind: 'first' });
  });

  it('drops the day first greeting when the person talks to the chief before it could be said', async () => {
    const { greeter, chief, clock, say } = await office();
    expect(await greeter.heard({ ...here, typedAt: clock.now() })).toBeNull();
    await say(chief.id, 'hello there');
    await clock.advance(7000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(greeter.greetings.list(5)).toEqual([]);
  });

  it('gathers Code threads, a project left aside and its changes', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'presence-'));
    cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
    const code: CodeReader = {
      projects: async () => [
        { id: 'shop', name: 'Shop', path: folder, lastOpenedAt: null, exists: true },
      ],
      changes: async () => ({ files: 2, ahead: 0 }),
    };
    const { sessions, greeter, done, clock, leave, chiefThread, items } = await office({ code });
    const thread = await sessions.createThread({
      scope: { kind: 'project', projectId: 'shop' },
      cwd: folder,
      providerId: 'demo',
      controls: {},
      title: 'Fix the login',
      instructions: null,
    });
    await sessions.sendAndWait({ threadId: thread.id, text: 'hello' });
    const first = await done(await greeter.heard(here));
    expect(first.facts.map((fact) => fact.kind)).toEqual(['codeDone', 'codeShip']);
    expect(first.facts[0]?.place).toEqual({ kind: 'thread', threadId: thread.id });
    // Days later the project is left aside: the chief asks whether the person goes on with it.
    await clock.advance(4 * DAY);
    const later = await done(await leave(HOUR));
    expect(later.kind).toBe('first');
    await until(() => greeter.nudges.list(5).some((n) => n.kind === 'stillGoing'));
    const asked = greeter.nudges.list(5).find((n) => n.kind === 'stillGoing');
    expect(asked?.project).toMatchObject({
      id: 'shop',
      name: 'Shop',
      threadId: thread.id,
      open: 1,
    });
    expect(
      items(chiefThread()).some((i) => i.kind === 'notice' && i.notice.subject?.id === asked?.id),
    ).toBe(true);
    // Not now is remembered for weeks.
    await greeter.answer(asked?.id as string, 'later');
    await clock.advance(DAY);
    await done(await leave(HOUR));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(greeter.nudges.list(10).filter((n) => n.kind === 'stillGoing')).toHaveLength(1);
    expect(LATER_MS).toBe(21 * DAY);
  });

  it('offers one ability a day under the first greeting, and the briefing becomes a routine', async () => {
    const { greeter, done, core, chief, leave, settings } = await office();
    await done(await greeter.heard(here));
    await until(() => greeter.nudges.list(5).length === 1);
    const tip = greeter.nudges.list(1)[0];
    expect(tip?.tip?.offer).toMatchObject({ capability: 'briefing', time: '09:00' });
    expect(tip?.tip?.marks.map((m) => m.seen)).toEqual([true, true, false, false]);
    const accepted = await greeter.answer(tip?.id as string, 'accept');
    expect(accepted.state).toBe('accepted');
    expect(core.routines.list(chief.id)).toEqual([
      expect.objectContaining({ briefing: true, schedule: { kind: 'daily', time: '09:00' } }),
    ]);
    // The next day: the next one; turned off, none.
    await done(await leave(DAY));
    await until(() => greeter.nudges.list(5).length === 2);
    expect(greeter.nudges.list(1)[0]?.tip?.offer.capability).toBe('apps');
    settings.dailyTip = false;
    await done(await leave(DAY));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(greeter.nudges.list(5)).toHaveLength(2);
    // Three days of greetings with their demo turns: more than the default five seconds on a busy machine.
  }, 15_000);

  it('brings a routine another agent suggested under the greeting, once, and Set it up makes it', async () => {
    const { greeter, done, core, chief, writer, say, leave, settings } = await office();
    settings.dailyTip = false;
    const suggest = (agentId: string, name: string) =>
      say(
        agentId,
        `call complot-routines.suggest_routine {"name":"${name}","prompt":"Check the export.","schedule":{"kind":"daily","time":"07:00"}}`,
      );
    // The chief's own suggestion already has its card in the chief's conversation: not again.
    await suggest(chief.id, 'Lead check');
    await suggest(writer.id, 'Nightly export');
    await done(await greeter.heard(here));
    await until(() => greeter.nudges.list(5).some((n) => n.kind === 'offer'));
    const offers = () => greeter.nudges.list(10).filter((n) => n.kind === 'offer');
    expect(offers()).toHaveLength(1);
    const offer = offers()[0] as Nudge;
    const suggested = core.listProposals(writer.id)[0];
    expect(offer.offer).toEqual({
      agentId: writer.id,
      name: 'Nightly export',
      instruction: 'Check the export.',
      schedule: { kind: 'daily', time: '07:00' },
      proposalId: suggested?.id,
    });
    expect(offer.threadId).toBe(core.require(chief.id).mainThreadId);
    // Offered once: the next greeting does not bring it again.
    await done(await leave(DAY));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(offers()).toHaveLength(1);
    // Set it up accepts the suggestion itself: the routine is made for the agent that suggested it.
    const accepted = await greeter.answer(offer.id, 'accept');
    expect(accepted.state).toBe('accepted');
    expect(core.listProposals(writer.id)[0]?.state).toBe('accepted');
    expect(core.routines.list(writer.id)).toEqual([
      expect.objectContaining({
        name: 'Nightly export',
        schedule: { kind: 'daily', time: '07:00' },
      }),
    ]);
    // Accepted again from its own card: said, not made twice.
    await expect(core.acceptProposal(suggested?.id as string, null)).rejects.toThrow(
      'already accepted',
    );
    expect(core.routines.list(writer.id)).toHaveLength(1);
  }, 15_000);

  it('leaves a suggestion open where it was made on Not now, and says why a late Set it up failed', async () => {
    const { greeter, done, core, writer, say, settings, leave } = await office();
    settings.dailyTip = false;
    await say(
      writer.id,
      'call complot-routines.suggest_routine {"name":"Weekly","prompt":"Sum up.","schedule":{"kind":"weekly","days":[1],"time":"09:00"}}',
    );
    await say(
      writer.id,
      'call complot-routines.suggest_routine {"name":"Daily","prompt":"Look.","schedule":{"kind":"daily","time":"08:00"}}',
    );
    await done(await greeter.heard(here));
    await until(() => greeter.nudges.list(5).some((n) => n.kind === 'offer'));
    // The oldest first, one per greeting.
    const [weekly] = greeter.nudges.list(5).filter((n) => n.kind === 'offer');
    expect(weekly?.offer?.name).toBe('Weekly');
    expect((await greeter.answer(weekly?.id as string, 'later')).state).toBe('later');
    expect(core.listProposals(writer.id).map((p) => p.state)).toEqual(['open', 'open']);
    expect(core.routines.list(writer.id)).toEqual([]);
    // The next greeting brings the next one, never the one put off.
    await done(await leave(DAY));
    await until(() => greeter.nudges.list(5).some((n) => n.offer?.name === 'Daily'));
    expect(greeter.nudges.list(5).filter((n) => n.kind === 'offer')).toHaveLength(2);
    const daily = greeter.nudges.list(5).find((n) => n.offer?.name === 'Daily') as Nudge;
    // Dismissed from its own card meanwhile: Set it up makes nothing and says why.
    core.dismissProposal(daily.offer?.proposalId as string);
    const late = await greeter.answer(daily.id, 'accept');
    expect(late).toMatchObject({ state: 'failed', error: 'This proposal was already dismissed' });
    expect(core.routines.list(writer.id)).toEqual([]);
  }, 15_000);
});

describe('what ended on its own', () => {
  it('is a fact when its date came or its agent ended it, never when the person did', () => {
    const facts = gatherFacts({
      chiefId: 'chief',
      chiefThreadId: 'chief-thread',
      agents: [{ id: 'w', name: 'Writer' }],
      states: [],
      attention: [],
      threads: [],
      projects: [],
      failedRuns: [],
      failedWatches: [],
      ended: [
        {
          kind: 'routine',
          id: 'r1',
          agentId: 'w',
          name: 'Bets',
          at: 5,
          reason: 'All four bets were settled',
        },
        { kind: 'watch', id: 'w1', agentId: 'w', name: 'Refund status', at: 6, reason: '' },
      ],
      drafts: [],
      ship: [],
    });
    expect(facts.map((fact) => [fact.kind, fact.text, fact.detail])).toEqual([
      ['routineEnded', "Writer's routine «Bets» ended: All four bets were settled", 'Bets'],
      ['watchEnded', 'Writer stopped watching «Refund status»', 'Refund status'],
    ]);
  });

  it('is read from the records: an end by date or by its agent, within the window', async () => {
    const { core, writer, harness } = await office();
    const db = harness.db;
    const routine = core.createRoutine(
      {
        agentId: writer.id,
        name: 'Bets',
        instruction: 'Check the bets.',
        schedule: { kind: 'daily', time: '09:00' },
        timeZone: 'UTC',
        target: 'main',
      },
      'person',
    );
    const mine = core.createRoutine(
      {
        agentId: writer.id,
        name: 'Mine',
        instruction: 'Look.',
        schedule: { kind: 'daily', time: '10:00' },
        timeZone: 'UTC',
        target: 'main',
      },
      'person',
    );
    const end = db.prepare(
      'UPDATE agents_routines SET active = 0, ended_at = ?, ended_by = ?, ended_reason = ? WHERE id = ?',
    );
    end.run(1000, 'agent', 'All four bets were settled', routine.id);
    end.run(1000, 'person', 'You ended it', mine.id);
    expect(endedOnTheirOwn(db, 500)).toEqual([
      {
        kind: 'routine',
        id: routine.id,
        agentId: writer.id,
        name: 'Bets',
        at: 1000,
        reason: 'All four bets were settled',
      },
    ]);
    expect(endedOnTheirOwn(db, 2000)).toEqual([]);
  });
});

// ------------------------------------------------------------------ replies

describe('a reply prepared for a mail', () => {
  it('fits the app own send tool', () => {
    const tools = [
      { name: 'list_mail', description: '', inputSchema: {}, annotations: { readOnlyHint: true } },
      {
        name: 'send_mail',
        description: '',
        inputSchema: {
          type: 'object',
          properties: { to: { type: 'array' }, subject: {}, body: {} },
          required: ['to', 'subject', 'body'],
        },
      },
      {
        name: 'send_fax',
        description: '',
        inputSchema: { type: 'object', properties: { number: {}, body: {} }, required: ['number'] },
      },
    ];
    const shape = sendShapeOf(tools, false);
    expect(shape).toEqual({
      tool: 'send_mail',
      to: 'to',
      toList: true,
      subject: 'subject',
      body: 'body',
      reply: null,
    });
    expect(
      sendInput(shape as SendShape, { to: 'a@x.com, b@x.com', subject: 'Hi', body: 'Yes.' }, null),
    ).toEqual({
      to: ['a@x.com', 'b@x.com'],
      subject: 'Hi',
      body: 'Yes.',
    });
    expect(sendShapeOf(tools.slice(0, 1), false)).toBeNull();
  });

  /** A chief with the stand-in mailbox on for it. */
  async function mailroom() {
    const server: StandIn = await startStandIn({
      name: 'Mail',
      seed: [
        { from: 'ana@example.com', subject: 'Invoice March', body: 'Can you confirm the total?' },
      ],
    });
    cleanup.push(() => server.close());
    const pages: string[] = [];
    const test = await makeCore({
      clock: new FakeClock(nineToday()),
      openUrl: async (url) => {
        pages.push(url);
      },
    });
    cleanup.push(test.dispose);
    const { core } = test;
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
    const app = core.connectAddress('Mail', server.url);
    await until(() => pages.length === 1);
    await fetch(await server.approve(pages[0] as string));
    await until(() => core.apps.get(app.id)?.signIn?.state === 'connected');
    core.apps.grant(app.id, { kind: 'agent', agentId: chief.id }, true, 1);
    await core.update(chief.id, {
      name: null,
      role: null,
      color: null,
      faceSeed: null,
      instructions: null,
      providerId: null,
      controls: null,
      browserMode: null,
      tools: { apps: true },
      folders: null,
      pinned: null,
    });
    return { ...test, server, chief, app };
  }

  it('keeps the mail it answers one click away: the latest mail the agent read', () => {
    const tool = (id: string, name: string) =>
      ({ kind: 'tool', id, tool: { name } }) as unknown as Item;
    const items = [
      tool('a', 'app-mail.read_mail'),
      tool('b', 'app-mail.list_mail'),
      tool('c', 'app-mail.read_mail'),
      tool('d', 'complot-replies.prepare_reply'),
    ];
    expect(sourceItem(items)).toBe('c');
    expect(sourceItem([tool('x', 'app-mail.list_mail')])).toBeNull();
  });

  it('is never sent without the person press, and goes through the app when pressed', async () => {
    const { core, server, chief, say, events } = await mailroom();
    await say(
      chief.id,
      'call complot-replies.prepare_reply {"app":"Mail","to":"ana@example.com","subject":"Re: Invoice March","body":"The total is right.","about":"Ana, about the March invoice"}',
    );
    const [ready] = core.drafts.list(5);
    expect(ready).toMatchObject({
      to: 'ana@example.com',
      subject: 'Re: Invoice March',
      state: 'ready',
      app: 'Mail',
      about: 'Ana, about the March invoice',
    });
    expect(ready?.itemId).not.toBeNull();
    // The chief speaks first, days pass, the app restarts its desk: nothing goes out.
    const greeting = await core.greeter.heard(here);
    await until(() => core.greeter.greetings.get(greeting?.id ?? '')?.state === 'done', 10_000);
    expect(core.greeter.greetings.get(greeting?.id ?? '')?.facts.map((f) => f.kind)).toEqual([
      'draft',
    ]);
    core.drafts.start();
    expect(server.sent).toEqual([]);
    expect(server.calls).not.toContain('send_mail');
    // The agent cannot send it: no tool of its sends a prepared reply.
    const edited = core.drafts.edit(ready?.id as string, {
      to: 'ana@example.com',
      subject: 'Re: Invoice March',
      body: 'The total is right. Thanks, Ana.',
    });
    expect(edited.state).toBe('ready');
    expect(server.sent).toEqual([]);
    // The person's press.
    const sent = await core.drafts.send(ready?.id as string, AbortSignal.timeout(10_000));
    expect(sent.state).toBe('sent');
    expect(server.sent).toEqual([
      {
        to: 'ana@example.com',
        subject: 'Re: Invoice March',
        body: 'The total is right. Thanks, Ana.',
      },
    ]);
    // Pressed again: still once.
    await core.drafts.send(ready?.id as string, AbortSignal.timeout(10_000));
    expect(server.sent).toHaveLength(1);
    expect(events.filter((e) => e.event === 'draftChanged').length).toBeGreaterThanOrEqual(4);
  });

  it('says why it was not sent, and can be sent again', async () => {
    const { core, server, chief, say } = await mailroom();
    await say(
      chief.id,
      'call complot-replies.prepare_reply {"app":"Mail","to":"ana@example.com","subject":"Re: Invoice","body":"Confirmed."}',
    );
    const [ready] = core.drafts.list(1);
    server.revoke();
    const failed = await core.drafts.send(ready?.id as string, AbortSignal.timeout(10_000));
    expect(failed.state).toBe('failed');
    // Said to the person as what happened, never in the words written for an agent.
    expect(failed.error).toBe('The sign-in to Mail lapsed');
    expect(server.sent).toEqual([]);
  });

  it('says where a fact it states comes from, and never claims an answer nobody gave', async () => {
    const { core, chief, say } = await mailroom();
    await say(chief.id, 'call app-mail.read_mail {"id":"m1"}');
    const thread = core.require(chief.id).mainThreadId as string;
    const prepare = (body: string, source: string | null) =>
      core.drafts.prepare(
        chief.id,
        thread,
        {
          app: 'Mail',
          to: 'ana@example.com',
          subject: 'Re: Invoice March',
          body,
          about: null,
          replyTo: null,
          source,
        },
        AbortSignal.timeout(5000),
      );
    // Nobody answered since the mail was read: a reply "from their answer" states what nobody said.
    await expect(prepare('The total is right.', 'answer')).rejects.toThrow(
      'The person has not answered anything here since you read that mail',
    );
    expect(core.drafts.list(5)).toEqual([]);
    // From something it read, named; nothing when it states no fact.
    expect((await prepare('Paid on Dec 12.', "Ledger's report of Dec 12")).source).toEqual({
      kind: 'read',
      what: "Ledger's report of Dec 12",
    });
    expect((await prepare('Thanks, received.', null)).source).toBeNull();
    // The person answers what the chief asked: now the reply is theirs to state.
    const asked = say(
      chief.id,
      'call complot-person.ask {"question":"Is the March total right?","options":["Yes","No"]}',
    );
    await until(() => core.questions.pending(chief.id).length === 1);
    core.questions.answer(core.questions.pending(chief.id)[0]?.id as string, 'Yes', null, 'press');
    await asked;
    const answered = await prepare('The total is right.', 'answer');
    expect(answered.source).toEqual({ kind: 'answer', by: null });
    // Kept as it was said, across a read of the store.
    expect(core.drafts.list(1)[0]?.source).toEqual({ kind: 'answer', by: null });
  });

  it('tells the agent not to guess what only the person knows', () => {
    const [prepare] = repliesToolset({
      prepareReply: async () => {
        throw new Error('not prepared here');
      },
    }).tools;
    expect(prepare?.description).toContain('do not guess and do not write it as if you knew');
    expect(prepare?.description).toContain('ask the person one question first');
  });

  it('is refused where no app is on', async () => {
    const test = await makeCore();
    cleanup.push(test.dispose);
    const agent = await test.core.create(draft('Solo'));
    const thread = (await test.core.newConversation(agent.id, null, true)).thread.id;
    await expect(
      test.core.drafts.prepare(
        agent.id,
        thread,
        {
          app: 'Mail',
          to: 'a@x.com',
          subject: 'Hi',
          body: 'Yes',
          about: null,
          replyTo: null,
          source: null,
        },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toThrow('No connected app is on for you');
  });
});

// --------------------------------------------------------------- storage

describe('the storage', () => {
  it('keeps the replies prepared before they said their source', () => {
    const dir = mkdtempSync(join(tmpdir(), 'presence-db-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const db = openDatabase(join(dir, 'old.db'));
    cleanup.push(() => db.close());
    const at = agentsMigrations.findIndex((m) => m.name === 'drafts-say-their-source');
    expect(at).toBeGreaterThan(0);
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations.slice(0, at) }], silent);
    db.prepare(
      `INSERT INTO agents_drafts (id, agent_id, thread_id, item_id, app_id, app, tool, to_addr,
         subject, body, about, reply, source_item_id, state, error, created_at, updated_at, sent_at)
       VALUES ('d1', 'a', 't', NULL, 'app', 'Mail', 'send_mail', 'ana@example.com', 'Re: Hi',
         'Thanks.', NULL, NULL, NULL, 'ready', NULL, 1, 1, NULL)`,
    ).run();
    expect(runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent)).toBe(
      agentsMigrations.length - at,
    );
    expect(new DraftStore(db).get('d1')).toMatchObject({
      to: 'ana@example.com',
      body: 'Thanks.',
      state: 'ready',
      source: null,
    });
  });

  it('migrates forward from a database the old schema built', () => {
    const dir = mkdtempSync(join(tmpdir(), 'presence-db-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const db = openDatabase(join(dir, 'old.db'));
    cleanup.push(() => db.close());
    const old = agentsMigrations.slice(
      0,
      agentsMigrations.findIndex((m) => m.name === 'chief-speaks-first'),
    );
    runMigrations(db, [{ domain: 'agents', migrations: old }], silent);
    db.prepare("INSERT INTO agents_state (key, value) VALUES ('kept', 'yes')").run();
    expect(runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent)).toBe(
      agentsMigrations.length - old.length,
    );
    expect(db.prepare("SELECT value FROM agents_state WHERE key = 'kept'").get()).toEqual({
      value: 'yes',
    });
    for (const table of [
      'agents_greetings',
      'agents_presence_marks',
      'agents_drafts',
      'agents_nudges',
    ]) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });
});
