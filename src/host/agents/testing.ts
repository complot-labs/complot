import type { SchedulerClock } from './scheduler';

export const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Wall and elapsed time under the test's control. Nothing waits for real. */
export class FakeClock implements SchedulerClock {
  wall: number;
  mono = 0;
  readonly #timers = new Map<number, { at: number; task: () => void }>();
  #id = 0;

  constructor(start: number) {
    this.wall = start;
  }

  now(): number {
    return this.wall;
  }

  monotonic(): number {
    return this.mono;
  }

  setTimeout(task: () => void, ms: number): unknown {
    const id = ++this.#id;
    this.#timers.set(id, { at: this.mono + ms, task });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.#timers.delete(handle as number);
  }

  /** The delay of the one armed timer, or `null`. */
  armed(): number | null {
    const timers = [...this.#timers.values()];
    if (timers.length > 1) throw new Error(`${timers.length} timers armed`);
    return timers[0] === undefined ? null : timers[0].at - this.mono;
  }

  /** Time passes normally, firing timers in order. */
  async advance(ms: number): Promise<void> {
    const end = this.mono + ms;
    for (;;) {
      let next: [number, { at: number; task: () => void }] | null = null;
      for (const entry of this.#timers) {
        if (entry[1].at <= end && (next === null || entry[1].at < next[1].at)) next = entry;
      }
      if (next === null) break;
      const step = next[1].at - this.mono;
      this.mono += step;
      this.wall += step;
      this.#timers.delete(next[0]);
      next[1].task();
      await flush();
    }
    this.wall += end - this.mono;
    this.mono = end;
    await flush();
  }

  /** The computer sleeps: wall time passes, elapsed time and timers stand still. */
  sleep(ms: number): void {
    this.wall += ms;
  }

  /** The person sets the clock. */
  setClock(ms: number): void {
    this.wall += ms;
  }
}

// ------------------------------------------------------------ a core to test

import type { AgentsDomain } from '../../shared/agents';
import type { SpeaksFirst } from '../../shared/presence';
import type { Item } from '../../shared/sessions';
import type { BrowserService } from '../browser/service';
import { runMigrations } from '../kernel/migrations';
import type { DriverContext } from '../sessions/driver';
import { createDemoDriver } from '../sessions/drivers/demo/index';
import type { SessionEngine } from '../sessions/engine/engine';
import type { SessionsService, TurnOutcome } from '../sessions/engine/service';
import { makeHarness, silent } from '../sessions/engine/testing';
import { testHub } from '../tools/testing';
import type { SecretBox } from './apps';
import { AgentsCore, type CoreOptions, type CoreSettings } from './core';
import { repliesToolset } from './drafts';
import type { CodeReader } from './greetings';
import { agentsMigrations } from './migrations';
import type { NotifyService } from './services';
import type { ListedSite } from './sites';
import { agentsToolset, memoryToolset, personToolset, routinesToolset } from './toolsets';
import { watchesToolset } from './watch-tools';

type Events = AgentsDomain['events'];

export interface TestSettings {
  catchUp: boolean;
  depth: number;
  perHour: number;
  replyMinutes: number;
  memoryBudget: number;
  language: 'en' | 'es';
  delegationsPerAgent: number;
  checkIns: boolean;
  checkInMinutes: number;
  chiefCreates: 'itself' | 'ask';
  newAgentsPerDay: number;
  teamSize: number;
  speaksFirst: SpeaksFirst;
  dailyTip: boolean;
}

/** A stand-in for the OS-protected store: reversible, and never the plain text. */
export const testBox: SecretBox = {
  encrypt: async (text) => `sealed:${Buffer.from(text).toString('base64')}`,
  decrypt: async (cipher) => Buffer.from(cipher.slice(7), 'base64').toString(),
};

/**
 * The agents core over a real session engine with the demo tool and a real
 * tool hub on loopback: the same wiring as the domain, with the clock and the
 * waits in the test's hands.
 */
export async function makeCore(
  options: {
    clock?: SchedulerClock;
    settings?: Partial<TestSettings>;
    waitMs?: number;
    notify?: NotifyService | null;
    browser?: BrowserService | null;
    dir?: string;
    /** Where a sign-in page goes (a test plays the person there). */
    openUrl?: ((url: string) => Promise<void>) | null;
    signInMs?: number;
    keyCheckMs?: number;
    /** The port the person's own app returns to (a free one per test). */
    ownAppPort?: number;
    storeOrigin?: (domain: string) => string;
    storeSleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    /** Where a mailbox's servers are reached (stand-ins on this computer). */
    mailServers?: CoreOptions['mailServers'];
    /** A listed service signed in to on an agent's computer (a stand-in). */
    site?: (service: string) => ListedSite | null;
    /** The person's projects and their changes (stand-ins). */
    code?: CodeReader | null;
    /** How an address watch reads with no browser (a stand-in). */
    watchFetch?: CoreOptions['watchFetch'];
    /** Other tools beside the demo tool: demo stand-ins under these ids and names. */
    standIns?: Readonly<Record<string, string>>;
  } = {},
) {
  const harness = await makeHarness({
    drivers: {
      demo: async () => ({ default: (ctx) => createDemoDriver(ctx, { delayMs: 1 }) }),
      ...Object.fromEntries(
        Object.entries(options.standIns ?? {}).map(([id, name]) => [
          id,
          async () => ({
            default: (ctx: DriverContext) =>
              createDemoDriver(ctx, { delayMs: 1, standIn: { id, name } }),
          }),
        ]),
      ),
    },
    ...(options.dir === undefined ? {} : { dir: options.dir }),
  });
  runMigrations(harness.db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
  const sessions = serviceOf(harness.engine);
  const tools = testHub();
  const events: { event: keyof Events; payload: unknown }[] = [];
  const settings: TestSettings = {
    catchUp: false,
    depth: 3,
    perHour: 20,
    replyMinutes: 10,
    memoryBudget: 4000,
    language: 'en',
    delegationsPerAgent: 3,
    checkIns: true,
    checkInMinutes: 20,
    chiefCreates: 'itself',
    newAgentsPerDay: 5,
    teamSize: 12,
    speaksFirst: 'back',
    dailyTip: true,
    ...options.settings,
  };
  const coreSettings: CoreSettings = {
    catchUp: () => settings.catchUp,
    depth: () => settings.depth,
    perHour: () => settings.perHour,
    replyMinutes: () => settings.replyMinutes,
    memoryBudget: () => settings.memoryBudget,
    language: () => settings.language,
    delegationsPerAgent: () => settings.delegationsPerAgent,
    checkIns: () => settings.checkIns,
    checkInMinutes: () => settings.checkInMinutes,
    chiefCreates: () => settings.chiefCreates,
    newAgentsPerDay: () => settings.newAgentsPerDay,
    teamSize: () => settings.teamSize,
    speaksFirst: () => settings.speaksFirst,
    dailyTip: () => settings.dailyTip,
  };
  const core = new AgentsCore({
    db: harness.db,
    dataDir: harness.dir,
    log: silent,
    sessions,
    tools: tools.hub,
    browser: () => options.browser ?? null,
    notify: () => options.notify ?? null,
    settings: coreSettings,
    emit: (event, payload) => events.push({ event, payload }),
    box: testBox,
    trash: null,
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    ...(options.openUrl === undefined ? {} : { openUrl: options.openUrl }),
    ...(options.signInMs === undefined ? {} : { signInMs: options.signInMs }),
    ...(options.keyCheckMs === undefined ? {} : { keyCheckMs: options.keyCheckMs }),
    ...(options.ownAppPort === undefined ? {} : { ownAppPort: options.ownAppPort }),
    ...(options.storeOrigin === undefined ? {} : { storeOrigin: options.storeOrigin }),
    ...(options.storeSleep === undefined ? {} : { storeSleep: options.storeSleep }),
    ...(options.mailServers === undefined ? {} : { mailServers: options.mailServers }),
    ...(options.site === undefined ? {} : { site: options.site }),
    ...(options.code === undefined ? {} : { code: () => options.code ?? null }),
    ...(options.watchFetch === undefined ? {} : { watchFetch: options.watchFetch }),
  });
  const host = core.toolHost();
  const offs = [
    tools.hub.register(memoryToolset(host)),
    tools.hub.register(personToolset(host)),
    tools.hub.register(routinesToolset(host)),
    tools.hub.register(agentsToolset(host)),
    tools.hub.register(
      repliesToolset({
        prepareReply: (agentId, threadId, input, signal) =>
          core.drafts.prepare(agentId, threadId, input, signal),
      }),
    ),
    tools.hub.register(watchesToolset(core.watchTools())),
    sessions.addContributor((thread) => core.contribute(thread)),
  ];
  const waitMs = options.waitMs ?? 2000;
  core.setToolOptions({ person: { waitMs }, agents: { waitMs } });
  await core.start();

  /** Sends to an agent's main conversation and waits for the turn the message started. */
  const say = async (agentId: string, text: string): Promise<TurnOutcome> => {
    const agent = core.require(agentId);
    const threadId =
      agent.mainThreadId ?? (await core.newConversation(agentId, null, true)).thread.id;
    const ended = nextTurn(threadId);
    await core.send(agentId, threadId, text, 'queue');
    return ended;
  };
  const nextTurn = (threadId: string) =>
    new Promise<TurnOutcome>((resolve) => {
      const off = sessions.subscribe(
        (event) => {
          if (event.type !== 'turnEnded') return;
          off();
          resolve(event.outcome);
        },
        { threadId },
      );
    });
  const items = (threadId: string) =>
    sessions.items({ threadId, beforeSeq: null, limit: 500 }).items;

  return {
    core,
    sessions,
    hub: tools.hub,
    harness,
    events,
    settings,
    say,
    nextTurn,
    items,
    /** Stops everything but keeps the data folder: `makeCore({ dir })` starts on it again. */
    close: async () => {
      core.stop();
      for (const off of offs) off();
      await tools.stop();
      await harness.close();
    },
    dispose: async () => {
      core.stop();
      for (const off of offs) off();
      await tools.stop();
      await harness.dispose();
    },
  };
}

/** The engine as other domains see it (the sessions domain's own adapter, for tests and scripts). */
function serviceOf(engine: SessionEngine): SessionsService {
  return {
    providers: () => engine.providers(),
    refreshProviders: () => engine.refreshProviders(),
    controls: (params) => engine.controls(params),
    threads: (params) => engine.threads(params),
    thread: (params) => engine.thread(params),
    createThread: (params) => engine.createThread(params),
    announce: (threadId) => engine.announce(threadId),
    updateThread: (params) => engine.updateThread(params),
    removeThread: (params) => engine.removeThread(params),
    forkThread: (params) => engine.forkThread(params),
    items: (params) => engine.items(params),
    send: (params) => engine.send(params),
    sendAndWait: (params) => engine.sendAndWait(params),
    sendQueued: (params) => engine.sendQueued(params),
    interrupt: (params) => engine.interrupt(params),
    answer: (params) => engine.answer(params),
    settleLapsed: (params) => engine.settleLapsed(params),
    addLapsedCarrier: (carrier) => engine.addLapsedCarrier(carrier),
    editQueued: (params) => engine.editQueued(params),
    limits: () => engine.limits(),
    generate: (request) => engine.generate(request),
    addContributor: (contributor) => engine.addContributor(contributor),
    addTurnNote: (note) => engine.addTurnNote(note),
    addSendGuard: (guard) => engine.addSendGuard(guard),
    ask: (threadId, request, signal) => engine.ask(threadId, request, signal),
    subscribe: (listener, filter) => engine.subscribe(listener, filter),
    isReady: (providerId) => engine.isReady(providerId),
    note: (threadId, notice, replace) => engine.note(threadId, notice, replace ?? null),
    restartSession: (threadId) => engine.restartSession(threadId),
    moveThread: (params) => engine.moveThread(params),
    setOrigin: (threadId, itemId, origin) => engine.setOrigin(threadId, itemId, origin),
  };
}

/**
 * Waits for a condition with short real pauses (demo turns take a few milliseconds). The limit is
 * for a machine that is busy with other work.
 */
export async function until(check: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * What the tools returned in a conversation, as `server.tool: result`: the
 * words written for the model, kept in each tool's card. The agent's own
 * bubbles never carry them (the demo tool answers in a sentence of its own).
 */
export function results(items: readonly Item[]): string[] {
  return items.flatMap((i) => {
    const detail = i.kind === 'tool' ? i.tool.detail : null;
    return i.kind === 'tool' && detail?.type === 'generic'
      ? [`${i.tool.name}: ${detail.output ?? ''}`]
      : [];
  });
}
