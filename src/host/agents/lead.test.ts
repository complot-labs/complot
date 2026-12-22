import { afterEach, describe, expect, it } from 'vitest';
import {
  type AgentDraft,
  type AgentPatch,
  type AgentQuestion,
  type AgentStatus,
  APPROVAL_PASSED,
  type Delegation,
} from '../../shared/agents';
import type { ProfileId } from '../../shared/browser';
import type { Item } from '../../shared/sessions';
import type { BrowserService } from '../browser/service';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import type { ToolsetDefinition } from '../tools/types';
import { makingRefusal, readBack, roleKey } from './chief';
import { DelegationStore } from './delegations';
import { agentsMigrations } from './migrations';
import { Questions } from './questions';
import { type News, Supervisor, WAKES_PER_HOUR } from './supervise';
import { FakeClock, makeCore, results, until } from './testing';

/**
 * The chief of staff's own work: it creates agents (within the person's
 * ceilings, never above its own access), reads them back, follows a task up
 * in the same conversation, is woken once per thing an agent needs, answers a
 * plain question for the person but never an approval, and keeps its open
 * tasks across a restart. Real engine, demo tool, real tool hub.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const START = Date.parse('2026-12-14T09:00:00Z');
const MINUTE = 60_000;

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

const call = (tool: string, args: unknown) => `call complot-agents.${tool} ${JSON.stringify(args)}`;
const patch = (extra: Partial<AgentPatch>): AgentPatch => ({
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
  ...extra,
});
const users = (items: readonly Item[]) => items.flatMap((i) => (i.kind === 'user' ? [i] : []));
const notices = (items: readonly Item[]) =>
  items.flatMap((i) => (i.kind === 'notice' ? [{ id: i.id, ...i.notice }] : []));
const direction = (item: Item) =>
  item.kind === 'user' && item.origin?.kind === 'agent' && item.origin.about?.kind === 'delegation'
    ? item.origin.about.direction
    : null;

/** A browser that is there, with nothing open: enough for an agent to be granted its tools. */
const standInBrowser: BrowserService = {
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
  allowSite: async (_profile: ProfileId, _origin: string) => undefined,
  forgetAllowed: () => undefined,
};

/** The browser's navigate reduced to its gate: opening a site asks the person first. */
const standInSiteTools: ToolsetDefinition<unknown> = {
  id: 'browser',
  parseOptions: (raw) => raw,
  tools: [
    {
      name: 'navigate',
      description: 'Opens a page.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
      run: async (input, context) => {
        const url = new URL(String(input.url));
        if (context.requestApproval === null) throw new Error('no way to ask');
        await context.requestApproval(
          {
            title: `Open ${url.host}?`,
            detail: `wants to open ${url.href}`,
            origin: url.origin,
            key: `navigate ${url.host}`,
            site: url.host,
            kind: 'site',
          },
          context.signal,
        );
        return `Opened ${url.href}`;
      },
    },
  ],
};

/** A chief and two specialists, on a clock the test moves. */
async function team(options: Parameters<typeof makeCore>[0] = {}) {
  const clock = new FakeClock(START);
  const test = await makeCore({ clock, browser: standInBrowser, ...options });
  const off = test.hub.register(standInSiteTools);
  cleanup.push(async () => {
    off();
    await test.dispose();
  });
  const writer = await test.core.create(
    draft('Writer', { role: 'drafts posts', instructions: 'Write plainly.' }),
  );
  const scout = await test.core.create(draft('Scout', { role: 'finds sources' }));
  const chief = await test.core.createPrimary({ providerId: 'demo', controls: {}, name: 'Lead' });
  const thread = (agentId: string) => test.core.require(agentId).mainThreadId as string;
  /** Nothing runs and nothing waits in the queue (a delivered answer ran). */
  const settled = (threadId: string) =>
    until(() => {
      const state = test.sessions.thread({ id: threadId });
      return state?.state !== 'running' && state?.queued.length === 0;
    }, 15_000);
  /** What the chief's last tool call returned. */
  const lastResult = () => results(test.items(thread(chief.id))).at(-1) ?? '';
  return { ...test, clock, writer, scout, chief, thread, settled, lastResult };
}

describe('the chief creates agents', () => {
  it('makes one at once, hands it work in the same turn, and shows it as a card', async () => {
    const { core, say, items, chief, thread, lastResult, settled } = await team();
    await say(chief.id, 'hello');
    await say(
      chief.id,
      [
        call('create_agent', {
          name: 'Researcher',
          role: 'looks things up',
          instructions: 'Find facts and cite the page.',
        }),
        call('assign', { agent: 'Researcher', task: 'Find the opening hours.' }),
      ].join('\n'),
    );
    const made = core.list().find((a) => a.name === 'Researcher');
    expect(made).toMatchObject({
      role: 'looks things up',
      instructions: 'Find facts and cite the page.',
      createdBy: chief.id,
      providerId: 'demo',
    });
    const said = results(items(thread(chief.id)));
    expect(said.at(-2)).toContain('Created Researcher. It exists now and can take work');
    expect(said.at(-1)).toContain('Assigned to Researcher');
    // The person sees one card for it in the chief's conversation, naming it.
    const card = notices(items(thread(chief.id))).filter((n) => n.code === 'agentMade');
    expect(card).toHaveLength(1);
    expect(card[0]?.subject).toEqual({ kind: 'agentMade', id: made?.id });
    expect(card[0]?.text).toBe('New agent: Researcher · looks things up');
    // The task it was handed runs in its own conversation and comes back.
    await until(
      () => /replied|done/.test(core.delegations.list(made?.id as string)[0]?.state ?? ''),
      15_000,
    );
    await settled(thread(chief.id));
    expect(lastResult()).toContain('Assigned to Researcher');
  }, 30_000);

  it('never gives it more access than the chief, and its tool and model unless named', async () => {
    const { core, say, chief, lastResult } = await team();
    await core.update(
      chief.id,
      patch({
        controls: { access: 'edits', model: 'demo-swift' },
        tools: { ...core.require(chief.id).tools, browser: false },
      }),
    );
    await say(chief.id, call('create_agent', { name: 'Ana', role: 'a', instructions: 'A.' }));
    const ana = core.list().find((a) => a.name === 'Ana');
    expect(ana?.controls).toMatchObject({ access: 'edits', model: 'demo-swift' });
    expect(ana?.tools.browser).toBe(false);

    await say(
      chief.id,
      call('create_agent', { name: 'Bo', role: 'b', instructions: 'B.', model: 'Demo Deep' }),
    );
    const bo = core.list().find((a) => a.name === 'Bo');
    expect(bo?.controls).toMatchObject({ access: 'edits', model: 'demo-deep' });

    await say(
      chief.id,
      call('create_agent', { name: 'Cy', role: 'c', instructions: 'C.', model: 'Gigantic' }),
    );
    expect(lastResult()).toContain('Gigantic is not one of this tool’s models'.replace('’', "'"));
    expect(lastResult()).toContain('Demo Deep');
    await say(
      chief.id,
      call('create_agent', { name: 'Cy', role: 'c', instructions: 'C.', tool: 'Elsewhere' }),
    );
    expect(lastResult()).toContain('Elsewhere is not a coding tool an agent can run on here');
    expect(core.list().map((a) => a.name)).not.toContain('Cy');
  }, 30_000);

  it('refuses a second agent of the same name or role, and holds the ceilings', async () => {
    const { core, say, chief, clock, settings, lastResult } = await team();
    settings.teamSize = 4;
    settings.newAgentsPerDay = 1;
    await say(chief.id, call('create_agent', { name: 'writer', role: 'x', instructions: '' }));
    expect(lastResult()).toContain('There is already an agent called Writer');
    await say(
      chief.id,
      call('create_agent', { name: 'Penna', role: 'Drafts the posts.', instructions: '' }),
    );
    expect(lastResult()).toContain('Writer already does that');

    await say(chief.id, call('create_agent', { name: 'Ana', role: 'a', instructions: '' }));
    expect(lastResult()).toContain('Created Ana');
    // The day's ceiling: one a day here.
    await say(chief.id, call('create_agent', { name: 'Bo', role: 'b', instructions: '' }));
    expect(lastResult()).toContain('You created 1 agents in the last day');
    clock.sleep(24 * 60 * MINUTE + MINUTE);
    await say(chief.id, call('create_agent', { name: 'Bo', role: 'b', instructions: '' }));
    expect(lastResult()).toContain('Created Bo');
    // The team's ceiling: Writer, Scout, Ana and Bo are four.
    clock.sleep(24 * 60 * MINUTE + MINUTE);
    await say(chief.id, call('create_agent', { name: 'Cy', role: 'c', instructions: '' }));
    expect(lastResult()).toContain('Your team already has 4 agents');
    expect(
      core
        .list()
        .map((a) => a.name)
        .sort(),
    ).toEqual(['Ana', 'Bo', 'Lead', 'Scout', 'Writer']);
  }, 30_000);

  it('asks first when the person says so, except where its permission asks nothing', async () => {
    const { core, say, hub, chief, settings, thread } = await team({
      settings: { chiefCreates: 'ask' },
    });
    const toolsOf = () => hub.tools(`thread:${thread(chief.id)}`).map((t) => t.name);
    await say(chief.id, 'hello');
    expect(toolsOf()).toContain('propose_agent');
    expect(toolsOf()).not.toContain('create_agent');

    // Its permission asks nothing: it creates without asking, whatever the setting says.
    await core.update(chief.id, patch({ controls: { access: 'never-ask' } }));
    await say(chief.id, 'hello');
    expect(toolsOf()).toContain('create_agent');
    expect(toolsOf()).not.toContain('propose_agent');
    await say(chief.id, call('create_agent', { name: 'Ana', role: 'a', instructions: 'A.' }));
    expect(core.list().map((a) => a.name)).toContain('Ana');
    expect(core.proposals.list(chief.id)).toEqual([]);
    expect(settings.chiefCreates).toBe('ask');
  }, 30_000);
});

describe('the chief reads its agents back', () => {
  it('pages an agent’s conversation newest first, bounded, without secrets', async () => {
    const { core, say, hub, chief, writer, thread, lastResult } = await team();
    for (let i = 1; i <= 5; i++) await say(writer.id, `Note number ${i}.`);
    await say(writer.id, 'tools');
    await say(writer.id, 'My password: hunter2-not-real');

    await say(chief.id, call('read_agent', { agent: 'Writer' }));
    const first = lastResult();
    expect(first).toContain('Writer (drafts posts), now free.');
    expect(first).toContain('page 1 of 2');
    expect(first).toMatch(/\[\d{4}-\d\d-\d\dT\d\d:\d\d, the person\]/);
    expect(first).toContain('(hidden: it looks like a secret)');
    expect(first).not.toContain('hunter2');
    expect(first).toContain('Steps: ');
    expect(first).toContain('Answered: ');
    expect(first).toContain('Note number 5.');
    expect(first).not.toContain('Note number 1.');
    expect(first).toContain('Older turns: read_agent with page 2.');
    // Newest first.
    expect(first.indexOf('hidden')).toBeLessThan(first.indexOf('Note number 5.'));

    await say(chief.id, call('read_agent', { agent: 'Writer', page: 2 }));
    expect(lastResult()).toContain('Note number 1.');
    expect(lastResult()).not.toContain('Older turns');

    // Scoped: only the chief reads, and only the others.
    await say(chief.id, call('read_agent', { agent: 'Lead' }));
    expect(lastResult()).toContain('That is you');
    await say(chief.id, call('read_agent', { agent: 'Nobody' }));
    expect(lastResult()).toContain('There is no agent called Nobody');
    expect(hub.tools(`thread:${thread(writer.id)}`).map((t) => t.name)).not.toContain('read_agent');
    expect(core.require(writer.id).primary).toBe(false);
  }, 30_000);

  it('keeps each page small', () => {
    const items: Item[] = [];
    for (let turn = 0; turn < 30; turn++) {
      const turnId = `t${turn}`;
      items.push({
        id: `u${turn}`,
        threadId: 'th',
        turnId,
        seq: turn * 3,
        at: START + turn,
        kind: 'user',
        text: 'x'.repeat(5000),
        attachments: [],
      } as unknown as Item);
      items.push({
        id: `a${turn}`,
        threadId: 'th',
        turnId,
        seq: turn * 3 + 1,
        at: START + turn,
        kind: 'text',
        text: 'y'.repeat(5000),
      } as unknown as Item);
    }
    const page = readBack({
      agent: { name: 'Writer', role: '' },
      state: 'free',
      items,
      page: 1,
      chiefId: 'c',
      name: () => 'someone',
      questions: [],
      lastFailure: null,
      others: 0,
      secret: () => false,
    });
    expect(page.length).toBeLessThan(5000);
    expect(page).toContain('page 1 of 8');
  });
});

describe('the chief follows up', () => {
  it('continues the task in the same conversation, on the same card', async () => {
    const { core, say, items, chief, writer, thread, settled, lastResult } = await team();
    await say(chief.id, call('assign', { agent: 'Writer', task: 'Draft the launch note.' }));
    const first = core.delegations.list(writer.id)[0] as Delegation;
    await until(() => core.delegations.get(first.id)?.state === 'done', 15_000);
    // The answer told it how to ask for more.
    const answer = users(items(thread(chief.id))).find((u) => direction(u) === 'answer');
    expect(answer?.text).toContain('call assign again with follow_up: true');

    await say(
      chief.id,
      call('assign', { agent: 'Writer', task: 'Add the date to it.', follow_up: true }),
    );
    const second = core.delegations.list(writer.id).find((d) => d.id !== first.id) as Delegation;
    expect(second.parentId).toBe(first.id);
    expect(second.toThreadId).toBe(first.toThreadId);
    expect(second.fromItemId).toBe(first.fromItemId);
    // Both tasks went to the one conversation the agent keeps.
    const tasks = users(items(thread(writer.id))).filter((u) => direction(u) === 'task');
    expect(tasks.map((u) => (u.origin as { said: string }).said)).toEqual([
      'Draft the launch note.',
      'Add the date to it.',
    ]);
    // One event in the chief's conversation for the task and its follow-up.
    expect(notices(items(thread(chief.id))).filter((n) => n.code === 'delegation')).toHaveLength(1);
    await until(() => core.delegations.get(second.id)?.state === 'done', 15_000);
    const answers = users(items(thread(chief.id))).filter((u) => direction(u) === 'answer');
    expect(answers).toHaveLength(2);
    await settled(thread(chief.id));
    await say(chief.id, call('delegations', {}));
    expect(lastResult()).toContain(
      `[${first.id}] Writer: done (1 follow-up) — Draft the launch note.`,
    );

    // A follow-up with nothing to follow is a task of its own.
    await say(
      chief.id,
      call('assign', { agent: 'Scout', task: 'Find a source.', follow_up: true }),
    );
    expect(
      core.delegations.list(core.list().find((a) => a.name === 'Scout')?.id as string)[0]?.parentId,
    ).toBeNull();
  }, 45_000);
});

describe('the chief announces its team’s work', () => {
  it('reads a task’s answer through the chief: the agent is not left unread', async () => {
    const { core, say, chief, writer, thread, events, sessions } = await team();
    await say(chief.id, call('assign', { agent: 'Writer', task: 'Draft the launch note.' }));
    const task = core.delegations.list(writer.id)[0] as Delegation;
    await until(() => core.delegations.get(task.id)?.state === 'done', 15_000);
    // No "done" for the person from the agent itself: the chief's card holds the answer.
    const said = events
      .filter((e) => e.event === 'statusChanged')
      .map((e) => e.payload as AgentStatus)
      .filter((s) => s.agentId === writer.id);
    expect(said.map((s) => s.state)).not.toContain('doneUnread');
    expect(sessions.thread({ id: thread(writer.id) })?.unread).toBe(false);

    // The person's own message to the agent is the person's: its answer is unread as ever.
    await say(writer.id, 'Thanks, one more thing.');
    expect(sessions.thread({ id: thread(writer.id) })?.unread).toBe(true);
    expect(core.status.get(writer.id)?.state).toBe('doneUnread');
  }, 45_000);

  it('leaves nothing unread when the chief says nothing on its team’s news', async () => {
    // The chief only looks at the team when the answer is back: the card says the rest.
    process.env.COMPLOT_TEST_DEMO_CALLS = JSON.stringify({
      'answered the task you assigned': 'call complot-agents.team_status {}',
    });
    try {
      const { core, say, chief, writer, thread, sessions, settled } = await team();
      await say(chief.id, 'hello');
      await sessions.updateThread({
        id: thread(chief.id),
        title: null,
        controls: null,
        cwd: null,
        archived: null,
        unread: false,
      });
      await say(chief.id, call('assign', { agent: 'Writer', task: 'Draft the launch note.' }));
      await sessions.updateThread({
        id: thread(chief.id),
        title: null,
        controls: null,
        cwd: null,
        archived: null,
        unread: false,
      });
      const task = core.delegations.list(writer.id)[0] as Delegation;
      await until(() => core.delegations.get(task.id)?.state === 'done', 15_000);
      await settled(thread(chief.id));
      // Its turn on the answer said nothing of its own: no stale words to read, no toast.
      expect(sessions.thread({ id: thread(chief.id) })?.unread).toBe(false);
      expect(core.status.get(chief.id)?.state).not.toBe('doneUnread');
    } finally {
      delete process.env.COMPLOT_TEST_DEMO_CALLS;
    }
  }, 45_000);

  it('a failed task marks its agent and counts once, until it is given out again', async () => {
    const { core, say, chief, writer, scout, thread, settled } = await team();
    const failures = () => core.attention().items.filter((item) => item.kind === 'failed');
    await say(chief.id, call('assign', { agent: 'Writer', task: 'fail on purpose' }));
    const task = core.delegations.list(writer.id)[0] as Delegation;
    await until(() => core.delegations.get(task.id)?.state === 'failed', 15_000);
    await settled(thread(writer.id));
    // The chief's card says it and so does the agent it happened to; what waits counts it once.
    expect(core.status.get(writer.id)).toMatchObject({ state: 'failed', failed: true });
    expect(failures()).toMatchObject([{ agentId: writer.id, threadId: thread(writer.id) }]);
    // What the chief itself reads of the person's list holds no failure: its task told it.
    expect(core.attentionItems().some((item) => item.kind === 'failed')).toBe(false);
    // Given out again, to anyone: the first failure is nobody's to answer for any more.
    await settled(thread(chief.id));
    await core.taskAgain(task.id, scout.id);
    expect(core.status.get(writer.id)?.state).not.toBe('failed');
    expect(failures().some((item) => item.agentId === writer.id)).toBe(false);
  }, 45_000);
});

describe('what needs the person', () => {
  it('an ask the person wrote past is no longer waited on: needs-you clears', async () => {
    const { core, say, clock, chief, thread, settled } = await team({ waitMs: 30 });
    await say(
      chief.id,
      'call complot-person.ask {"question":"Which work first?","options":["Code","Research"]}',
    );
    await until(() => core.questions.pending(chief.id).length === 1);
    await clock.advance(100);
    await settled(thread(chief.id));
    const asked = core.questions.pending(chief.id)[0];
    // Its call gave up waiting and the turn ended: the ask stands as an open card.
    await until(() => core.questions.get(asked?.id as string)?.state === 'open');
    expect(core.status.get(chief.id)?.state).toBe('waiting');
    // The person writes in the field instead of answering the card: the work moved on.
    await say(chief.id, 'Make me a researcher instead.');
    await settled(thread(chief.id));
    expect(core.questions.get(asked?.id as string)?.state).toBe('cancelled');
    expect(core.questions.pending(chief.id)).toHaveLength(0);
    expect(core.status.get(chief.id)?.state).not.toBe('waiting');
  }, 30_000);

  it('says what an agent on the chief’s task asks with the chief on its target', async () => {
    const sent: unknown[] = [];
    const notify = {
      notify: async (request: unknown) => {
        sent.push(request);
        return true;
      },
    };
    const { core, say, chief, writer } = await team({ waitMs: 30, notify });
    await say(
      chief.id,
      call('assign', {
        agent: 'Writer',
        task: 'call complot-person.ask {"question":"Which tone?","options":["Warm","Dry"]}',
      }),
    );
    await until(() => core.questions.pending(writer.id).length === 1);
    await until(() => sent.length > 0);
    // Its card in the chief's conversation says it: on screen there, no toast is needed.
    expect(sent.at(-1)).toMatchObject({
      kind: 'needsYou',
      target: { kind: 'agent', agentId: writer.id, chiefId: chief.id },
    });
    expect(core.chiefOfThread(core.delegations.list(writer.id)[0]?.toThreadId ?? '')).toBe(
      chief.id,
    );
  }, 30_000);

  it('an answer through the card is not taken for writing past it', async () => {
    const { core, say, clock, chief, thread, settled } = await team({ waitMs: 30 });
    await say(chief.id, 'call complot-person.ask {"question":"Which work first?"}');
    await until(() => core.questions.pending(chief.id).length === 1);
    await clock.advance(100);
    await settled(thread(chief.id));
    const asked = core.questions.pending(chief.id)[0] as AgentQuestion;
    core.questions.answer(asked.id, 'Research');
    await settled(thread(chief.id));
    expect(core.questions.get(asked.id)?.state).toBe('answered');
    expect(core.status.get(chief.id)?.state).not.toBe('waiting');
  }, 30_000);
});

describe('the chief supervises', () => {
  it('is woken once per thing an agent needs; a finished, failed or limited task once', async () => {
    const { core, say, items, chief, writer, thread, settled } = await team();
    await say(chief.id, call('assign', { agent: 'Writer', task: 'Draft the launch note.' }));
    await say(chief.id, call('assign', { agent: 'Scout', task: 'fail on purpose' }));
    await until(() => core.delegations.list(null).filter((d) => d.endedAt !== null).length === 2);
    await settled(thread(chief.id));
    await say(chief.id, call('assign', { agent: 'Writer', task: 'limit reached' }));
    await until(() => core.delegations.list(null).filter((d) => d.endedAt !== null).length === 3);
    await settled(thread(chief.id));
    const woken = users(items(thread(chief.id))).filter((u) => direction(u) !== null);
    expect(woken.map(direction).sort()).toEqual(['answer', 'answer', 'failure']);
    expect(core.status.get(writer.id)?.state).toBe('limited');
  }, 30_000);

  it('hears of a question after three minutes, once; answers it for the person', async () => {
    const { core, say, items, clock, chief, writer, thread, settled, lastResult } = await team({
      waitMs: 30,
    });
    await say(
      chief.id,
      call('assign', {
        agent: 'Writer',
        task: 'call complot-person.ask {"question":"Which tone?","options":["Warm","Dry"]}',
      }),
    );
    const task = core.delegations.list(writer.id)[0] as Delegation;
    await until(() => core.questions.pending(writer.id).length === 1);
    await settled(thread(writer.id));
    // Its turn ended on the question: the task waits, it is not answered.
    expect(core.delegations.get(task.id)?.state).toBe('working');
    await say(chief.id, call('delegations', {}));
    expect(lastResult()).toContain('Writer: waiting for the person');
    const before = users(items(thread(chief.id))).length;

    await clock.advance(2 * MINUTE);
    expect(users(items(thread(chief.id)))).toHaveLength(before);
    await clock.advance(MINUTE + 25_000);
    await until(() => users(items(thread(chief.id))).length === before + 1);
    await settled(thread(chief.id));
    const wake = users(items(thread(chief.id))).at(-1);
    expect(direction(wake as Item)).toBe('news');
    expect(wake?.text).toContain('News from your team');
    expect(wake?.text).toContain('give it with answer_question');
    // The person reads who needs them; the question itself is on the task's card right there.
    expect(wake?.origin).toMatchObject({ said: 'Writer waits for your answer' });
    // Its state changing again wakes nothing more.
    core.status.update(writer.id);
    await clock.advance(10 * MINUTE);
    await settled(thread(chief.id));
    expect(users(items(thread(chief.id))).filter((u) => direction(u) === 'news')).toHaveLength(1);

    // The chief answers the plain question for the person; the agent goes on and answers the task.
    await say(chief.id, call('answer_question', { agent: 'Writer', answer: 'Warm' }));
    expect(lastResult()).toContain("Answered Writer's question");
    const question = core.questions.list(writer.id)[0];
    expect(question).toMatchObject({ state: 'answered', answer: 'Warm', answeredBy: chief.id });
    const kept = notices(items(thread(writer.id))).filter((n) => n.code === 'agentQuestion');
    expect(kept.at(-1)?.text).toBe('Lead answered · Which tone? · Warm');
    await until(() => core.delegations.get(task.id)?.state !== 'working', 15_000);
    expect(core.delegations.get(task.id)?.state).toMatch(/replied|done/);
    const carried = users(items(thread(writer.id))).at(-1);
    expect(carried?.text).toContain('Lead (who leads the agents here) answered what you asked');
  }, 45_000);

  it('answers a question its agent still waits on in its call, and says who answered', async () => {
    const { core, say, items, chief, writer, thread, settled } = await team({ waitMs: 20_000 });
    void say(
      chief.id,
      call('assign', {
        agent: 'Writer',
        task: 'call complot-person.ask {"question":"Which tone?","options":["Warm","Dry"]}',
      }),
    );
    await until(() => core.questions.pending(writer.id).length === 1, 15_000);
    await settled(thread(chief.id));
    await say(chief.id, call('answer_question', { agent: 'Writer', answer: 'Warm' }));
    await settled(thread(writer.id));
    // The agent reads who answered, never that the person did.
    const said = results(items(thread(writer.id)));
    expect(said.some((text) => text.includes('Lead (who leads the agents here) answered'))).toBe(
      true,
    );
    expect(said.some((text) => text.startsWith('The person answered'))).toBe(false);
    // The person reads it in the agent's conversation: the question, the answer, who gave it.
    const kept = notices(items(thread(writer.id))).filter((n) => n.code === 'agentQuestion');
    expect(kept.map((n) => n.text)).toEqual(['Lead answered · Which tone? · Warm']);
    expect(core.questions.list(writer.id)[0]).toMatchObject({ answeredBy: chief.id });
  }, 45_000);

  it('makes events close together one wake', async () => {
    const { core, say, items, clock, chief, writer, scout, thread, settled } = await team({
      waitMs: 30,
    });
    const ask = (question: string) => `call complot-person.ask {"question":"${question}"}`;
    await say(chief.id, call('assign', { agent: 'Writer', task: ask('Which tone?') }));
    await say(chief.id, call('assign', { agent: 'Scout', task: ask('Which sources?') }));
    await until(
      () =>
        core.questions.pending(writer.id).length + core.questions.pending(scout.id).length === 2,
    );
    await settled(thread(chief.id));
    await clock.advance(3 * MINUTE + 25_000);
    await until(() => users(items(thread(chief.id))).some((u) => direction(u) === 'news'));
    await settled(thread(chief.id));
    const news = users(items(thread(chief.id))).filter((u) => direction(u) === 'news');
    expect(news).toHaveLength(1);
    expect(news[0]?.text).toContain('Writer is waiting');
    expect(news[0]?.text).toContain('Scout is waiting');
  }, 30_000);

  it('never gives an approval: it tells the person instead', async () => {
    const { core, say, items, clock, chief, writer, thread, settled, lastResult } = await team({
      waitMs: 30,
    });
    await say(
      chief.id,
      call('assign', {
        agent: 'Writer',
        task: 'call complot-browser.navigate {"url":"https://shop.example/a"} within 150',
      }),
    );
    await until(() => core.questions.pending(writer.id).length === 1, 10_000);
    const approval = core.questions.pending(writer.id)[0];
    expect(approval?.kind).toBe('approval');
    await settled(thread(writer.id));
    await say(chief.id, call('answer_question', { agent: 'Writer', answer: 'allow' }));
    expect(lastResult()).toContain(APPROVAL_PASSED);
    // Passing it on is what the chief should do: the step did not fail.
    const passed = items(thread(chief.id))
      .filter((item) => item.kind === 'tool')
      .at(-1);
    expect(passed?.kind === 'tool' && passed.tool.status).toBe('done');
    expect(() =>
      core.questions.answer(approval?.id as string, 'allow', { id: chief.id, name: 'Lead' }),
    ).toThrow('the person’s to answer');
    expect(core.questions.get(approval?.id as string)?.state).not.toBe('answered');

    await clock.advance(3 * MINUTE + 25_000);
    await until(() => users(items(thread(chief.id))).some((u) => direction(u) === 'news'));
    const wake = users(items(thread(chief.id))).find((u) => direction(u) === 'news');
    expect(wake?.text).toContain('never allow anything for them');
    expect(wake?.origin).toMatchObject({
      said: 'Writer waits for your review',
    });
    await settled(thread(chief.id));
  }, 30_000);

  it('holds a ceiling per hour', async () => {
    const clock = new FakeClock(START);
    const woke: number[] = [];
    const skipped: number[] = [];
    const supervisor = new Supervisor({
      clock,
      stillTrue: () => true,
      busy: () => false,
      wake: (_threadId, news) => woke.push(news.length),
      skipped: (_threadId, news) => skipped.push(news.length),
    });
    const news = (n: number): News => ({
      kind: 'question',
      key: `q${n}`,
      delegationId: `d${n}`,
      agentId: 'a',
      agentName: 'Writer',
      threadId: 'chief',
      subject: 'Which?',
      options: [],
      resetsAt: null,
    });
    for (let n = 0; n < 8; n++) {
      supervisor.expect(news(n), clock.now());
      // The same event again wakes nothing.
      supervisor.expect(news(n), clock.now());
      await clock.advance(5 * MINUTE);
    }
    expect(woke).toEqual(Array(WAKES_PER_HOUR).fill(1));
    expect(skipped).toEqual([1, 1]);
    // An hour later, it may be woken again.
    await clock.advance(60 * MINUTE);
    supervisor.expect(news(9), clock.now());
    await clock.advance(MINUTE);
    expect(woke).toHaveLength(WAKES_PER_HOUR + 1);
    supervisor.stop();
  });

  it('gathers for 20 seconds unless told otherwise', async () => {
    const clock = new FakeClock(START);
    const woke: number[] = [];
    const host = (waits?: { beforeWake: number; gather: number }) =>
      new Supervisor({
        clock,
        ...(waits === undefined ? {} : { waits }),
        stillTrue: () => true,
        busy: () => false,
        wake: (_threadId, news) => woke.push(news.length),
        skipped: () => undefined,
      });
    const news = (key: string): News => ({
      kind: 'limit',
      key,
      delegationId: key,
      agentId: 'a',
      agentName: 'Writer',
      threadId: 'chief',
      subject: null,
      options: [],
      resetsAt: null,
    });
    const usual = host();
    usual.expect(news('a'), clock.now());
    await clock.advance(19_000);
    expect(woke).toEqual([]);
    await clock.advance(1_000);
    expect(woke).toEqual([1]);
    const short = host({ beforeWake: 2_000, gather: 500 });
    short.expect(news('b'), clock.now());
    await clock.advance(500);
    expect(woke).toEqual([1, 1]);
    usual.stop();
    short.stop();
  });
});

describe('open tasks across a restart', () => {
  it('picks a running task up again, and its answer still arrives', async () => {
    const clock = new FakeClock(START);
    const first = await makeCore({ clock });
    const writer = await first.core.create(draft('Writer', { role: 'drafts posts' }));
    const chief = await first.core.createPrimary({
      providerId: 'demo',
      controls: {},
      name: 'Lead',
    });
    await first.say(chief.id, call('assign', { agent: 'Writer', task: 'slow' }));
    const task = first.core.delegations.list(writer.id)[0] as Delegation;
    await until(() => first.core.delegations.get(task.id)?.state === 'working');
    await first.close();

    const second = await makeCore({ clock, dir: first.harness.dir });
    cleanup.push(second.dispose);
    const writerThread = second.core.require(writer.id).mainThreadId as string;
    await until(() => second.core.delegations.get(task.id)?.state !== 'working', 15_000);
    expect(second.core.delegations.get(task.id)?.state).toMatch(/replied|done/);
    const resumed = users(second.items(writerThread)).at(-1);
    expect(resumed?.text).toContain('Complot restarted while you were on this task');
    expect(direction(resumed as Item)).toBe('task');
    const chiefThread = second.core.require(chief.id).mainThreadId as string;
    await until(() => users(second.items(chiefThread)).some((u) => direction(u) === 'answer'));
  }, 45_000);

  it('keeps a task that waits on a question open, and answering it then ends the task', async () => {
    const clock = new FakeClock(START);
    const first = await makeCore({ clock, waitMs: 30 });
    const writer = await first.core.create(draft('Writer', { role: 'drafts posts' }));
    const chief = await first.core.createPrimary({
      providerId: 'demo',
      controls: {},
      name: 'Lead',
    });
    await first.say(
      chief.id,
      call('assign', {
        agent: 'Writer',
        task: 'call complot-person.ask {"question":"Which tone?"}',
      }),
    );
    const task = first.core.delegations.list(writer.id)[0] as Delegation;
    await until(() => first.core.questions.pending(writer.id).length === 1);
    const writerThread = first.core.require(writer.id).mainThreadId as string;
    await until(() => first.sessions.thread({ id: writerThread })?.state === 'idle');
    await first.close();

    const second = await makeCore({ clock, dir: first.harness.dir, waitMs: 30 });
    cleanup.push(second.dispose);
    // Open still, and nothing sent again: the agent waits on the person, not on a new turn.
    expect(second.core.delegations.get(task.id)?.state).toBe('working');
    const tasks = () => users(second.items(writerThread)).filter((u) => direction(u) === 'task');
    expect(tasks()).toHaveLength(1);
    const question = second.core.questions.pending(writer.id)[0];
    second.core.questions.answer(question?.id as string, 'Dry');
    await until(() => second.core.delegations.get(task.id)?.state !== 'working', 15_000);
    expect(second.core.delegations.get(task.id)?.state).toMatch(/replied|done/);
    expect(tasks()).toHaveLength(1);
  }, 45_000);
});

describe('the rules, as functions', () => {
  it('compares roles without their articles and punctuation', () => {
    expect(roleKey('The researcher.')).toBe(roleKey('researcher'));
    expect(roleKey('Un investigador')).toBe(roleKey('investigador'));
    const agents = [
      { id: 'c', name: 'Lead', role: 'Leads', createdBy: null, createdAt: 0 },
      { id: 'w', name: 'Writer', role: 'drafts posts', createdBy: null, createdAt: 0 },
    ];
    const base = { chiefId: 'c', agents, now: 0, perDay: 5, teamSize: 12 };
    expect(makingRefusal({ ...base, name: 'Ana', role: 'Leads' })).toBeNull();
    expect(makingRefusal({ ...base, name: 'Ana', role: 'Drafts posts!' })?.code).toBe('role');
    expect(makingRefusal({ ...base, name: ' WRITER ', role: 'x' })?.code).toBe('name');
    expect(makingRefusal({ ...base, name: 'Ana', role: 'x', teamSize: 1 })?.code).toBe('teamSize');
  });

  it('reads tasks and questions kept by the build before follow-ups', () => {
    const db = openDatabase(':memory:');
    const at = agentsMigrations.findIndex((m) => m.name === 'chief-follow-ups');
    expect(at).toBeGreaterThan(0);
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations.slice(0, at) }], silent);
    for (const [id, name] of [
      ['c', 'Lead'],
      ['w', 'Writer'],
    ]) {
      db.prepare(
        `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id,
           controls, browser_mode, tools, workspace, folders, sort, created_at, updated_at)
         VALUES (?, ?, '', 'blue', 'x', '', 'demo', '{}', 'guided', '{}', 'w', '[]', 1, 1, 1)`,
      ).run(id as string, name as string);
    }
    db.prepare(
      `INSERT INTO agents_delegations (id, from_agent_id, to_agent_id, task, task_key, depth, state,
         from_thread_id, from_item_id, to_thread_id, to_item_id, to_turn_id, reply, error, resets_at,
         created_at, updated_at, ended_at, to_name)
       VALUES ('d1', 'c', 'w', 'Draft.', 'draft', 1, 'replied', 'tc', 'n1', 'tw', 'n2', 'u1',
         'Done.', NULL, NULL, 1, 2, 2, 'Writer')`,
    ).run();
    db.prepare(
      `INSERT INTO agents_questions (id, agent_id, thread_id, text, options, allow_text, state,
         answer, notice_item_id, asked_at, answered_at)
       VALUES ('q1', 'w', 'tw', 'Which tone?', '[]', 1, 'answered', 'Warm', 'n3', 1, 2)`,
    ).run();
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
    const delegations = new DelegationStore(db);
    expect(delegations.get('d1')).toMatchObject({ state: 'replied', parentId: null });
    expect(delegations.chain('d1').map((d) => d.id)).toEqual(['d1']);
    expect(delegations.lastTaken('c', 'w')?.id).toBe('d1');
    const questions = new Questions(db, {
      ask: async () => {
        throw new Error('not asked');
      },
      deliver: async () => undefined,
      note: () => 'n',
      lastTurn: () => null,
      emit: () => undefined,
      now: () => 3,
      words: { open: (t) => t, answered: (t) => t, dismissed: (t) => t },
    });
    expect(questions.get('q1')).toMatchObject({ state: 'answered', answeredBy: null });
  });
});
