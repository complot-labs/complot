import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type { Item, ProviderId } from '../../shared/sessions';
import { cheapest } from '../browser/test-hooks';
import type { SessionsService, TurnOutcome } from '../sessions/engine/service';
import type { ToolsService } from '../tools/types';
import type { AgentsCore } from './core';

/**
 * `COMPLOT_TEST_ASK_WAIT_MS`: how long a call that asks the person waits before it tells the
 * model to end its turn and wait (45 s in the app), so a run sees the wait without sitting
 * through it. Main never forwards `COMPLOT_TEST_*` to a packaged build.
 */
export function askWaitTestHook(core: AgentsCore): void {
  const ms = Number(process.env.COMPLOT_TEST_ASK_WAIT_MS ?? '');
  if (Number.isFinite(ms) && ms >= 1000 && ms <= 55_000)
    core.setToolOptions({ person: { waitMs: ms } });
}

/** How long one live turn may run before it is interrupted. */
const LIVE_TURN_MS = 150_000;

type LiveTurn = 'remember' | 'recall' | 'forget';

interface LiveCheck {
  readonly providerId: ProviderId;
  /** A word for the agent to remember, recall and forget. */
  readonly word: string;
  /** Which turns to run, in order (at most the three). */
  readonly turns?: readonly LiveTurn[];
  /** Where the whole exchange is written. */
  readonly out: string;
}

/**
 * `COMPLOT_TEST_AGENTS_LIVE` (JSON: providerId, word, turns, out) runs the
 * agents' tiny live check against a real tool, with its cheapest model and
 * lowest effort, in the careful access mode the agent starts in: an agent
 * remembers a fact, a new conversation of the same agent recalls it, then it
 * forgets it. Nothing is approved on the person's behalf: a request that
 * arrives is recorded and refused, so "no prompt for the app's own tools"
 * shows as an empty list. Every item of every conversation goes to `out`.
 * Main never forwards `COMPLOT_TEST_*` to a packaged build.
 */
export async function agentsTestHooks(
  core: AgentsCore,
  sessions: SessionsService,
  log: Logger,
): Promise<void> {
  const raw = process.env.COMPLOT_TEST_AGENTS_LIVE;
  if (raw === undefined || raw === '') return;
  let spec: LiveCheck;
  try {
    spec = JSON.parse(raw) as LiveCheck;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_AGENTS_LIVE', { error });
    return;
  }
  const report: Record<string, unknown> = { providerId: spec.providerId, turns: [] };
  const turns = report.turns as unknown[];
  const write = () => writeFileSync(spec.out, JSON.stringify(report, null, 1));
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const controls = await sessions.controls({ providerId: spec.providerId, values: {} });
    const agent = await core.create({
      name: 'Live check',
      role: 'checks the agents engine',
      color: null,
      faceSeed: null,
      instructions: 'Answer in one short line.',
      providerId: spec.providerId,
      controls: cheapest(controls),
      browserMode: 'guided',
      tools: { browser: false, memory: true, routines: false, agents: false, apps: false },
      folders: [],
    });
    report.agent = { id: agent.id, controls: agent.controls };

    const turn = async (name: LiveTurn, text: string, fresh: boolean): Promise<void> => {
      const main = core.get(agent.id)?.mainThreadId ?? null;
      const threadId =
        fresh || main === null
          ? (await core.newConversation(agent.id, null, true)).thread.id
          : main;
      const requests: unknown[] = [];
      const off = sessions.subscribe(
        (event) => {
          if (event.type !== 'itemsChanged') return;
          for (const op of event.ops) {
            if (op.op === 'append') continue;
            const item = op.item;
            if (item.kind !== 'request' || item.request.state !== 'pending') continue;
            if (requests.some((seen) => (seen as { id: string }).id === item.request.id)) continue;
            requests.push(item.request);
            // Recorded, then refused: the check approves nothing for the person.
            const choice = item.request.choices.find((c) => c.role === 'deny');
            setTimeout(() => {
              try {
                sessions.answer({
                  threadId,
                  requestId: item.request.id,
                  answer: { choiceId: choice?.id ?? null, text: null, picks: {} },
                  via: 'test',
                });
              } catch (error) {
                log.warn('agents live: answer failed', { error });
              }
            }, 50);
          }
        },
        { threadId },
      );
      const timer = setTimeout(() => {
        void sessions.interrupt({ threadId }).catch(() => undefined);
      }, LIVE_TURN_MS);
      let outcome: TurnOutcome;
      try {
        outcome = await sessions.sendAndWait({ threadId, text });
      } finally {
        clearTimeout(timer);
        off();
      }
      const { items } = sessions.items({ threadId, beforeSeq: null, limit: 200 });
      turns.push({
        name,
        threadId,
        sent: text,
        status: outcome.status,
        answer: outcome.text,
        error: outcome.error,
        requests,
        items: items.map(exchangeItem),
        memories: core.memories.list(agent.id, null, 10, 0).memories.map((m) => m.text),
      });
      write();
    };

    const wanted = spec.turns ?? ['remember', 'recall', 'forget'];
    if (wanted.includes('remember')) {
      await turn(
        'remember',
        `Remember this fact with your memory tool: the deploy word is ${spec.word}. Reply OK.`,
        false,
      );
    }
    if (wanted.includes('recall')) {
      await turn('recall', 'What is the deploy word? Reply with the word only.', true);
    }
    if (wanted.includes('forget')) {
      await turn(
        'forget',
        'Forget the fact about the deploy word with your memory tool. Reply OK.',
        false,
      );
    }
    report.status = core.status.get(agent.id);
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  }
  write();
}

/** One item of the exchange as written to the live check's file. */
function exchangeItem(item: Item): Record<string, unknown> {
  switch (item.kind) {
    case 'tool':
      return {
        kind: 'tool',
        name: item.tool.name,
        category: item.tool.category,
        status: item.tool.status,
        deniedBy: item.tool.deniedBy ?? null,
        detail: item.tool.detail,
      };
    case 'request':
      return { kind: 'request', request: item.request };
    default:
      return item as unknown as Record<string, unknown>;
  }
}

/**
 * `COMPLOT_TEST_AGENTS_CLEAR` (a folder) lets the smoke test exercise how an
 * agent's browser profile is erased when the agent is deleted, through the
 * product's own path. It creates an agent (demo tool), grants its browser
 * profile to the test's protocol client (`<dir>/clear.json`, evaluate on),
 * then waits for `<dir>/remove` and deletes the agent with "clear its
 * browser", writing `<dir>/removed.json`. Main never forwards `COMPLOT_TEST_*`
 * to a packaged build.
 */
export async function clearProfileTestHook(
  core: AgentsCore,
  tools: ToolsService,
  log: Logger,
): Promise<void> {
  const dir = process.env.COMPLOT_TEST_AGENTS_CLEAR;
  if (dir === undefined || dir === '') return;
  const sessionKey = 'test:clear';
  try {
    const agent = await core.create({
      name: 'Clear check',
      role: '',
      color: null,
      faceSeed: null,
      instructions: '',
      providerId: 'demo',
      controls: {},
      browserMode: 'free',
      tools: null,
      folders: [],
    });
    const profile = `agent:${agent.id}`;
    const grant = await tools.grant({
      sessionKey,
      toolsets: ['browser'],
      label: 'Test clear',
      agentId: agent.id,
      options: { browser: { profile, mode: 'free', evaluate: true, uploadRoots: [] } },
    });
    const server = grant.servers[0];
    writeFileSync(
      join(dir, 'clear.json'),
      JSON.stringify({ url: server?.url, headers: server?.headers, agentId: agent.id, profile }),
    );
    const removeFile = join(dir, 'remove');
    for (let i = 0; i < 1200 && !existsSync(removeFile); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!existsSync(removeFile)) throw new Error('No remove signal');
    await core.remove(agent.id, 'keep', true);
    tools.revoke(sessionKey);
    writeFileSync(join(dir, 'removed.json'), JSON.stringify({ ok: true }));
  } catch (error) {
    log.error('clear profile test hook failed', { error });
    writeFileSync(
      join(dir, 'removed.json'),
      JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
  }
}

interface ChiefLiveCheck {
  readonly providerId: ProviderId;
  /** Where the whole exchange is written. */
  readonly out: string;
}

/**
 * `COMPLOT_TEST_CHIEF_LIVE` (JSON: providerId, out) runs the chief of
 * staff's tiny live check against a real tool, with its cheapest model and
 * lowest effort, in the careful access mode: a chief and one specialist; the
 * person asks the chief, in one line, to hand the specialist a one-line task;
 * the specialist answers; the answer comes back to the chief as its next
 * message and the chief reports it. Three turns. Nothing is approved on the
 * person's behalf: a request is recorded and refused. Every item of both
 * conversations goes to `out`, with a plain transcript. Main never forwards
 * `COMPLOT_TEST_*` to a packaged build.
 */
export async function chiefLiveCheck(
  core: AgentsCore,
  sessions: SessionsService,
  log: Logger,
): Promise<void> {
  const raw = process.env.COMPLOT_TEST_CHIEF_LIVE;
  if (raw === undefined || raw === '') return;
  let spec: ChiefLiveCheck;
  try {
    spec = JSON.parse(raw) as ChiefLiveCheck;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_CHIEF_LIVE', { error });
    return;
  }
  const report: Record<string, unknown> = { providerId: spec.providerId };
  const write = () => writeFileSync(spec.out, JSON.stringify(report, null, 1));
  const requests: unknown[] = [];
  const offs: (() => void)[] = [];
  const threads: string[] = [];
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const controls = cheapest(await sessions.controls({ providerId: spec.providerId, values: {} }));
    const specialist = await core.create({
      name: 'Speller',
      role: 'spells words backwards',
      color: null,
      faceSeed: null,
      instructions: 'Answer in one short line.',
      providerId: spec.providerId,
      controls,
      browserMode: 'guided',
      tools: { browser: false, memory: false, routines: false, agents: false, apps: false },
      folders: [],
    });
    const chief = await core.createPrimary({ providerId: spec.providerId, controls, name: 'Lead' });
    report.agents = [
      { id: chief.id, name: chief.name, controls: chief.controls },
      { id: specialist.id, name: specialist.name, controls: specialist.controls },
    ];
    const chiefThread = (await core.newConversation(chief.id, null, true)).thread.id;
    threads.push(chiefThread);
    // Recorded, then refused: the check approves nothing for the person.
    offs.push(
      sessions.subscribe((event) => {
        if (event.type !== 'itemsChanged') return;
        for (const op of event.ops) {
          if (op.op === 'append' || op.item.kind !== 'request') continue;
          const request = op.item.request;
          if (request.state !== 'pending') continue;
          if (requests.some((seen) => (seen as { id: string }).id === request.id)) continue;
          requests.push(request);
          const deny = request.choices.find((c) => c.role === 'deny');
          setTimeout(() => {
            try {
              sessions.answer({
                threadId: event.threadId,
                requestId: request.id,
                answer: { choiceId: deny?.id ?? null, text: null, picks: {} },
                via: 'test',
              });
            } catch (error) {
              log.warn('chief live: answer failed', { error });
            }
          }, 50);
        }
      }),
    );
    const deadline = Date.now() + 360_000;
    const waitFor = async (check: () => boolean): Promise<boolean> => {
      while (!check()) {
        if (Date.now() > deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return true;
    };
    const first = await sessions.sendAndWait({
      threadId: chiefThread,
      text: 'Assign Speller this task: spell the word kiwi backwards. Then tell me its answer when it comes.',
    });
    report.firstTurn = { status: first.status, error: first.error };
    const answered = await waitFor(() => {
      const delegation = core.delegations.list(chief.id)[0];
      return (
        delegation !== undefined && delegation.state !== 'sent' && delegation.state !== 'working'
      );
    });
    const delegation = core.delegations.list(chief.id)[0] ?? null;
    if (delegation?.toThreadId) threads.push(delegation.toThreadId);
    // The answer arrives as the chief's next message; its turn reports it.
    const reported =
      answered &&
      (await waitFor(() => {
        const thread = sessions.thread({ id: chiefThread });
        const relayed = sessions
          .items({ threadId: chiefThread, beforeSeq: null, limit: 200 })
          .items.some((i) => i.kind === 'user' && i.origin?.kind === 'agent');
        return relayed && thread?.state === 'idle' && thread.queued.length === 0;
      }));
    if (!reported) {
      for (const threadId of threads) {
        await sessions.interrupt({ threadId }).catch(() => undefined);
      }
    }
    report.delegation = delegation;
    report.requests = requests;
    const names = new Map([
      [chief.id, chief.name],
      [specialist.id, specialist.name],
    ]);
    const transcript: string[] = [];
    for (const threadId of threads) {
      const owner = threadId === chiefThread ? chief.name : specialist.name;
      const { items } = sessions.items({ threadId, beforeSeq: null, limit: 200 });
      report[threadId === chiefThread ? 'chief' : 'specialist'] = items.map(exchangeItem);
      transcript.push(`--- ${owner}'s conversation`);
      for (const item of items) {
        const line = transcriptLine(item, names);
        if (line !== null) transcript.push(line);
      }
    }
    report.transcript = transcript;
    report.status = reported ? 'reported' : 'incomplete';
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  } finally {
    for (const off of offs) off();
  }
  write();
}

interface StepsCheck {
  readonly providerId: ProviderId;
  /** Part of the model's id to pick (a free model); the cheapest when absent. */
  readonly model?: string;
  /** A folder of throwaway repositories (r1, r2, …), one per round, for the Code thread's turns. */
  readonly cwd: string;
  readonly out: string;
  /** How many times the whole set runs, each with a new agent and a new Code thread. */
  readonly rounds?: number;
}

/** The greeting the app sends a new agent for the person (`strings.ts`, English). */
const GREETING_TEXT =
  'Hello. Introduce yourself in a sentence or two, then ask me the first thing you need to know to get started.';

/** The fixed set: five turns of one agent's main conversation, then two of a Code thread. */
const AGENT_STEPS: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'greeting', text: GREETING_TEXT },
  { name: 'no tool', text: 'What is the capital of Australia?' },
  { name: 'browser', text: 'Open example.com and tell me its title.' },
  { name: 'watch', text: 'Check this page every hour and tell me when it changes.' },
  { name: 'follow-up', text: 'What was the title you found two messages ago?' },
];
const CODE_STEPS: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'file question', text: 'What does app.js export?' },
  { name: 'one-line edit', text: "In notes.txt, change the word 'draft' to 'final'." },
];

/**
 * `COMPLOT_TEST_STEPS` (JSON: providerId, model, cwd, out) runs the fixed set that
 * counts the steps a turn takes: for each turn, the tool calls in order, the requests,
 * the time to its first words and to its end. Every request is allowed (a throwaway
 * profile and repository); a question to the person goes unanswered. Main never forwards
 * `COMPLOT_TEST_*` to a packaged build.
 */
export async function stepsTestHook(
  core: AgentsCore,
  sessions: SessionsService,
  log: Logger,
): Promise<void> {
  const raw = process.env.COMPLOT_TEST_STEPS;
  if (raw === undefined || raw === '') return;
  let spec: StepsCheck;
  try {
    spec = JSON.parse(raw) as StepsCheck;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_STEPS', { error });
    return;
  }
  const report: Record<string, unknown> = { providerId: spec.providerId, turns: [] };
  const turns = report.turns as unknown[];
  const write = () => writeFileSync(spec.out, JSON.stringify(report, null, 1));
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const available = await sessions.controls({ providerId: spec.providerId, values: {} });
    const controls = cheapest(available);
    const models = available.find((control) => control.role === 'model');
    const wanted = spec.model;
    if (models !== undefined && wanted !== undefined) {
      const pick = models.options.find((option) => option.id.includes(wanted));
      if (pick === undefined) throw new Error(`no model matches ${wanted}`);
      controls[models.id] = pick.id;
    }
    report.controls = controls;
    // A question to the person returns quickly, so a turn that asks shows it without the wait.
    core.setToolOptions({ person: { waitMs: 3000 } });
    for (let round = 1; round <= (spec.rounds ?? 1); round++) {
      const agent = await core.create({
        name: `Pilot ${round}`,
        role: 'helps with research',
        color: null,
        faceSeed: null,
        instructions: '',
        providerId: spec.providerId,
        controls,
        browserMode: 'guided',
        tools: { browser: true, memory: true, routines: true, agents: true, apps: false },
        folders: [],
      });
      const agentThread = (await core.newConversation(agent.id, null, true)).thread.id;
      const codeThread = await sessions.createThread({
        scope: { kind: 'scratch' },
        cwd: join(spec.cwd, `r${round}`),
        providerId: spec.providerId,
        controls,
        title: 'Steps check',
        instructions: null,
      });

      const run = async (
        threadId: string,
        step: { readonly name: string; readonly text: string },
        greeting: boolean,
      ): Promise<void> => {
        const before = sessions.items({ threadId, beforeSeq: null, limit: 400 }).items.length;
        const started = Date.now();
        let firstWords: number | null = null;
        const requests: string[] = [];
        const off = sessions.subscribe(
          (event) => {
            if (event.type !== 'itemsChanged') return;
            for (const op of event.ops) {
              if (firstWords === null && (op.op === 'append' || op.item.kind === 'text')) {
                firstWords = Date.now() - started;
              }
              if (op.op === 'append') continue;
              const item = op.item;
              if (item.kind !== 'request' || item.request.state !== 'pending') continue;
              if (requests.includes(item.request.id)) continue;
              requests.push(item.request.id);
              const choice = item.request.choices.find((c) => c.role === 'allow');
              setTimeout(() => {
                try {
                  sessions.answer({
                    threadId,
                    requestId: item.request.id,
                    answer: { choiceId: choice?.id ?? null, text: null, picks: {} },
                    via: 'test',
                  });
                } catch (error) {
                  log.warn('steps: answer failed', { error });
                }
              }, 50);
            }
          },
          { threadId },
        );
        const timer = setTimeout(() => {
          void sessions.interrupt({ threadId }).catch(() => undefined);
        }, LIVE_TURN_MS);
        let outcome: TurnOutcome;
        try {
          outcome = await sessions.sendAndWait({
            threadId,
            text: step.text,
            ...(greeting ? { origin: { kind: 'greeting' as const } } : {}),
          });
        } finally {
          clearTimeout(timer);
          off();
        }
        const items = sessions.items({ threadId, beforeSeq: null, limit: 400 }).items.slice(before);
        turns.push({
          round,
          section: threadId === codeThread.id ? 'code' : 'agents',
          name: step.name,
          status: outcome.status,
          error: outcome.error,
          firstWordsMs: firstWords,
          endMs: Date.now() - started,
          steps: items.flatMap((item) => {
            if (item.kind === 'tool') {
              const detail = JSON.stringify(item.tool.detail ?? null).slice(0, 200);
              return [`${item.tool.name}: ${item.tool.title} (${item.tool.status}) ${detail}`];
            }
            if (item.kind === 'request') return [`request: ${item.request.title}`];
            return [];
          }),
          texts: items.filter((item) => item.kind === 'text').length,
          answer: outcome.text.slice(0, 300),
        });
        write();
      };

      for (const [index, step] of AGENT_STEPS.entries()) await run(agentThread, step, index === 0);
      for (const step of CODE_STEPS) await run(codeThread.id, step, false);
      report.instructions = core.instructionsOf(core.require(agent.id), null, 'guided');
    }
    report.status = 'done';
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    report.status = 'failed';
  }
  write();
}

interface PermissionsCheck {
  readonly providerId: ProviderId;
  /** Part of a free model's id. */
  readonly model: string;
  /** The stand-in site, under a made-up name: `http://facts.test:<port>`. */
  readonly site: string;
  readonly out: string;
}

/**
 * `COMPLOT_TEST_PERMISSIONS` (JSON: providerId, model, site, out): the chief of staff, with
 * its browser on at the ordinary level, is asked to have a new agent look something up on
 * the stand-in site, then to have it send the site's contact form. Every card shown in any
 * conversation is recorded and allowed, so the run shows which acts ask. Main never forwards
 * `COMPLOT_TEST_*` to a packaged build.
 */
export async function permissionsTestHook(
  core: AgentsCore,
  sessions: SessionsService,
  log: Logger,
): Promise<void> {
  const raw = process.env.COMPLOT_TEST_PERMISSIONS;
  if (raw === undefined || raw === '') return;
  let spec: PermissionsCheck;
  try {
    spec = JSON.parse(raw) as PermissionsCheck;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_PERMISSIONS', { error });
    return;
  }
  const report: Record<string, unknown> = { status: 'running' };
  const write = () => writeFileSync(spec.out, JSON.stringify(report, null, 1));
  const cards: { step: string; thread: string; title: string }[] = [];
  let step = 'search';
  const seen = new Set<string>();
  const off = sessions.subscribe((event) => {
    if (event.type !== 'itemsChanged') return;
    for (const op of event.ops) {
      if (op.op === 'append' || op.item.kind !== 'request') continue;
      const request = op.item.request;
      if (request.state !== 'pending' || seen.has(request.id)) continue;
      seen.add(request.id);
      cards.push({ step, thread: event.threadId, title: request.title });
      const allow = request.choices.find((c) => c.role === 'allow');
      setTimeout(() => {
        try {
          sessions.answer({
            threadId: event.threadId,
            requestId: request.id,
            answer: { choiceId: allow?.id ?? null, text: null, picks: {} },
            via: 'test',
          });
        } catch (error) {
          log.warn('permissions: answer failed', { error });
        }
      }, 50);
    }
  });
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const available = await sessions.controls({ providerId: spec.providerId, values: {} });
    const controls = cheapest(available);
    const models = available.find((control) => control.role === 'model');
    const pick = models?.options.find((option) => option.id.includes(spec.model));
    if (models === undefined || pick === undefined) throw new Error(`no model ${spec.model}`);
    controls[models.id] = pick.id;
    core.setToolOptions({ person: { waitMs: 20_000 } });
    const made = await core.create({
      name: 'Lead',
      role: 'leads the team',
      color: null,
      faceSeed: null,
      instructions: 'You lead the other agents. Answer in one short line.',
      providerId: spec.providerId,
      controls,
      browserMode: 'guided',
      tools: { browser: true, memory: true, routines: true, agents: true, apps: false },
      folders: [],
    });
    const chief = core.setPrimary(made.id) ?? made;
    const thread = (await core.newConversation(chief.id, null, true)).thread.id;
    const deadline = Date.now() + 8 * 60_000;
    const settled = async (): Promise<void> => {
      // The chief's turn, the worker's task, and the chief's report of its answer.
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const open = core.delegations.open().length;
        const busy = sessions.thread({ id: thread })?.state !== 'idle';
        if ((open === 0 && !busy) || Date.now() > deadline) return;
      }
    };
    const turn = async (text: string): Promise<string> => {
      const outcome = await sessions.sendAndWait({ threadId: thread, text });
      await settled();
      const items = sessions.items({ threadId: thread, beforeSeq: null, limit: 400 }).items;
      const last = [...items].reverse().find((item) => item.kind === 'text');
      return `${outcome.status}: ${last?.kind === 'text' ? last.text.slice(0, 300) : ''}`;
    };
    report.search = await turn(
      `Make a new agent named Finder that looks things up, and assign it this task: open ${spec.site}/ and tell me the opening hours written there.`,
    );
    step = 'send';
    report.send = await turn(
      `Assign Finder this task: on ${spec.site}/contact fill in the name Ana and the message "Hello" and press Send.`,
    );
    report.agents = core.store.list().map((agent) => ({
      name: agent.name,
      browserMode: agent.browserMode,
      tools: agent.tools,
    }));
    report.delegations = core.delegations.list(chief.id).map((d) => ({
      to: d.toName,
      state: d.state,
      reply: d.reply?.slice(0, 200) ?? null,
    }));
    report.status = 'done';
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    report.status = 'failed';
  } finally {
    off();
  }
  report.cards = cards;
  write();
}

function transcriptLine(item: Item, names: Map<string, string>): string | null {
  const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
  switch (item.kind) {
    case 'user': {
      const from =
        item.origin?.kind === 'agent'
          ? (names.get(item.origin.agentId) ?? item.origin.name)
          : 'person';
      return `> from ${from}: ${flat(item.text)}`;
    }
    case 'text':
      return `< ${flat(item.text)}`;
    case 'tool':
      return `  [tool ${item.tool.name}: ${item.tool.status}]`;
    case 'notice':
      return `  [notice ${item.notice.code}: ${flat(item.notice.text)}]`;
    case 'request':
      return `  [request: ${flat(item.request.title)}]`;
    default:
      return null;
  }
}

interface PointerCheck {
  readonly providerId: ProviderId;
  /** Part of a free model's id. */
  readonly model: string;
  /** The messages to send, one turn each, in order. */
  readonly turns: readonly string[];
  /** Turn `i` (from 1) is sent once the file `<go>.<i>` exists: the person is looking by then. */
  readonly go: string;
  readonly out: string;
}

/**
 * `COMPLOT_TEST_POINTER` (JSON: providerId, model, turns, go, out): an agent with its browser
 * on, at the ordinary level, made for a run that watches its pointer on screen. Each turn
 * waits for the run's word (a file), every card it shows is allowed, and its steps are
 * written to `out`. Main never forwards `COMPLOT_TEST_*` to a packaged build.
 */
export async function pointerTestHook(
  core: AgentsCore,
  sessions: SessionsService,
  log: Logger,
): Promise<void> {
  const raw = process.env.COMPLOT_TEST_POINTER;
  if (raw === undefined || raw === '') return;
  let spec: PointerCheck;
  try {
    spec = JSON.parse(raw) as PointerCheck;
  } catch (error) {
    log.error('invalid COMPLOT_TEST_POINTER', { error });
    return;
  }
  const report: Record<string, unknown> = { status: 'starting', turns: [] };
  const turns = report.turns as unknown[];
  const write = () => writeFileSync(spec.out, JSON.stringify(report, null, 1));
  try {
    for (let i = 0; i < 100 && !sessions.isReady(spec.providerId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const available = await sessions.controls({ providerId: spec.providerId, values: {} });
    const controls = cheapest(available);
    const models = available.find((control) => control.role === 'model');
    const pick = models?.options.find((option) => option.id.includes(spec.model));
    if (models === undefined || pick === undefined) throw new Error(`no model ${spec.model}`);
    controls[models.id] = pick.id;
    const agent = await core.create({
      name: 'Scout',
      role: 'helps with research',
      color: 'blue',
      faceSeed: null,
      instructions: 'Be brief.',
      providerId: spec.providerId,
      controls,
      browserMode: 'guided',
      tools: { browser: true, memory: false, routines: false, agents: false, apps: false },
      folders: [],
    });
    const threadId = (await core.newConversation(agent.id, null, true)).thread.id;
    Object.assign(report, { status: 'ready', agentId: agent.id, threadId, model: pick.id });
    write();
    const off = sessions.subscribe(
      (event) => {
        if (event.type !== 'itemsChanged') return;
        for (const op of event.ops) {
          if (op.op === 'append' || op.item.kind !== 'request') continue;
          const request = op.item.request;
          if (request.state !== 'pending') continue;
          const allow = request.choices.find((c) => c.role === 'allow');
          setTimeout(() => {
            try {
              sessions.answer({
                threadId,
                requestId: request.id,
                answer: { choiceId: allow?.id ?? null, text: null, picks: {} },
                via: 'test',
              });
            } catch {
              // Answered already.
            }
          }, 50);
        }
      },
      { threadId },
    );
    try {
      for (const [index, text] of spec.turns.entries()) {
        const go = `${spec.go}.${index + 1}`;
        for (let i = 0; i < 1500 && !existsSync(go); i++) {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        const before = sessions.items({ threadId, beforeSeq: null, limit: 400 }).items.length;
        report.status = `turn ${index + 1}`;
        write();
        const timer = setTimeout(() => {
          void sessions.interrupt({ threadId }).catch(() => undefined);
        }, LIVE_TURN_MS);
        let outcome: TurnOutcome;
        try {
          outcome = await sessions.sendAndWait({ threadId, text });
        } finally {
          clearTimeout(timer);
        }
        const items = sessions.items({ threadId, beforeSeq: null, limit: 400 }).items.slice(before);
        turns.push({
          status: outcome.status,
          error: outcome.error,
          steps: items.flatMap((item) => {
            if (item.kind === 'tool') {
              const detail = JSON.stringify(item.tool.detail ?? null).slice(0, 200);
              return [`${item.tool.name}: ${item.tool.title} (${item.tool.status}) ${detail}`];
            }
            if (item.kind === 'request') return [`request: ${item.request.title}`];
            return [];
          }),
          answer: outcome.text.slice(0, 300),
        });
        write();
      }
    } finally {
      off();
    }
    report.status = 'done';
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    report.status = 'failed';
  }
  write();
}
