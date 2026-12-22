import { afterEach, describe, expect, it } from 'vitest';
import type { AgentAbility, AgentDraft, AgentStatus } from '../../shared/agents';
import type { Item, ProviderStatus } from '../../shared/sessions';
import { STDIO_APP } from '../tools/testing';
import { abilitiesOf } from './status';
import { agentStrings } from './strings';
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

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const texts = (items: readonly Item[]) =>
  items.filter((i) => i.kind === 'text').map((i) => (i as { text: string }).text);
const notices = (items: readonly Item[]) =>
  items.flatMap((i) => (i.kind === 'notice' ? [i.notice] : []));

describe('agents', () => {
  it('gives an agent made without a color one no other agent wears', async () => {
    const { core } = await setup();
    const first = await core.create(draft('First', { color: 'orange' }));
    const second = await core.create(draft('Second', { color: 'red' }));
    const made = await core.create(draft('Made'));
    expect([first.color, second.color]).not.toContain(made.color);
  });

  it('starts safe: the tool’s ask-first access, guided browsing, its own workspace', async () => {
    const { core, harness } = await setup();
    const agent = await core.create(draft('Planner'));
    expect(agent.controls.access).toBe('ask');
    expect(agent.browserMode).toBe('guided');
    expect(agent.tools).toEqual({
      browser: true,
      memory: true,
      routines: true,
      agents: true,
      apps: true,
    });
    expect(agent.workspace.startsWith(harness.dir)).toBe(true);
    // Asking for wider access is kept: the person chose it.
    const wide = await core.create(draft('Wide', { controls: { access: 'never-ask' } }));
    expect(wide.controls.access).toBe('never-ask');
  });

  it('remembers in one conversation and knows it in the next', async () => {
    const { core, say, items } = await setup();
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'call complot-memory.remember {"text":"The deploy word is kiwi."}');
    const first = core.require(agent.id).mainThreadId as string;
    // No id for the model to quote back at the person; recall gives ids to forget by.
    expect(results(items(first)).at(-1)).toBe('complot-memory.remember: Remembered.');
    const remembered = notices(items(first)).find((n) => n.code === 'agentRemembered');
    expect(remembered?.text).toBe('Remembered: The deploy word is kiwi.');
    const [fact] = core.memories.list(agent.id, null, 10, 0).memories;
    expect(fact).toMatchObject({ origin: 'agent', kind: 'fact', threadId: first });
    expect(remembered?.subject).toEqual({ kind: 'memory', id: fact?.id });

    // A new main conversation: the fact is in the session's instructions and recall finds it.
    await core.newConversation(agent.id, null, true);
    await say(agent.id, 'whoami');
    const second = core.require(agent.id).mainThreadId as string;
    expect(second).not.toBe(first);
    const told = texts(items(second)).join('\n');
    expect(told).toContain('You are Planner');
    expect(told).toContain('- (fact) The deploy word is kiwi.');
    await say(agent.id, 'call complot-memory.recall {"query":"deploy"}');
    expect(results(items(second)).at(-1)).toContain('(fact) The deploy word is kiwi.');

    // The person undoes it: the fact goes and its notice says so.
    core.undoRemember(fact?.id as string);
    expect(core.memories.count(agent.id)).toBe(0);
    const undone = notices(items(first)).find((n) => n.code === 'agentRemembered');
    expect(undone?.text).toBe('Forgot: The deploy word is kiwi.');
  });

  it('never remembers what looks like a secret', async () => {
    const { core, say, items } = await setup();
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'call complot-memory.remember {"text":"password: hunter2"}');
    const thread = core.require(agent.id).mainThreadId as string;
    expect(results(items(thread)).at(-1)).toContain('looks like a secret');
    expect(core.memories.count(agent.id)).toBe(0);
  });

  it('keeps a question open past the asking call and delivers the answer as the next message', async () => {
    const { core, say, items, nextTurn } = await setup({ waitMs: 50 });
    const agent = await core.create(draft('Planner'));
    await say(
      agent.id,
      'call complot-person.ask {"question":"Which color?","options":["Blue","Gray"]}',
    );
    const thread = core.require(agent.id).mainThreadId as string;
    expect(results(items(thread)).at(-1)).toContain('has not answered yet');
    await until(() => core.questions.list(agent.id)[0]?.state === 'open');
    const [question] = core.questions.list(agent.id);
    expect(notices(items(thread)).at(-1)).toMatchObject({
      code: 'agentQuestion',
      subject: { kind: 'question', id: question?.id },
    });
    expect(core.status.get(agent.id)).toMatchObject({
      state: 'waiting',
      waitingFor: 'answer',
      questionId: question?.id,
    });

    const delivered = nextTurn(thread);
    core.questions.answer(question?.id as string, 'Blue');
    await delivered;
    const user = items(thread)
      .filter((i) => i.kind === 'user')
      .at(-1);
    expect(user).toMatchObject({
      origin: { kind: 'answer', questionId: question?.id, said: 'Blue' },
    });
    expect((user as { text: string }).text).toContain('"Which color?"): Blue');
    expect(core.questions.get(question?.id as string)?.state).toBe('answered');
    expect(notices(items(thread)).find((n) => n.code === 'agentQuestion')?.text).toBe(
      'Answered · Which color? · Blue',
    );
    expect(core.status.get(agent.id)?.state).not.toBe('waiting');
  });

  it('carries an answer back inside the call when the person answers in time', async () => {
    const { core, sessions, say, items } = await setup({ waitMs: 5000 });
    const agent = await core.create(draft('Planner'));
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
            answer: { choiceId: null, text: null, picks: { answer: ['o1'] } },
          }),
        );
      }
    });
    await say(
      agent.id,
      'call complot-person.ask {"question":"Which color?","options":["Blue","Gray"]}',
    );
    off();
    const thread = core.require(agent.id).mainThreadId as string;
    expect(results(items(thread)).at(-1)).toBe('complot-person.ask: The person answered: Gray');
    expect(items(thread).filter((i) => i.kind === 'user')).toHaveLength(1);
  });

  it('lets one agent ask another and returns the reply', async () => {
    const { core, say, items } = await setup();
    const planner = await core.create(draft('Planner'));
    const helper = await core.create(draft('Helper', { role: 'looks things up' }));
    await say(planner.id, 'call complot-agents.list_agents {}');
    const thread = core.require(planner.id).mainThreadId as string;
    expect(results(items(thread)).at(-1)).toContain('- Helper (looks things up): free');
    await say(planner.id, 'call complot-agents.send_message {"to":"helper","text":"Say hello."}');
    expect(results(items(thread)).at(-1)).toMatch(
      /^complot-agents\.send_message: Reply from Helper \(an agent, not the person\):/,
    );
    const helperThread = core.require(helper.id).mainThreadId as string;
    const received = items(helperThread).find((i) => i.kind === 'user');
    expect(received).toMatchObject({
      origin: { kind: 'agent', agentId: planner.id, name: 'Planner' },
    });
    const [message] = core.messages.list(planner.id, 10);
    expect(message).toMatchObject({ state: 'replied', depth: 1, threadId: helperThread });
    // The sender's conversation holds the message as its own event, never only inside a step.
    const notices = items(thread).flatMap((i) => (i.kind === 'notice' ? [i.notice] : []));
    expect(notices).toContainEqual(
      expect.objectContaining({
        code: 'message',
        text: 'Message to Helper: Say hello.',
        subject: { kind: 'message', id: message?.id },
      }),
    );
  });

  it('refuses messages past the hourly cap and past the chain depth', async () => {
    const { core, say, items, settings } = await setup({ settings: { perHour: 1 } });
    const planner = await core.create(draft('Planner'));
    await core.create(draft('Helper'));
    await say(planner.id, 'call complot-agents.send_message {"to":"Helper","text":"One."}');
    await say(planner.id, 'call complot-agents.send_message {"to":"Helper","text":"Two."}');
    const thread = core.require(planner.id).mainThreadId as string;
    expect(results(items(thread)).at(-1)).toContain('1 messages to other agents in the last hour');
    expect(core.messages.list(planner.id, 10).map((m) => m.state)).toEqual(['refused', 'replied']);
    // A message that was not sent is an event too: its card says so.
    const refused = core.messages.list(planner.id, 10)[0];
    expect(
      items(thread).some(
        (i) =>
          i.kind === 'notice' &&
          i.notice.subject?.kind === 'message' &&
          i.notice.subject.id === refused?.id,
      ),
    ).toBe(true);

    // Depth: a conversation handling a message at the limit cannot pass one further.
    settings.perHour = 20;
    const check = core.messages.check(planner.id, 'busy-thread', Date.now(), {
      depth: 1,
      perHour: 20,
    });
    expect(check.refusal).toBeNull();
    core.messages.add(
      {
        id: 'm-deep',
        fromAgentId: 'x',
        toAgentId: planner.id,
        text: 't',
        depth: 1,
        threadId: 'busy-thread',
        state: 'delivering',
        reply: null,
        error: null,
        sentAt: Date.now(),
        repliedAt: null,
      },
      null,
    );
    expect(
      core.messages.check(planner.id, 'busy-thread', Date.now(), { depth: 1, perHour: 20 }),
    ).toMatchObject({ depth: 2, refusal: { code: 'depth', limit: 1 } });
  });

  it('runs a routine on its schedule twice and records both runs', async () => {
    const clock = new FakeClock(Date.parse('2026-01-05T09:00:00Z'));
    const { core, items } = await setup({ clock });
    const agent = await core.create(draft('Planner'));
    const routine = core.createRoutine({
      agentId: agent.id,
      name: 'Check in',
      instruction: 'Say hello.',
      schedule: { kind: 'interval', every: 10, unit: 'minutes', from: null, to: null, days: null },
      timeZone: 'UTC',
      target: 'main',
    });
    expect(core.schedulerStatus()).toMatchObject({ activeRoutines: 1, consented: true });
    for (let index = 1; index <= 2; index++) {
      await clock.advance(10 * 60_000);
      await until(() => core.routines.runs(routine.id, 10)[0]?.outcome === 'completed');
      expect(core.routines.runs(routine.id, 10)).toHaveLength(index);
    }
    const runs = core.routines.runs(routine.id, 10);
    expect(runs.map((r) => new Date(r.scheduledFor).toISOString())).toEqual([
      '2026-01-05T09:20:00.000Z',
      '2026-01-05T09:10:00.000Z',
    ]);
    const thread = core.require(agent.id).mainThreadId as string;
    expect(runs.every((r) => r.threadId === thread && r.turnId !== null)).toBe(true);
    const sent = items(thread).filter((i) => i.kind === 'user');
    expect(sent).toHaveLength(2);
    // The person reads the instruction; the model also gets a note about the routine's life.
    expect(sent[0]).toMatchObject({
      origin: { kind: 'routine', routineId: routine.id, said: 'Say hello.' },
    });
    expect(sent[0]?.kind === 'user' && sent[0].text.startsWith('Say hello.\n')).toBe(true);
  });

  it('pauses a routine that fails three times in a row and says so in the conversation', async () => {
    const clock = new FakeClock(Date.parse('2026-01-05T09:00:00Z'));
    const notified: string[] = [];
    const { core, items } = await setup({
      clock,
      notify: {
        notify: async (n) => {
          notified.push(n.body);
          return true;
        },
      },
    });
    const agent = await core.create(draft('Planner'));
    const routine = core.createRoutine({
      agentId: agent.id,
      name: 'Broken',
      instruction: 'fail',
      schedule: { kind: 'interval', every: 5, unit: 'minutes', from: null, to: null, days: null },
      timeZone: 'UTC',
      target: 'main',
    });
    for (let index = 1; index <= 3; index++) {
      await clock.advance(5 * 60_000);
      await until(
        () =>
          core.routines.runs(routine.id, 10).filter((r) => r.outcome === 'failed').length === index,
      );
    }
    expect(core.routines.get(routine.id)).toMatchObject({
      active: false,
      pausedReason: 'failures',
      failures: 3,
    });
    const thread = core.require(agent.id).mainThreadId as string;
    expect(notices(items(thread)).find((n) => n.code === 'routinePaused')?.text).toContain(
      '“Broken” failed three times in a row',
    );
    expect(notified[0]).toContain('failed three times');
    await clock.advance(30 * 60_000);
    expect(core.routines.runs(routine.id, 10)).toHaveLength(3);
  });

  it('refuses messages to a paused agent at every entry point, as its state', async () => {
    const { core, sessions } = await setup();
    const agent = await core.create(draft('Planner'));
    const threadId = (await core.newConversation(agent.id, null, true)).thread.id;
    await core.pause(agent.id);
    const paused = { code: 'agents.paused', message: 'Planner is paused' };
    // The engine's own ways in, as the interface and other domains use them.
    await expect(
      sessions.send({ threadId, text: 'hi', attachments: [], whenBusy: 'auto' }),
    ).rejects.toMatchObject(paused);
    await expect(sessions.sendAndWait({ threadId, text: 'hi' })).rejects.toMatchObject(paused);
    await expect(sessions.sendQueued({ threadId, queuedId: 'q1' })).rejects.toMatchObject(paused);
    expect(sessions.items({ threadId, beforeSeq: null, limit: 50 }).items).toHaveLength(0);
    // Once resumed, the thread takes messages again.
    core.resume(agent.id);
    await expect(
      sessions.send({ threadId, text: 'hi', attachments: [], whenBusy: 'auto' }),
    ).resolves.toMatchObject({ queuedId: null });
  });

  it('pauses an agent: no new messages, no routines; resuming schedules from now', async () => {
    const clock = new FakeClock(Date.parse('2026-01-05T09:00:00Z'));
    const { core } = await setup({ clock });
    const agent = await core.create(draft('Planner'));
    const routine = core.createRoutine({
      agentId: agent.id,
      name: 'Daily',
      instruction: 'Say hello.',
      schedule: { kind: 'daily', time: '10:00' },
      timeZone: 'UTC',
      target: 'main',
    });
    await core.pause(agent.id);
    await expect(core.send(agent.id, null, 'hi', 'auto')).rejects.toThrow('Planner is paused');
    expect(core.routineList(agent.id)[0]?.nextRunAt).toBeNull();
    expect(core.status.get(agent.id)?.state).toBe('paused');
    await clock.advance(2 * 60 * 60_000);
    expect(core.routines.runs(routine.id, 10)).toHaveLength(0);
    core.resume(agent.id);
    expect(new Date(core.routineList(agent.id)[0]?.nextRunAt ?? 0).toISOString()).toBe(
      '2026-01-06T10:00:00.000Z',
    );
  });

  it('creates an agent for an agent, with no more access than the creator, after asking', async () => {
    const { core, sessions, say } = await setup();
    const lead = await core.create(
      draft('Lead', {
        browserMode: 'ask',
        tools: { routines: false },
        folders: [{ path: 'C:\\code\\site', projectId: null }],
      }),
    );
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
    await say(
      lead.id,
      'call complot-agents.create_agent {"name":"Scout","role":"reads pages","instructions":"Be brief."}',
    );
    off();
    const scout = core.list().find((a) => a.name === 'Scout');
    expect(scout).toMatchObject({
      createdBy: lead.id,
      browserMode: 'ask',
      folders: [],
      controls: { access: 'ask' },
    });
    expect(scout?.tools.routines).toBe(false);
  });

  it('follows the tool’s capabilities honestly', () => {
    const provider = {
      id: 'x',
      name: 'X',
      state: 'ready',
      reason: null,
      version: '1',
      path: null,
      account: null,
      capabilities: ['instructions'],
      missing: { tools: 'This version cannot take tool servers' },
    } as unknown as ProviderStatus;
    const agent = {
      tools: { browser: true, memory: true, routines: false, agents: true, apps: true },
    } as never;
    const abilities = abilitiesOf(agent, provider, true, agentStrings.en);
    expect(abilities.find((a) => a.id === 'memory')).toEqual({
      id: 'memory',
      available: false,
      reason: 'This version cannot take tool servers',
    });
    expect(abilities.find((a) => a.id === 'routines')?.reason).toBe('Turned off for this agent');
    expect(abilities.find((a) => a.id === 'instructions')?.available).toBe(true);
  });

  it('says what the app cannot give in the person’s language, and a tool’s own reason as given', () => {
    const tool = (capabilities: string[], missing: Record<string, string> = {}) =>
      ({
        id: 'x',
        name: 'X',
        state: 'ready',
        reason: null,
        version: '1',
        path: null,
        account: null,
        capabilities,
        missing,
      }) as unknown as ProviderStatus;
    const agent = {
      tools: { browser: true, memory: true, routines: false, agents: true, apps: true },
    } as never;
    const es = agentStrings.es;
    const reason = (abilities: AgentAbility[], id: string) =>
      abilities.find((a) => a.id === id)?.reason;
    const none = abilitiesOf(agent, null, true, es);
    expect(reason(none, 'memory')).toBe('La herramienta no está disponible');
    expect(reason(none, 'routines')).toBe('Desactivado para este agente');
    const bare = abilitiesOf(agent, tool([]), true, es);
    expect(reason(bare, 'memory')).toBe('X no puede recibir las herramientas de la app');
    expect(reason(bare, 'instructions')).toBe('X no puede recibir las instrucciones de la app');
    const ready = abilitiesOf(agent, tool(['tools', 'instructions']), false, es);
    expect(reason(ready, 'browser')).toBe('El navegador solo se abre dentro de la app');
    // The tool's own words stay as the tool wrote them.
    const own = abilitiesOf(
      agent,
      tool([], { tools: 'This version cannot take tool servers' }),
      true,
      es,
    );
    expect(reason(own, 'memory')).toBe('This version cannot take tool servers');
  });

  it('says it again in the new language when the person changes it', async () => {
    const { core, settings, events } = await setup();
    await core.create(draft('Planner', { tools: { routines: false } }));
    const routines = () =>
      (
        events.filter((e) => e.event === 'statusChanged').at(-1)?.payload as AgentStatus | undefined
      )?.abilities.find((a) => a.id === 'routines')?.reason;
    await until(() => routines() === 'Turned off for this agent');
    settings.language = 'es';
    core.languageChanged();
    expect(routines()).toBe('Desactivado para este agente');
  });

  it('says the chief’s job in the new language, unless the person wrote another', async () => {
    const { core, settings } = await setup();
    const chief = await core.createPrimary({ providerId: 'demo', controls: {}, name: null });
    expect(chief.role).toBe('Leads the team');
    settings.language = 'es';
    core.languageChanged();
    expect(core.require(chief.id).role).toBe('Dirige al equipo');
    expect(core.require(chief.id).instructions).not.toBe(chief.instructions);
    // What a person wrote is theirs, whatever the language.
    await core.update(chief.id, {
      name: null,
      role: 'Runs my week',
      color: null,
      faceSeed: null,
      instructions: null,
      providerId: null,
      controls: null,
      browserMode: null,
      tools: null,
      folders: null,
      pinned: null,
    });
    const told = core.require(chief.id).instructions;
    settings.language = 'en';
    core.languageChanged();
    expect(core.require(chief.id).role).toBe('Runs my week');
    expect(core.require(chief.id).instructions).not.toBe(told);
  });

  it('keeps connected-app secrets sealed and grants apps per agent', async () => {
    const { core, harness } = await setup();
    const agent = await core.create(draft('Planner'));
    const app = await core.apps.add(
      'Tracker',
      {
        kind: 'http',
        url: 'https://tracker.example/mcp',
        headers: { Authorization: 'Bearer abc' },
      },
      1,
    );
    expect(app.transport).toEqual({
      kind: 'http',
      url: 'https://tracker.example/mcp',
      headerNames: ['Authorization'],
    });
    const stored = harness.db.prepare('SELECT secret FROM agents_apps').get() as { secret: string };
    expect(stored.secret).not.toContain('Bearer abc');
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    const { servers } = await core.apps.servers(core.apps.grantedTo([`agent:${agent.id}`]));
    expect(servers).toEqual([
      {
        name: 'app-tracker',
        url: 'https://tracker.example/mcp',
        headers: { Authorization: 'Bearer abc' },
      },
    ]);
    expect(core.instructionsOf(core.require(agent.id), null)).toContain('Tracker');
  });

  it('relays an app started by a local command to an agent and to a Code thread', async () => {
    const { core, sessions, say, items, hub } = await setup();
    const agent = await core.create(draft('Planner'));
    const secret = 'kiwi-1234';
    const app = await core.apps.add(
      'Notes',
      {
        kind: 'command',
        command: process.execPath,
        args: [STDIO_APP],
        cwd: null,
        env: { FIXTURE_SECRET: secret },
      },
      1,
    );
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    expect(core.instructionsOf(core.require(agent.id), null)).toContain('Notes');

    // The agent calls it like any server of its session; the secret reached only the process.
    await say(agent.id, 'call app-notes.whoami {}');
    const thread = core.require(agent.id).mainThreadId as string;
    const said = results(items(thread)).at(-1) ?? '';
    expect(said).toMatch(/^app-notes\.whoami: \{"pid":\d+,"secretLength":9,"leaked":\[\]/);
    const pid = Number(/"pid":(\d+)/.exec(said)?.[1]);
    expect(JSON.stringify(hub.grants())).not.toContain(secret);

    // A Code thread the app is granted to gets it under its own key.
    const code = await sessions.createThread({
      scope: { kind: 'scratch' },
      cwd: core.require(agent.id).workspace,
      providerId: 'demo',
      controls: {},
      title: null,
      instructions: null,
    });
    core.apps.grant(app.id, { kind: 'thread', threadId: code.id }, true, 3);
    const contribution = await core.contribute(sessions.thread({ id: code.id }) ?? code);
    expect(contribution?.toolServers?.map((server) => server.name)).toEqual(['app-notes']);
    // An agent's own servers are offered up front on every turn; a connected app is not,
    // and neither is anything of a Code thread.
    const agentThread = sessions.thread({ id: thread });
    if (agentThread === null) throw new Error('the agent has no conversation');
    const servers = (await core.contribute(agentThread))?.toolServers ?? [];
    expect(servers.filter((server) => server.own === true).length).toBeGreaterThan(0);
    expect(servers.map((server) => [server.name, server.preload === true])).toEqual(
      servers.map((server) => [server.name, server.own === true]),
    );
    expect(contribution?.toolServers?.some((server) => server.preload === true)).toBe(false);
    expect(hub.grantOf(`apps:thread:${code.id}`)).not.toBeNull();

    // Pausing the agent ends its grant: the app's process is stopped by its PID.
    await core.pause(agent.id);
    await expect.poll(() => alive(pid), { timeout: 10_000 }).toBe(false);
    // Removing the Code thread ends its grant too.
    await sessions.removeThread({ id: code.id });
    await until(() => hub.grantOf(`apps:thread:${code.id}`) === null);
  });

  it('publishes one status per change', async () => {
    const { core, say, events } = await setup();
    const agent = await core.create(draft('Planner'));
    await say(agent.id, 'Say hello.');
    const states = events
      .filter((e) => e.event === 'statusChanged')
      .map((e) => (e.payload as AgentStatus).state);
    expect(states[0]).toBe('idle');
    expect(states).toContain('working');
    expect(states.at(-1)).toBe('doneUnread');
    for (let index = 1; index < states.length; index++) {
      const before = events.filter((e) => e.event === 'statusChanged')[index - 1]?.payload;
      const after = events.filter((e) => e.event === 'statusChanged')[index]?.payload;
      expect(JSON.stringify(after)).not.toBe(JSON.stringify(before));
    }
  });
});
