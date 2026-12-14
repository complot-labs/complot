import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft } from '../../shared/agents';
import type { ProfileId } from '../../shared/browser';
import type { Notification, NotifyRequest } from '../../shared/notify';
import type { Item, PersonRequest } from '../../shared/sessions';
import type { BrowserService } from '../browser/service';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import type { ToolsetDefinition } from '../tools/types';
import { agentsMigrations } from './migrations';
import { Questions } from './questions';
import { AgentStore } from './store';
import { FakeClock, makeCore, results, until } from './testing';

/**
 * An agent's asks (picture 5): one ask for one thing, kept open past the
 * call that asked, answered once, and the answer reaches the agent.
 *
 * The browser here is a stand-in with the real gate's shape: its `navigate`
 * asks the person through the grant's approval handler, keyed by the site,
 * exactly as `BrowserTools.#gateNavigation` does. A demo call `within` a few
 * milliseconds is a coding tool giving up on a call (its own call timeout).
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  delete process.env.COMPLOT_TEST_DEMO_CALLS;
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

interface Rig {
  opened: string[];
  allowedSites: { profile: ProfileId; origin: string }[];
  forgot: ProfileId[];
  notes: (Notification | NotifyRequest)[];
}

/** A browser that is there, with nothing open: enough for an agent to be granted its tools. */
function standInBrowser(rig: Rig): BrowserService {
  return {
    available: true,
    tabs: () => [],
    subscribe: () => () => undefined,
    close: async () => undefined,
    closeProfile: async () => undefined,
    tab: () => null,
    openHeld: async () => {
      throw new Error('not in this test');
    },
    handBack: () => undefined,
    fetchIn: async () => {
      throw new Error('not in this test');
    },
    clearSite: async () => undefined,
    setSignedIn: () => () => undefined,
    allowSite: async (profile, origin) => {
      rig.allowedSites.push({ profile, origin });
    },
    forgetAllowed: (profile) => rig.forgot.push(profile),
  };
}

/** The browser toolset's navigate, reduced to its gate. */
function standInSiteTools(rig: Rig): ToolsetDefinition<unknown> {
  return {
    id: 'browser',
    parseOptions: (raw) => raw,
    tools: [
      {
        name: 'navigate',
        description: 'Opens a page.',
        inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
        run: async (input, context) => {
          const url = new URL(String(input.url));
          const site = url.host.replace(/^www\./, '');
          if (context.requestApproval === null) throw new Error('no way to ask');
          await context.requestApproval(
            {
              title: `Open ${url.host}?`,
              detail: `wants to open ${url.href}`,
              origin: url.origin,
              key: `navigate ${site}`,
              site,
              kind: 'site',
            },
            context.signal,
          );
          rig.opened.push(url.href);
          return `Opened ${url.href}`;
        },
      },
    ],
  };
}

async function setup(options: Parameters<typeof makeCore>[0] = {}) {
  const rig: Rig = { opened: [], allowedSites: [], forgot: [], notes: [] };
  const test = await makeCore({
    browser: standInBrowser(rig),
    notify: {
      notify: async (request) => {
        rig.notes.push(request);
        return true;
      },
    },
    ...options,
  });
  const off = test.hub.register(standInSiteTools(rig));
  cleanup.push(async () => {
    off();
    await test.dispose();
  });
  return { ...test, rig };
}

const requests = (items: readonly Item[]): PersonRequest[] =>
  items.flatMap((i) => (i.kind === 'request' ? [i.request] : []));
const notices = (items: readonly Item[]) =>
  items.flatMap((i) => (i.kind === 'notice' ? [i.notice] : []));
const users = (items: readonly Item[]) => items.flatMap((i) => (i.kind === 'user' ? [i] : []));

const OPEN_TWICE = [
  'call complot-browser.navigate {"url":"https://shop.example/a"} within 150',
  'call complot-browser.navigate {"url":"https://shop.example/a"} within 150',
].join('\n');

describe('an ask waits for the person', () => {
  it('asks once for one site while the calls that ask keep running out of time', async () => {
    const { core, say, items, rig } = await setup({ waitMs: 10_000 });
    const agent = await core.create(draft('Scout'));
    await say(agent.id, OPEN_TWICE);
    const thread = core.require(agent.id).mainThreadId as string;

    // One card, never "Cancelled" by a call that ran out of time; nothing was opened.
    const asked = requests(items(thread));
    expect(asked).toHaveLength(1);
    expect(rig.opened).toEqual([]);
    const approvals = core.questions.list(agent.id);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ kind: 'approval', text: 'Open shop.example?' });
    await until(() => core.questions.get(approvals[0]?.id as string)?.state === 'open');

    // The turn ends with the agent waiting for the person; the ask is a notice, once.
    expect(core.status.get(agent.id)).toMatchObject({
      state: 'waiting',
      questionId: approvals[0]?.id,
    });
    expect(notices(items(thread)).filter((n) => n.code === 'agentQuestion')).toHaveLength(1);
    // One notification for the one ask, saying what it is.
    expect(rig.notes.filter((n) => n.body.includes('Open shop.example?'))).toHaveLength(1);
  });

  it('tells the model plainly to wait when its call cannot wait longer', async () => {
    // The ask's own wait is shorter than the tool's call timeout (45 s against about 60 s).
    const { core, say, items } = await setup({ waitMs: 100 });
    const agent = await core.create(draft('Scout'));
    await say(
      agent.id,
      [
        'call complot-browser.navigate {"url":"https://shop.example/a"} within 3000',
        'call complot-browser.navigate {"url":"https://shop.example/b"} within 3000',
      ].join('\n'),
    );
    const thread = core.require(agent.id).mainThreadId as string;
    const told = results(items(thread));
    expect(told).toHaveLength(2);
    for (const line of told) {
      expect(line).toContain(
        'Waiting for the person: they have not answered "Open shop.example?" yet.',
      );
      expect(line).toContain('Do not call this again');
      expect(line).toContain('will arrive as your next message');
    }
    expect(requests(items(thread))).toHaveLength(1);
    expect(core.questions.list(agent.id)).toHaveLength(1);
  });

  it('wakes the agent with a late Allow, and its next try goes through without asking', async () => {
    const { core, say, items, nextTurn, rig } = await setup({ waitMs: 10_000 });
    const agent = await core.create(draft('Scout'));
    await say(agent.id, OPEN_TWICE);
    const thread = core.require(agent.id).mainThreadId as string;
    const [ask] = core.questions.list(agent.id);
    await until(() => core.questions.get(ask?.id as string)?.state === 'open');

    // The woken agent goes on with the same work: it opens the page again.
    process.env.COMPLOT_TEST_DEMO_CALLS = JSON.stringify({
      'allowed your earlier request':
        'call complot-browser.navigate {"url":"https://shop.example/a"} within 150',
    });
    const woken = nextTurn(thread);
    core.questions.answerApproval(ask?.id as string, 'allow', null);
    await woken;

    expect(rig.opened).toEqual(['https://shop.example/a']);
    expect(requests(items(thread))).toHaveLength(1);
    expect(core.questions.list(agent.id)).toHaveLength(1);
    expect(users(items(thread)).at(-1)).toMatchObject({
      origin: { kind: 'answer', questionId: ask?.id, said: 'Allow' },
    });
    expect(notices(items(thread)).find((n) => n.code === 'agentQuestion')?.text).toBe(
      'Answered · Open shop.example? · Allow',
    );
    expect(core.status.get(agent.id)?.state).not.toBe('waiting');
  });

  it('tells the agent a late Deny, with what the person wrote', async () => {
    const { core, say, items, nextTurn, rig } = await setup({ waitMs: 10_000 });
    const agent = await core.create(draft('Scout'));
    await say(agent.id, OPEN_TWICE);
    const thread = core.require(agent.id).mainThreadId as string;
    const [ask] = core.questions.list(agent.id);
    await until(() => core.questions.get(ask?.id as string)?.state === 'open');

    const woken = nextTurn(thread);
    core.questions.answerApproval(ask?.id as string, 'deny', 'Use the catalogue instead');
    await woken;
    const told = users(items(thread)).at(-1) as { text: string };
    expect(told.text).toContain('said no');
    expect(told.text).toContain('Use the catalogue instead');
    expect(told.text).toContain('one short sentence');
    expect(rig.opened).toEqual([]);
  });

  it('keeps a late "Always allow" as the agent’s rule for that site', async () => {
    const { core, say, nextTurn, rig } = await setup({ waitMs: 10_000 });
    const agent = await core.create(draft('Scout'));
    await say(agent.id, OPEN_TWICE);
    const thread = core.require(agent.id).mainThreadId as string;
    const [ask] = core.questions.list(agent.id);
    expect(ask?.request?.choices.map((c) => c.label)).toEqual([
      'Allow',
      'Always allow shop.example',
      'Deny',
    ]);
    await until(() => core.questions.get(ask?.id as string)?.state === 'open');
    const woken = nextTurn(thread);
    core.questions.answerApproval(ask?.id as string, 'allowForSite', null);
    await woken;
    expect(rig.allowedSites).toEqual([
      { profile: `agent:${agent.id}`, origin: 'https://shop.example' },
    ]);
  });

  it('carries an answer given in time back inside the call', async () => {
    const { core, sessions, say, items, rig } = await setup({ waitMs: 5000 });
    const agent = await core.create(draft('Scout'));
    const off = sessions.subscribe((event) => {
      if (event.type !== 'itemsChanged') return;
      for (const op of event.ops) {
        if (op.op === 'append' || op.item.kind !== 'request') continue;
        if (op.item.request.state !== 'pending') continue;
        const requestId = op.item.request.id;
        setTimeout(() =>
          sessions.answer({
            threadId: event.threadId,
            requestId,
            answer: { choiceId: 'allow', text: null, picks: {} },
          }),
        );
      }
    });
    await say(agent.id, 'call complot-browser.navigate {"url":"https://shop.example/a"}');
    off();
    const thread = core.require(agent.id).mainThreadId as string;
    expect(rig.opened).toEqual(['https://shop.example/a']);
    expect(results(items(thread)).at(-1)).toBe(
      'complot-browser.navigate: Opened https://shop.example/a',
    );
    // No second message: the call carried the answer.
    expect(users(items(thread))).toHaveLength(1);
  });

  it('takes a message sent now as the answer, in words, while the call waits', async () => {
    const { core, sessions, say, items, rig } = await setup({ waitMs: 50_000 });
    const agent = await core.create(draft('Scout'));
    const ended = say(agent.id, 'call complot-browser.navigate {"url":"https://shop.example/a"}');
    await until(() => core.questions.list(agent.id).length === 1);
    const thread = core.require(agent.id).mainThreadId as string;
    const { queuedId } = await sessions.send({
      threadId: thread,
      text: 'Use the other shop',
      attachments: [],
      whenBusy: 'queue',
    });
    await sessions.sendQueued({ threadId: thread, queuedId: queuedId as string });
    await ended;
    // The card settled with what the person said; the call heard it as a no, in the same turn.
    const [ask] = core.questions.list(agent.id);
    expect(ask).toMatchObject({ state: 'answered', answer: 'deny', note: 'Use the other shop' });
    expect(results(items(thread)).at(-1)).toContain('Use the other shop');
    expect(sessions.thread({ id: thread })?.queued).toEqual([]);
    expect(users(items(thread))).toHaveLength(1);
    expect(rig.opened).toEqual([]);
  });

  it('closes the ask when the person stops the work that asked', async () => {
    const { core, sessions, say, items } = await setup({ waitMs: 50_000 });
    const agent = await core.create(draft('Scout'));
    const ended = say(agent.id, 'call complot-browser.navigate {"url":"https://shop.example/a"}');
    await until(() => core.questions.list(agent.id).length === 1);
    const thread = core.require(agent.id).mainThreadId as string;
    await sessions.interrupt({ threadId: thread });
    await ended;
    const [ask] = core.questions.list(agent.id);
    await until(() => core.questions.get(ask?.id as string)?.state === 'cancelled');
    expect(notices(items(thread)).filter((n) => n.code === 'agentQuestion')).toHaveLength(0);
    expect(core.status.get(agent.id)?.state).not.toBe('waiting');
  });

  it('asks again for another site', async () => {
    const { core, say, items } = await setup({ waitMs: 10_000 });
    const agent = await core.create(draft('Scout'));
    await say(
      agent.id,
      [
        'call complot-browser.navigate {"url":"https://shop.example/a"} within 150',
        'call complot-browser.navigate {"url":"https://www.shop.example/b"} within 150',
        'call complot-browser.navigate {"url":"https://other.example/"} within 150',
      ].join('\n'),
    );
    const thread = core.require(agent.id).mainThreadId as string;
    // shop.example and www.shop.example are one site; other.example is another.
    expect(requests(items(thread)).map((r) => r.title)).toEqual([
      'Open shop.example?',
      'Open other.example?',
    ]);
  });

  it('keeps an ask open across a restart, and answering it then still wakes the agent', async () => {
    const first = await setup({ waitMs: 50_000 });
    const agent = await first.core.create(draft('Scout'));
    // The app closes while the call still waits for the person.
    void first.say(agent.id, 'call complot-browser.navigate {"url":"https://shop.example/a"}');
    await until(() => first.core.questions.list(agent.id).length === 1);
    const dir = first.harness.dir;
    const [ask] = first.core.questions.list(agent.id);
    await first.close();
    cleanup.splice(0);

    const again = await setup({ dir, waitMs: 50_000 });
    const thread = again.core.require(agent.id).mainThreadId as string;
    expect(again.core.questions.get(ask?.id as string)?.state).toBe('open');
    // No orphan: the card of the old turn is settled, the ask is one open notice.
    expect(requests(again.items(thread)).every((r) => r.state !== 'pending')).toBe(true);
    expect(notices(again.items(thread)).filter((n) => n.code === 'agentQuestion')).toHaveLength(1);
    const woken = again.nextTurn(thread);
    again.core.questions.answerApproval(ask?.id as string, 'allow', null);
    await woken;
    expect(again.core.questions.get(ask?.id as string)?.state).toBe('answered');
  });
});

describe('one run at a time', () => {
  it('skips a fire while the last run still waits for the person, and says why', async () => {
    const clock = new FakeClock(Date.parse('2026-01-05T14:40:00Z'));
    const { core, sessions, rig } = await setup({ clock, waitMs: 10_000 });
    const agent = await core.create(draft('Scout'));
    const routine = core.createRoutine({
      agentId: agent.id,
      name: 'Watch the shop',
      instruction: 'call complot-browser.navigate {"url":"https://shop.example/a"} within 150',
      schedule: { kind: 'interval', every: 5, unit: 'minutes', from: null, to: null, days: null },
      timeZone: 'UTC',
      target: 'main',
    });
    await clock.advance(5 * 60_000);
    await until(() => core.routines.runs(routine.id, 10)[0]?.outcome === 'completed');
    const [ask] = core.questions.list(agent.id);
    await until(() => core.questions.get(ask?.id as string)?.state === 'open');

    // 14:50: the 14:45 run still waits for the person, so this fire does not start.
    await clock.advance(5 * 60_000);
    await until(() => core.routines.runs(routine.id, 10).length === 2);
    const [skipped] = core.routines.runs(routine.id, 10);
    expect(skipped).toMatchObject({
      outcome: 'skipped',
      heldBy: { reason: 'waiting', since: Date.parse('2026-01-05T14:45:00Z') },
    });
    const shown = core.routineList(agent.id).find((r) => r.id === routine.id);
    expect(shown).toMatchObject({
      lastOutcome: 'skipped',
      lastRunAt: Date.parse('2026-01-05T14:50:00Z'),
      lastHold: { reason: 'waiting', since: Date.parse('2026-01-05T14:45:00Z') },
    });
    // Still one ask: the skipped fire asked nothing.
    expect(core.questions.list(agent.id)).toHaveLength(1);

    // Answered, the next fire runs again.
    const thread = core.require(agent.id).mainThreadId as string;
    core.questions.answerApproval(ask?.id as string, 'allowForSite', null);
    await until(() => rig.allowedSites.length === 1);
    await until(() => sessions.thread({ id: thread })?.state === 'idle');
    await clock.advance(5 * 60_000);
    await until(() => core.routines.runs(routine.id, 10)[0]?.outcome === 'completed');
  });
});

describe('the owner’s data from before', () => {
  it('reads agents, questions and runs kept by the build before asks waited', () => {
    const db = openDatabase(':memory:');
    const at = agentsMigrations.findIndex((m) => m.name === 'asks-spending-holds');
    expect(agentsMigrations[at - 1]?.name).toBe('watches');
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations.slice(0, at) }], silent);
    db.prepare(
      `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id, controls,
         browser_mode, tools, workspace, folders, sort, created_at, updated_at)
       VALUES ('a1', 'Scout', '', 'blue', 'x', '', 'demo', '{}', 'guided', '{}', 'w', '[]', 1, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO agents_questions (id, agent_id, thread_id, text, options, allow_text, state,
         answer, notice_item_id, asked_at, answered_at)
       VALUES ('q1', 'a1', 't1', 'Which color?', '["Blue"]', 0, 'open', NULL, 'n1', 1, NULL)`,
    ).run();
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
    expect(new AgentStore(db).get('a1')?.spending).toBe('ask');
    const questions = new Questions(db, {
      ask: async () => {
        throw new Error('not asked');
      },
      deliver: async () => undefined,
      note: () => 'n',
      lastTurn: () => null,
      emit: () => undefined,
      now: () => 2,
      words: { open: (t) => t, answered: (t) => t, dismissed: (t) => t },
    });
    expect(questions.get('q1')).toMatchObject({
      kind: 'question',
      state: 'open',
      request: null,
      note: null,
    });
  });
});
