import { mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Logger } from '../../node/log';
import {
  AGENT_COLORS,
  AGENT_TOOLS,
  type Agent,
  type AgentColor,
  type AgentConversation,
  type AgentDraft,
  type AgentFolder,
  type AgentMessage,
  type AgentPatch,
  type AgentStatus,
  type AgentsDomain,
  type AgentTool,
  type CreatePrimary,
  type Memory,
  type MemoryKind,
  type Routine,
  type RoutineDraft,
  type RoutinePatch,
  type RoutineRun,
  type RoutineSchedule,
  type SchedulerStatus,
} from '../../shared/agents';
import type { PolicyMode } from '../../shared/browser';
import type { Language } from '../../shared/i18n';
import type {
  Notice,
  ProviderLimits,
  ProviderStatus,
  SessionControl,
  Thread,
} from '../../shared/sessions';
import type { BrowserService } from '../browser/service';
import type { Database } from '../kernel/database';
import type {
  SendRefusal,
  SessionContribution,
  SessionsEvent,
  SessionsService,
  TurnOutcome,
} from '../sessions/engine/service';
import type { ApprovalHandler, ToolsService } from '../tools/types';
import {
  accessRisk,
  asksNothing,
  clampBrowser,
  clampControls,
  clampFolders,
  clampTools,
  safeControls,
} from './access';
import { AppStore, type SecretBox } from './apps';
import { stateWords } from './chief';
import { composeInstructions, purposeOf, type TeamMember } from './instructions';
import { MEMORY_COUNT_LIMIT, MEMORY_TEXT_LIMIT, MemoryStore } from './memory';
import { MessageStore } from './messages';
import { Questions } from './questions';
import { type RoutineRecord, RoutineStore } from './routines';
import {
  describeSchedule,
  isTimeZone,
  nextRun,
  parseSchedule,
  ScheduleError,
  systemTimeZone,
} from './schedule';
import { realClock, Scheduler, type SchedulerClock } from './scheduler';
import type { NotifyService } from './services';
import { abilitiesOf, StatusTracker } from './status';
import { AgentStore } from './store';
import { agentStrings } from './strings';
import type { AgentToolHost, RoutineInput } from './toolsets';

type Events = AgentsDomain['events'];

/** A refusal with a code the interface can act on; the message is for people and models. */
export class AgentsError extends Error {
  override readonly name = 'AgentsError';
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface CoreSettings {
  catchUp(): boolean;
  depth(): number;
  perHour(): number;
  replyMinutes(): number;
  memoryBudget(): number;
  language(): Language;
}

export interface CoreOptions {
  readonly db: Database;
  readonly dataDir: string;
  readonly log: Logger;
  readonly sessions: SessionsService;
  readonly tools: ToolsService;
  /** `null` (or a throw) while no browser domain provides one. */
  readonly browser: () => BrowserService | null;
  readonly notify: () => NotifyService | null;
  readonly settings: CoreSettings;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly box: SecretBox | null;
  readonly trash: ((path: string) => Promise<void>) | null;
  readonly clock?: SchedulerClock;
}

const NAME_LIMIT = 40;
const ROLE_LIMIT = 120;
const ROUTINE_NAME_LIMIT = 80;
const INSTRUCTIONS_LIMIT = 20_000;
const ROUTINE_TEXT_LIMIT = 4000;
const MESSAGE_LIMIT = 8000;
const AGENT_LIMIT = 200;
const ROUTINES_PER_AGENT = 50;
const CONSENT_KEY = 'routinesConsented';

/** Text that looks like a credential is never remembered. */
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\b(ghp|gho|ghs|github_pat|glpat|xox[abpr])[-_][A-Za-z0-9_-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\b(password|passwd|contraseña)\s*[:=]\s*\S+/i,
];

export function looksSecret(text: string): boolean {
  return SECRET_SHAPES.some((shape) => shape.test(text));
}

function clean(text: unknown, limit: number, what: string, required = true): string {
  const value = typeof text === 'string' ? text.trim() : '';
  if (required && value === '') throw new AgentsError('agents.invalid', `${what} is empty`);
  if (value.length > limit) {
    throw new AgentsError('agents.invalid', `${what} is longer than ${limit} characters`);
  }
  return value;
}

function scheduleHelp(error: unknown): string {
  if (!(error instanceof ScheduleError)) {
    return error instanceof Error ? error.message : String(error);
  }
  switch (error.code) {
    case 'interval':
      return 'every must be 5 minutes to 7 days (minutes ≥ 5, hours ≥ 1)';
    case 'time':
      return `times are local HH:mm, and from/to come together and differ (${error.detail})`;
    case 'date':
      return `at is a local date and time, YYYY-MM-DDTHH:mm (${error.detail})`;
    case 'days':
      return 'days are 0 (Sunday) to 6 (Saturday), at least one';
    case 'day':
      return 'day is the day of the month, 1 to 31';
    case 'cron':
      return `the cron expression is not valid (${error.detail})`;
    case 'zone':
      return `unknown time zone ${error.detail}`;
    case 'never':
      return 'this schedule never runs';
    default:
      return `the schedule is not valid (${error.detail})`;
  }
}

/**
 * The agents domain's work: agents and their conversations, memory,
 * questions, messages between agents, routines and connected apps. The RPC
 * layer (`index.ts`) checks shapes and hands over; this class keeps the rules.
 */
export class AgentsCore {
  readonly store: AgentStore;
  readonly memories: MemoryStore;
  readonly routines: RoutineStore;
  readonly messages: MessageStore;
  readonly apps: AppStore;
  readonly questions: Questions;
  readonly status: StatusTracker;
  readonly scheduler: Scheduler;
  readonly #o: CoreOptions;
  readonly #clock: SchedulerClock;
  readonly #providers = new Map<string, ProviderStatus>();
  #stopped = false;
  readonly #threadAgent = new Map<string, string | null>();
  readonly #lastTurn = new Map<string, TurnOutcome['status']>();
  readonly #listeners = new Set<(event: { id: string; agent: Agent | null }) => void>();
  readonly #inlineReplies = new Set<string>();
  readonly #offs: (() => void)[] = [];

  constructor(options: CoreOptions) {
    this.#o = options;
    this.#clock = options.clock ?? realClock;
    this.store = new AgentStore(options.db);
    this.memories = new MemoryStore(options.db);
    this.routines = new RoutineStore(options.db);
    this.messages = new MessageStore(options.db);
    this.apps = new AppStore(options.db, options.box);
    const sessions = options.sessions;
    this.questions = new Questions(options.db, {
      ask: (threadId, request, signal) => sessions.ask(threadId, request, signal),
      deliver: async (threadId, text, origin) => {
        const agentId = this.#agentOfThread(threadId);
        const agent = agentId === null ? null : this.store.get(agentId);
        if (agent === null || agent.paused) return;
        await sessions.send({ threadId, text, attachments: [], whenBusy: 'queue', origin });
      },
      note: (threadId, notice, replace) => sessions.note(threadId, notice, replace),
      lastTurn: (threadId) => this.#lastTurn.get(threadId) ?? null,
      emit: (question) => {
        options.emit('questionChanged', question);
        this.status.update(question.agentId);
      },
      now: () => this.#clock.now(),
      words: {
        open: (text) => this.#words().questionOpen(text),
        answered: (text, answer) => this.#words().questionAnswered(text, answer),
        dismissed: (text) => this.#words().questionDismissed(text),
      },
    });
    this.status = new StatusTracker(
      {
        agent: (id) => this.store.get(id),
        threads: (agentId) => this.#threads(agentId, false),
        provider: (id) => this.#providers.get(id) ?? null,
        limits: (providerId) =>
          sessions.limits().find((l: ProviderLimits) => l.providerId === providerId) ?? null,
        questions: (agentId) => this.questions.pending(agentId),
        tabs: (agentId) => this.#browser()?.tabs(`agent:${agentId}`) ?? [],
        browserAvailable: () => this.#browser()?.available === true,
      },
      (status) => options.emit('statusChanged', status),
    );
    this.scheduler = new Scheduler(
      {
        routines: () => this.routines.schedulable(),
        get: (id) => this.routines.get(id),
        save: (record) => this.routines.save(record),
        addRun: (run) => this.routines.addRun(run),
        saveRun: (run) => this.routines.saveRun(run),
        run: (routine, _run, progress) => this.#runRoutine(routine, progress),
        catchUp: () => options.settings.catchUp(),
        onAutoPaused: (routine) => this.#autoPaused(routine),
        onRoutine: (routine) => options.emit('routineChanged', this.#routine(routine)),
        onRun: (run) => options.emit('runChanged', run),
        onStatus: () => options.emit('schedulerChanged', this.schedulerStatus()),
      },
      this.#clock,
    );
  }

  /** Subscribes to the engine and the browser, recovers what a previous host left, starts the scheduler. */
  async start(): Promise<void> {
    const sessions = this.#o.sessions;
    this.#offs.push(sessions.subscribe((event) => this.#onSessions(event)));
    // A paused agent refuses every message, whichever way it comes in.
    this.#offs.push(sessions.addSendGuard((thread) => this.#refusal(thread)));
    const browser = this.#browser();
    if (browser !== null) {
      this.#offs.push(
        browser.subscribe((event) => {
          if (event.profile.startsWith('agent:')) this.status.update(event.profile.slice(6));
        }),
      );
    }
    // Not awaited: the first look at the installed tools can take many seconds, and the
    // app must not wait for it to start. What it finds also arrives as `providersChanged`.
    void sessions.providers().then(
      (providers) => {
        if (this.#stopped) return;
        for (const provider of providers) {
          if (!this.#providers.has(provider.id)) this.#providers.set(provider.id, provider);
        }
        for (const agent of this.store.list()) this.status.update(agent.id);
      },
      (error: unknown) => {
        if (!this.#stopped) this.#o.log.warn('providers unavailable', { error });
      },
    );
    this.questions.recover();
    const now = this.#clock.now();
    for (const message of this.messages.abandon(now)) this.#o.emit('messageChanged', message);
    for (const run of this.routines.unfinishedRuns()) {
      this.routines.saveRun({ ...run, outcome: 'interrupted', endedAt: now });
    }
    this.scheduler.start();
  }

  /** Why an agent's thread takes no message now, in words that read as its state. */
  #refusal(thread: Thread): SendRefusal | null {
    if (thread.scope.kind !== 'agent') return null;
    const agent = this.store.get(thread.scope.agentId);
    if (agent === null || !agent.paused) return null;
    return { code: 'agents.paused', message: this.#words().paused(agent.name) };
  }

  stop(): void {
    this.#stopped = true;
    this.scheduler.stop();
    for (const off of this.#offs.splice(0)) off();
  }

  subscribe(listener: (event: { id: string; agent: Agent | null }) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // ------------------------------------------------------------------ agents

  list(): Agent[] {
    return this.store.list();
  }

  get(id: string): Agent | null {
    return this.store.get(id);
  }

  require(id: string): Agent {
    const agent = this.store.get(id);
    if (agent === null) throw new AgentsError('agents.not_found', `No agent ${id}`);
    return agent;
  }

  async create(draft: AgentDraft, creator: Agent | null = null): Promise<Agent> {
    if (this.store.list().length >= AGENT_LIMIT) {
      throw new AgentsError('agents.limit', `At most ${AGENT_LIMIT} agents`);
    }
    const name = clean(draft.name, NAME_LIMIT, 'The name');
    const controls = await this.#controlsOf(draft.providerId, draft.controls);
    let values = safeControls(controls, draft.controls);
    let browserMode: PolicyMode = draft.browserMode ?? 'guided';
    let tools = Object.fromEntries(
      AGENT_TOOLS.map((tool) => [tool, draft.tools?.[tool] ?? true]),
    ) as Record<AgentTool, boolean>;
    let folders = this.#folders(draft.folders);
    if (creator !== null) {
      // Never more than the agent that made it.
      const creatorControls = await this.#controlsOf(creator.providerId, creator.controls);
      values = clampControls(controls, values, accessRisk(creatorControls, creator.controls));
      browserMode = clampBrowser(browserMode, creator.browserMode);
      tools = clampTools(tools, creator.tools);
      folders = clampFolders(folders, creator);
    }
    const id = crypto.randomUUID();
    const now = this.#clock.now();
    const workspace = join(this.#o.dataDir, 'agents', id, 'workspace');
    mkdirSync(workspace, { recursive: true });
    const order = this.store.nextOrder();
    const agent: Agent = {
      id,
      name,
      role: clean(draft.role, ROLE_LIMIT, 'The role', false),
      color: draft.color ?? (AGENT_COLORS[order % AGENT_COLORS.length] as AgentColor),
      faceSeed: draft.faceSeed ?? crypto.randomUUID().slice(0, 8),
      instructions: clean(draft.instructions, INSTRUCTIONS_LIMIT, 'The instructions', false),
      providerId: draft.providerId,
      controls: values,
      browserMode,
      tools,
      workspace,
      folders,
      mainThreadId: null,
      createdBy: creator?.id ?? null,
      paused: false,
      pinned: false,
      order,
      createdAt: now,
      updatedAt: now,
      primary: false,
    };
    this.store.insert(agent);
    this.#changed(agent);
    this.#teamChanged(agent.id);
    return agent;
  }

  // ---------------------------------------------------------- chief of staff

  /** The agent that leads the others, if one does. */
  primary(): Agent | null {
    return this.store.primary();
  }

  /**
   * Moves the lead to an agent (or to none). Both sessions restart at their
   * next message, so the team and the team tools follow the role; the
   * briefing routine moves with it. Open delegations stay with the agent
   * that made them.
   */
  setPrimary(id: string | null): Agent | null {
    const before = this.store.primary();
    if (id !== null) this.require(id);
    if ((before?.id ?? null) === id) return before;
    const now = this.#clock.now();
    this.store.setPrimary(id, now);
    for (const hook of this.#onLeadChange) hook(before?.id ?? null, id);
    for (const agentId of [before?.id ?? null, id]) {
      if (agentId === null) continue;
      for (const thread of this.#threads(agentId, false)) this.#restart(thread.id);
      const agent = this.store.get(agentId);
      if (agent !== null) this.#changed(agent);
    }
    return id === null ? null : this.store.get(id);
  }

  /** The chief of staff from the app's template, in the person's language, made the lead. */
  async createPrimary(input: CreatePrimary): Promise<Agent> {
    const words = this.#words();
    const controls = await this.carefulControls(input.providerId, input.controls);
    const created = await this.create({
      name: input.name === null || input.name.trim() === '' ? words.chiefName : input.name,
      role: words.chiefRole,
      color: null,
      faceSeed: null,
      instructions: words.chiefInstructions,
      providerId: input.providerId,
      controls,
      browserMode: 'guided',
      // Its work is leading: the team tools, memory and routines; no browser until the person adds it.
      tools: { browser: false, memory: true, routines: true, agents: true, apps: false },
      folders: [],
    });
    return this.setPrimary(created.id) ?? created;
  }

  /** Hooks other parts of the engine add for a change of lead (the briefing routine moves). */
  readonly #onLeadChange: ((from: string | null, to: string | null) => void)[] = [];

  onLeadChange(hook: (from: string | null, to: string | null) => void): void {
    this.#onLeadChange.push(hook);
  }

  /** The team as the chief of staff is told about it when its session starts. */
  teamOf(chief: Agent): TeamMember[] {
    return this.store
      .list()
      .filter((agent) => agent.id !== chief.id)
      .map((agent) => ({
        name: agent.name,
        role: agent.role,
        purpose: purposeOf(agent.instructions),
        state: stateWords(this.status.get(agent.id)),
      }));
  }

  /**
   * The roster changed (an agent came, went, was renamed or reshaped, paused
   * or resumed): the chief's sessions restart at their next message so its
   * instructions carry the team as it is.
   */
  #teamChanged(changedId: string): void {
    const chief = this.store.primary();
    if (chief === null || chief.id === changedId) return;
    for (const thread of this.#threads(chief.id, false)) this.#restart(thread.id);
  }

  /** The values with every access control at the tool's careful option (an imported agent). */
  async carefulControls(
    providerId: string,
    requested: Readonly<Record<string, string>>,
  ): Promise<Record<string, string>> {
    const controls = await this.#controlsOf(providerId, requested);
    return clampControls(controls, safeControls(controls, requested), 0);
  }

  async update(id: string, patch: AgentPatch): Promise<Agent> {
    const agent = this.require(id);
    const providerChanged = patch.providerId !== null && patch.providerId !== agent.providerId;
    const providerId = patch.providerId ?? agent.providerId;
    let controls = agent.controls;
    if (providerChanged || patch.controls !== null) {
      const requested = providerChanged
        ? (patch.controls ?? {})
        : { ...agent.controls, ...(patch.controls ?? {}) };
      controls = safeControls(await this.#controlsOf(providerId, requested), requested);
    }
    const tools =
      patch.tools === null
        ? agent.tools
        : (Object.fromEntries(
            AGENT_TOOLS.map((tool) => [tool, patch.tools?.[tool] ?? agent.tools[tool]]),
          ) as Record<AgentTool, boolean>);
    const updated: Agent = {
      ...agent,
      name: patch.name === null ? agent.name : clean(patch.name, NAME_LIMIT, 'The name'),
      role: patch.role === null ? agent.role : clean(patch.role, ROLE_LIMIT, 'The role', false),
      color: patch.color ?? agent.color,
      faceSeed: patch.faceSeed ?? agent.faceSeed,
      instructions:
        patch.instructions === null
          ? agent.instructions
          : clean(patch.instructions, INSTRUCTIONS_LIMIT, 'The instructions', false),
      providerId,
      controls,
      browserMode: patch.browserMode ?? agent.browserMode,
      tools,
      folders: patch.folders === null ? agent.folders : this.#folders(patch.folders),
      pinned: patch.pinned ?? agent.pinned,
      mainThreadId: providerChanged ? null : agent.mainThreadId,
      updatedAt: this.#clock.now(),
    };
    this.store.save(updated);
    const threads = this.#threads(id, false);
    if (providerChanged && agent.mainThreadId !== null) {
      // Conversations stay on the tool they began with: a new main one starts on the new tool.
      await this.#archive(agent.mainThreadId, true).catch(() => undefined);
    } else if (patch.controls !== null) {
      for (const thread of threads) {
        if (thread.providerId !== providerId) continue;
        await this.#o.sessions
          .updateThread({
            id: thread.id,
            title: null,
            controls,
            cwd: null,
            archived: null,
            unread: null,
          })
          .catch((error: unknown) => this.#o.log.warn('controls not applied', { error }));
      }
    }
    const reshaped =
      patch.name !== null ||
      patch.role !== null ||
      patch.instructions !== null ||
      patch.tools !== null ||
      patch.browserMode !== null ||
      patch.folders !== null;
    if (reshaped) {
      // The next message starts a session with the new identity and tools.
      for (const thread of threads) this.#restart(thread.id);
    }
    this.#changed(updated);
    if (patch.name !== null || patch.role !== null || patch.instructions !== null) {
      this.#teamChanged(id);
    }
    return this.store.get(id) ?? updated;
  }

  reorder(ids: readonly string[]): Agent[] {
    const known = new Set(this.store.list().map((a) => a.id));
    const order = ids.filter((id) => known.has(id));
    for (const id of known) if (!order.includes(id)) order.push(id);
    this.store.setOrder(order, this.#clock.now());
    const agents = this.store.list();
    for (const agent of agents) this.#o.emit('changed', agent);
    return agents;
  }

  async duplicate(id: string): Promise<Agent> {
    const agent = this.require(id);
    const creator = agent.createdBy === null ? null : this.store.get(agent.createdBy);
    return this.create(
      {
        name: `${agent.name} 2`.slice(0, NAME_LIMIT),
        role: agent.role,
        color: agent.color,
        faceSeed: null,
        instructions: agent.instructions,
        providerId: agent.providerId,
        controls: agent.controls,
        browserMode: agent.browserMode,
        tools: agent.tools,
        folders: agent.folders,
      },
      // A copy of an agent made by an agent keeps the same ceiling.
      creator,
    );
  }

  async remove(id: string, workspace: 'keep' | 'trash', clearBrowser: boolean): Promise<void> {
    const agent = this.require(id);
    await this.#stopAgent(agent);
    const routines = this.routines.list(id);
    for (const thread of [...this.#threads(id, false), ...this.#threads(id, true)]) {
      await this.#o.sessions.removeThread({ id: thread.id }).catch(() => undefined);
    }
    await this.#browser()
      ?.closeProfile(`agent:${id}`, { clear: clearBrowser })
      .catch((error: unknown) => this.#o.log.warn('browser profile not closed', { error }));
    this.store.remove(id);
    this.#teamChanged(id);
    if (this.apps.forget(`agent:${id}`)) this.#o.emit('appsChanged', this.apps.list());
    for (const routine of routines) this.#o.emit('routineRemoved', { id: routine.id, agentId: id });
    this.scheduler.refresh();
    this.status.forget(id);
    if (workspace === 'trash' && this.#o.trash !== null) {
      const root = resolve(this.#o.dataDir, 'agents');
      const folder = resolve(root, id);
      if (folder.startsWith(`${root}${sep}`)) {
        await this.#o
          .trash(folder)
          .catch((error: unknown) =>
            this.#o.log.warn('workspace not moved to the recycle bin', { error }),
          );
      }
    }
    this.#o.emit('removed', { id });
    for (const listener of [...this.#listeners]) listener({ id, agent: null });
  }

  async pause(id: string): Promise<Agent> {
    const agent = this.require(id);
    if (agent.paused) return agent;
    const paused: Agent = { ...agent, paused: true, updatedAt: this.#clock.now() };
    this.store.save(paused);
    await this.#stopAgent(paused);
    this.scheduler.refresh();
    for (const routine of this.routines.list(id)) {
      this.#o.emit('routineChanged', this.#routine(routine));
    }
    this.#changed(paused);
    this.#teamChanged(id);
    return this.store.get(id) ?? paused;
  }

  resume(id: string): Agent {
    const agent = this.require(id);
    if (!agent.paused) return agent;
    const resumed: Agent = { ...agent, paused: false, updatedAt: this.#clock.now() };
    this.store.save(resumed);
    // Times that passed while paused are not missed: they were not wanted.
    for (const routine of this.routines.list(id)) {
      if (!routine.active) continue;
      const scheduled = this.scheduler.schedule({ ...routine, nextRunAt: null });
      this.#o.emit('routineChanged', this.#routine(scheduled));
    }
    this.#changed(resumed);
    this.#teamChanged(id);
    return this.store.get(id) ?? resumed;
  }

  statuses(): AgentStatus[] {
    return this.store
      .list()
      .map((agent) => this.status.get(agent.id))
      .filter((s): s is AgentStatus => s !== null);
  }

  // ----------------------------------------------------------- conversations

  conversations(agentId: string, archived: boolean): AgentConversation[] {
    const agent = this.require(agentId);
    const routines = this.routines.list(agentId);
    return this.#threads(agentId, archived).map((thread) =>
      this.#conversation(agent, thread, routines),
    );
  }

  async newConversation(
    agentId: string,
    title: string | null,
    main: boolean,
  ): Promise<AgentConversation> {
    const agent = this.require(agentId);
    const thread = await this.#createThread(agent, title);
    if (!main) return { thread, main: false, routineId: null };
    if (agent.mainThreadId !== null) {
      await this.#archive(agent.mainThreadId, true).catch(() => undefined);
    }
    const updated: Agent = { ...agent, mainThreadId: thread.id, updatedAt: this.#clock.now() };
    this.store.save(updated);
    this.#changed(updated);
    return { thread, main: true, routineId: null };
  }

  async archiveConversation(threadId: string, archived: boolean): Promise<AgentConversation> {
    const agentId = this.#agentOfThread(threadId);
    if (agentId === null) {
      throw new AgentsError('agents.not_found', `No agent conversation ${threadId}`);
    }
    const agent = this.require(agentId);
    const thread = await this.#archive(threadId, archived);
    if (archived && agent.mainThreadId === threadId) {
      const updated: Agent = { ...agent, mainThreadId: null, updatedAt: this.#clock.now() };
      this.store.save(updated);
      this.#changed(updated);
    }
    return this.#conversation(this.require(agentId), thread, this.routines.list(agentId));
  }

  async send(
    agentId: string,
    threadId: string | null,
    text: string,
    whenBusy: 'auto' | 'queue' | 'steer',
  ): Promise<{ threadId: string; turnId: string | null; queuedId: string | null }> {
    const agent = this.require(agentId);
    if (agent.paused) throw new AgentsError('agents.paused', this.#words().paused(agent.name));
    const target =
      threadId === null
        ? (await this.#ensureMain(agent)).id
        : this.#requireThreadOf(agentId, threadId);
    const sent = await this.#o.sessions.send({ threadId: target, text, attachments: [], whenBusy });
    return { threadId: target, ...sent };
  }

  /** The instructions the agent's next session gets. */
  instructionsOf(agent: Agent, subject: string | null): string {
    const provider = this.#providers.get(agent.providerId) ?? null;
    const abilities = abilitiesOf(agent, provider, this.#browser()?.available === true);
    const can = (id: string) => abilities.find((a) => a.id === id)?.available === true;
    const toolsMissing = can('person')
      ? null
      : (abilities.find((a) => a.id === 'person')?.reason ?? null);
    const apps = can('apps')
      ? this.apps.grantedTo([`agent:${agent.id}`]).map((app) => app.name)
      : [];
    const memories = can('memory')
      ? this.memories.forInstructions(agent.id, subject, this.#o.settings.memoryBudget())
      : { included: [], omitted: 0 };
    return composeInstructions({
      agent,
      now: this.#clock.now(),
      timeZone: systemTimeZone(),
      language: this.#o.settings.language(),
      tools: {
        memory: can('memory'),
        browser: can('browser'),
        routines: can('routines'),
        agents: can('agents'),
        person: can('person'),
        apps,
      },
      toolsMissing,
      memories,
      team: agent.primary ? { members: this.teamOf(agent), tools: can('agents') } : null,
    });
  }

  /**
   * Session parts for a thread: an agent's identity, memory and tools for its
   * conversations; connected apps granted to a Code thread.
   */
  async contribute(thread: Thread): Promise<SessionContribution | null> {
    const provider = await this.#provider(thread.providerId);
    const toolsOk = provider?.capabilities.includes('tools') === true;
    if (thread.scope.kind !== 'agent') {
      // A Code thread's apps; the relayed ones under their own key, beside the
      // thread's other grant (the browser's `thread:<id>`).
      const key = `apps:thread:${thread.id}`;
      const granted = toolsOk ? this.apps.grantedTo([`thread:${thread.id}`]) : [];
      const { servers, relays } = await this.apps.servers(granted);
      if (relays.length === 0) this.#o.tools.revoke(key);
      else {
        const grant = await this.#o.tools.grant({
          sessionKey: key,
          toolsets: [],
          relays,
          label: thread.title,
          threadId: thread.id,
        });
        servers.push(...grant.servers);
      }
      return servers.length === 0 ? null : { toolServers: servers };
    }
    const agent = this.store.get(thread.scope.agentId);
    if (agent === null) return null;
    this.#threadAgent.set(thread.id, agent.id);
    const subject = [thread.title, thread.preview ?? ''].join(' ').trim();
    const instructions =
      provider?.capabilities.includes('instructions') === true
        ? this.instructionsOf(agent, subject === '' ? null : subject)
        : null;
    const additionalDirectories = agent.folders.map((folder) => folder.path);
    if (!toolsOk || agent.paused) return { instructions, additionalDirectories };
    const browser = this.#browser();
    const toolsets = ['person'];
    if (agent.tools.memory) toolsets.push('memory');
    if (agent.tools.routines) toolsets.push('routines');
    if (agent.tools.agents) toolsets.push('agents');
    const withBrowser = agent.tools.browser && browser?.available === true;
    if (withBrowser) toolsets.push('browser');
    const apps = agent.tools.apps
      ? await this.apps.servers(this.apps.grantedTo([`agent:${agent.id}`, `thread:${thread.id}`]))
      : { servers: [], relays: [] };
    const grant = await this.#o.tools.grant({
      sessionKey: `thread:${thread.id}`,
      toolsets,
      label: agent.name,
      threadId: thread.id,
      agentId: agent.id,
      options: {
        ...this.#toolOptions,
        ...(withBrowser
          ? {
              browser: {
                profile: `agent:${agent.id}`,
                mode: agent.browserMode,
                evaluate: false,
                uploadRoots: [agent.workspace, ...additionalDirectories],
              },
            }
          : {}),
      },
      requestApproval: this.#askInThread(thread.id),
      relays: apps.relays,
    });
    return {
      instructions,
      toolServers: [...grant.servers, ...apps.servers],
      additionalDirectories,
    };
  }

  /** Options for the agent toolsets in every grant (tests shorten the waits). */
  #toolOptions: Readonly<Record<string, unknown>> = {};

  setToolOptions(options: Readonly<Record<string, unknown>>): void {
    this.#toolOptions = options;
  }

  // ------------------------------------------------------------------ memory

  addMemory(agentId: string, text: string, kind: MemoryKind): Memory {
    this.require(agentId);
    const value = clean(text, MEMORY_TEXT_LIMIT, 'The fact');
    if (this.memories.count(agentId) >= MEMORY_COUNT_LIMIT) {
      throw new AgentsError('agents.limit', `At most ${MEMORY_COUNT_LIMIT} facts per agent`);
    }
    const memory = this.memories.add({
      agentId,
      text: value,
      kind,
      origin: 'person',
      threadId: null,
      now: this.#clock.now(),
    });
    this.#o.emit('memoryChanged', { agentId, id: memory.id, memory });
    return memory;
  }

  updateMemory(id: string, text: string | null, kind: MemoryKind | null): Memory {
    const value = text === null ? null : clean(text, MEMORY_TEXT_LIMIT, 'The fact');
    const memory = this.memories.update(id, { text: value, kind }, this.#clock.now());
    if (memory === null) throw new AgentsError('agents.not_found', `No fact ${id}`);
    this.#o.emit('memoryChanged', { agentId: memory.agentId, id, memory });
    return memory;
  }

  removeMemory(id: string): void {
    const memory = this.memories.remove(id);
    if (memory === null) return;
    this.#o.emit('memoryChanged', { agentId: memory.agentId, id, memory: null });
  }

  /** Undoes a `remember`: the fact goes, and its notice says it was forgotten again. */
  undoRemember(id: string): void {
    const notice = this.memories.noticeItem(id);
    const memory = this.memories.remove(id);
    if (memory === null) return;
    if (notice !== null && memory.threadId !== null) {
      this.#note(
        memory.threadId,
        {
          level: 'info',
          code: 'agentRemembered',
          text: this.#words().rememberUndone(memory.text),
          resetsAt: null,
          subject: { kind: 'memory', id },
        },
        notice,
      );
    }
    this.#o.emit('memoryChanged', { agentId: memory.agentId, id, memory: null });
  }

  // ---------------------------------------------------------------- routines

  routineList(agentId: string | null): Routine[] {
    return this.routines.list(agentId).map((record) => this.#routine(record));
  }

  createRoutine(draft: RoutineDraft, createdBy: 'person' | 'agent' = 'person'): Routine {
    const agent = this.require(draft.agentId);
    if (this.routines.list(agent.id).length >= ROUTINES_PER_AGENT) {
      throw new AgentsError('agents.limit', `At most ${ROUTINES_PER_AGENT} routines per agent`);
    }
    const now = this.#clock.now();
    const record: RoutineRecord = {
      id: crypto.randomUUID(),
      agentId: agent.id,
      name: clean(draft.name, ROUTINE_NAME_LIMIT, 'The name'),
      instruction: clean(draft.instruction, ROUTINE_TEXT_LIMIT, 'The instruction'),
      schedule: this.#schedule(draft.schedule),
      timeZone: this.#zone(draft.timeZone),
      target: draft.target === 'own' ? 'own' : 'main',
      threadId: null,
      active: true,
      pausedReason: null,
      createdBy,
      anchor: now,
      nextRunAt: null,
      lastRunAt: null,
      lastOutcome: null,
      failures: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.#checkRuns(record);
    this.routines.insert(record);
    if (createdBy === 'person') this.store.setState(CONSENT_KEY, '1');
    const scheduled = agent.paused ? record : this.scheduler.schedule(record);
    const routine = this.#routine(scheduled);
    this.#o.emit('routineChanged', routine);
    return routine;
  }

  updateRoutine(id: string, patch: RoutinePatch): Routine {
    const current = this.#requireRoutine(id);
    const target = patch.target ?? current.target;
    const record: RoutineRecord = {
      ...current,
      name: patch.name === null ? current.name : clean(patch.name, ROUTINE_NAME_LIMIT, 'The name'),
      instruction:
        patch.instruction === null
          ? current.instruction
          : clean(patch.instruction, ROUTINE_TEXT_LIMIT, 'The instruction'),
      schedule: patch.schedule === null ? current.schedule : this.#schedule(patch.schedule),
      timeZone: patch.timeZone === null ? current.timeZone : this.#zone(patch.timeZone),
      target,
      threadId: target === 'main' ? null : current.threadId,
      updatedAt: this.#clock.now(),
    };
    this.#checkRuns(record);
    const reanchor = patch.schedule !== null || patch.timeZone !== null;
    const agent = this.require(current.agentId);
    let saved = record;
    if (agent.paused || !record.active) this.routines.save(record);
    else saved = this.scheduler.schedule({ ...record, nextRunAt: null }, { reanchor });
    const routine = this.#routine(saved);
    this.#o.emit('routineChanged', routine);
    return routine;
  }

  removeRoutine(id: string): void {
    const routine = this.routines.get(id);
    if (routine === null) return;
    this.routines.remove(id);
    this.scheduler.refresh();
    this.#o.emit('routineRemoved', { id, agentId: routine.agentId });
  }

  setRoutineActive(id: string, active: boolean, by: 'person' | 'agent' = 'person'): Routine {
    const current = this.#requireRoutine(id);
    let record: RoutineRecord;
    if (active) {
      record = { ...current, active: true, pausedReason: null, failures: 0, nextRunAt: null };
      this.#checkRuns(record);
      if (this.require(current.agentId).paused) this.routines.save(record);
      else record = this.scheduler.schedule(record, { reanchor: true });
    } else {
      record = { ...current, active: false, pausedReason: by, nextRunAt: null };
      this.routines.save(record);
      this.scheduler.refresh();
    }
    const routine = this.#routine(record);
    this.#o.emit('routineChanged', routine);
    return routine;
  }

  runRoutine(id: string): RoutineRun {
    const record = this.#requireRoutine(id);
    const agent = this.require(record.agentId);
    if (agent.paused) throw new AgentsError('agents.paused', this.#words().paused(agent.name));
    const run = this.scheduler.runNow(record);
    if (run === null) throw new AgentsError('agents.routine_running', 'The routine is running');
    return run;
  }

  schedulerStatus(): SchedulerStatus {
    return {
      runningSince: this.scheduler.startedAt,
      nextRun: this.scheduler.next(),
      activeRoutines: this.routines.schedulable().length,
      catchUp: this.#o.settings.catchUp(),
      consented: this.store.state(CONSENT_KEY) === '1',
    };
  }

  /** A schedule checked for a form's preview. */
  previewProbe(
    raw: unknown,
    timeZone: string | null,
  ): { schedule: RoutineSchedule; timeZone: string } {
    return { schedule: this.#schedule(raw), timeZone: this.#zone(timeZone) };
  }

  describe(routine: Routine | RoutineRecord): string {
    return describeSchedule(routine.schedule, routine.timeZone);
  }

  // -------------------------------------------------------------------- apps

  /** Restarts the sessions an app grant reaches, so the change applies at their next message. */
  appGrantChanged(target: string): void {
    if (target.startsWith('thread:')) {
      this.#restart(target.slice(7));
      return;
    }
    if (target.startsWith('agent:')) {
      for (const thread of this.#threads(target.slice(6), false)) this.#restart(thread.id);
    }
  }

  provider(id: string): Promise<ProviderStatus | null> {
    return this.#provider(id);
  }

  // -------------------------------------------------------------- tool host

  /** What the agent toolsets call. Refusals come back as messages the model can act on. */
  toolHost(): AgentToolHost {
    return {
      remember: (agentId, threadId, text, kind) => this.#remember(agentId, threadId, text, kind),
      recall: (agentId, query, limit) => {
        const found = this.memories.list(agentId, query, limit, 0).memories;
        this.memories.markUsed(
          found.map((m) => m.id),
          this.#clock.now(),
        );
        return found;
      },
      forget: (agentId, threadId, id) => {
        const memory = this.memories.get(id);
        if (memory === null || memory.agentId !== agentId) return null;
        this.memories.remove(id);
        if (threadId !== null) {
          this.#note(threadId, {
            level: 'info',
            code: 'agentForgot',
            text: this.#words().forgot(memory.text),
            resetsAt: null,
            subject: null,
          });
        }
        this.#o.emit('memoryChanged', { agentId, id, memory: null });
        return memory;
      },
      ask: (input) => this.questions.ask(input),
      notify: (agentId, threadId, text) => this.#notify(agentId, threadId, text, 'normal'),
      routines: (agentId) => this.routineList(agentId),
      describe: (routine) => this.describe(routine),
      createRoutine: (agentId, threadId, input, signal) =>
        this.#agentCreatesRoutine(agentId, threadId, input, signal),
      updateRoutine: (agentId, threadId, id, input, signal) =>
        this.#agentUpdatesRoutine(agentId, threadId, id, input, signal),
      pauseRoutine: (agentId, id, paused) => {
        this.#ownRoutine(agentId, id);
        return this.setRoutineActive(id, !paused, 'agent');
      },
      deleteRoutine: (agentId, id) => {
        this.#ownRoutine(agentId, id);
        this.removeRoutine(id);
      },
      agents: (agentId) =>
        this.store
          .list()
          .filter((agent) => agent.id !== agentId)
          .map((agent) => ({
            id: agent.id,
            name: agent.name,
            role: agent.role,
            paused: agent.paused,
            busy: this.#threads(agent.id, false).some(
              (t) => t.state === 'running' || t.state === 'waiting',
            ),
          })),
      sendMessage: (input) => this.#sendMessage(input),
      createAgent: (agentId, threadId, input, signal) =>
        this.#agentCreatesAgent(agentId, threadId, input, signal),
    };
  }

  // -------------------------------------------------------------- internals

  #words() {
    return agentStrings[this.#o.settings.language()];
  }

  #browser(): BrowserService | null {
    try {
      const browser = this.#o.browser();
      if (browser === null) return null;
      // A lazy service proxy throws on first use when nobody provides it.
      void browser.available;
      return browser;
    } catch {
      return null;
    }
  }

  #changed(saved: Agent): void {
    // Read back: the lead is kept apart from the other fields (see AgentStore.save).
    const agent = this.store.get(saved.id) ?? saved;
    this.#o.emit('changed', agent);
    this.status.update(agent.id);
    for (const listener of [...this.#listeners]) listener({ id: agent.id, agent });
  }

  async #provider(id: string): Promise<ProviderStatus | null> {
    const known = this.#providers.get(id);
    if (known !== undefined) return known;
    try {
      for (const provider of await this.#o.sessions.providers()) {
        this.#providers.set(provider.id, provider);
      }
    } catch {}
    return this.#providers.get(id) ?? null;
  }

  async #controlsOf(
    providerId: string,
    values: Readonly<Record<string, string>>,
  ): Promise<readonly SessionControl[]> {
    try {
      return await this.#o.sessions.controls({ providerId, values });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new AgentsError(
        'agents.provider',
        `The tool ${providerId} is not available: ${reason}`,
      );
    }
  }

  #folders(folders: readonly AgentFolder[]): AgentFolder[] {
    const seen = new Set<string>();
    const result: AgentFolder[] = [];
    for (const folder of folders) {
      const path = typeof folder.path === 'string' ? folder.path.trim() : '';
      if (path === '' || !(path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path))) {
        throw new AgentsError('agents.invalid', `A folder must be an absolute path: ${path}`);
      }
      const key = path.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        path,
        projectId: typeof folder.projectId === 'string' ? folder.projectId : null,
      });
    }
    return result;
  }

  #threads(agentId: string, archived: boolean): readonly Thread[] {
    const threads = this.#o.sessions.threads({ scope: { kind: 'agent', agentId }, archived });
    for (const thread of threads) this.#threadAgent.set(thread.id, agentId);
    return threads;
  }

  #agentOfThread(threadId: string): string | null {
    if (this.#threadAgent.has(threadId)) return this.#threadAgent.get(threadId) ?? null;
    const thread = this.#o.sessions.thread({ id: threadId });
    const agentId = thread?.scope.kind === 'agent' ? thread.scope.agentId : null;
    if (thread !== null) this.#threadAgent.set(threadId, agentId);
    return agentId;
  }

  #requireThreadOf(agentId: string, threadId: string): string {
    if (this.#agentOfThread(threadId) !== agentId) {
      throw new AgentsError('agents.not_found', `No conversation ${threadId} of this agent`);
    }
    return threadId;
  }

  async #createThread(agent: Agent, title: string | null): Promise<Thread> {
    mkdirSync(agent.workspace, { recursive: true });
    const thread = await this.#o.sessions.createThread({
      scope: { kind: 'agent', agentId: agent.id },
      cwd: agent.workspace,
      providerId: agent.providerId,
      controls: agent.controls,
      title,
      instructions: null,
    });
    this.#threadAgent.set(thread.id, agent.id);
    return thread;
  }

  async #ensureMain(agent: Agent): Promise<Thread> {
    if (agent.mainThreadId !== null) {
      const thread = this.#o.sessions.thread({ id: agent.mainThreadId });
      if (thread !== null && thread.archivedAt === null) return thread;
    }
    const thread = await this.#createThread(agent, agent.name);
    const current = this.require(agent.id);
    const updated: Agent = { ...current, mainThreadId: thread.id, updatedAt: this.#clock.now() };
    this.store.save(updated);
    this.#changed(updated);
    return thread;
  }

  #archive(threadId: string, archived: boolean): Promise<Thread> {
    return this.#o.sessions.updateThread({
      id: threadId,
      title: null,
      controls: null,
      cwd: null,
      archived,
      unread: null,
    });
  }

  #conversation(
    agent: Agent,
    thread: Thread,
    routines: readonly RoutineRecord[],
  ): AgentConversation {
    return {
      thread,
      main: thread.id === agent.mainThreadId,
      routineId: routines.find((r) => r.threadId === thread.id)?.id ?? null,
    };
  }

  #restart(threadId: string): void {
    try {
      this.#o.sessions.restartSession(threadId);
    } catch {}
  }

  /** Stops what an agent is doing: running turns, its tool grants, its questions. */
  async #stopAgent(agent: Agent): Promise<void> {
    for (const thread of this.#threads(agent.id, false)) {
      this.#o.tools.revoke(`thread:${thread.id}`);
      if (thread.state === 'running' || thread.state === 'waiting') {
        await this.#o.sessions.interrupt({ threadId: thread.id }).catch(() => undefined);
      }
      // The next session (after a resume) is granted afresh.
      this.#restart(thread.id);
    }
    this.questions.cancelAll(agent.id);
  }

  #note(threadId: string, notice: Notice, replace: string | null = null): string | null {
    try {
      return this.#o.sessions.note(threadId, notice, replace);
    } catch {
      return null;
    }
  }

  #askInThread(threadId: string): ApprovalHandler {
    return async (request, signal) => {
      const words = this.#words();
      const answer = await this.#o.sessions.ask(
        threadId,
        {
          id: '',
          type: 'approval',
          title: request.title,
          detail:
            request.detail === null
              ? null
              : { type: 'generic', input: request.detail, output: null },
          questions: [],
          choices: [
            { id: 'allow', label: words.allow, role: 'allow' },
            { id: 'deny', label: words.deny, role: 'deny', dismisses: true },
          ],
          state: 'pending',
          answeredWith: null,
        },
        signal,
      );
      return answer.choiceId === 'allow' ? 'allow' : 'deny';
    };
  }

  async #approve(
    threadId: string | null,
    title: string,
    detail: string | null,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (threadId === null) return false;
    try {
      const decision = await this.#askInThread(threadId)({ title, detail, origin: null }, signal);
      return decision === 'allow';
    } catch {
      return false;
    }
  }

  async #notify(
    agentId: string,
    threadId: string | null,
    text: string,
    urgency: 'normal' | 'high',
  ): Promise<'sent' | 'off' | 'none'> {
    const agent = this.store.get(agentId);
    try {
      const service = this.#o.notify();
      if (service === null) return 'none';
      // A lazy service proxy throws on use when nobody provides it: inside the try.
      const shown = await service.notify({
        title: this.#words().notifyTitle(agent?.name ?? ''),
        body: text.slice(0, 500),
        agentId,
        threadId,
        urgency,
      });
      return shown ? 'sent' : 'off';
    } catch {
      return 'none';
    }
  }

  #remember(
    agentId: string,
    threadId: string | null,
    text: string,
    kind: MemoryKind,
  ): { memory: Memory; already: boolean } {
    const value = text.replace(/\s+/g, ' ').trim();
    if (value === '') throw new AgentsError('agents.invalid', 'There is nothing to remember');
    if (value.length > MEMORY_TEXT_LIMIT) {
      throw new AgentsError('agents.invalid', `Keep it under ${MEMORY_TEXT_LIMIT} characters`);
    }
    if (looksSecret(value)) {
      throw new AgentsError(
        'agents.secret',
        'That looks like a secret; secrets are never remembered',
      );
    }
    const same = this.memories.findSame(agentId, value);
    if (same !== null) return { memory: same, already: true };
    if (this.memories.count(agentId) >= MEMORY_COUNT_LIMIT) {
      throw new AgentsError('agents.limit', 'Memory is full; forget what is no longer true first');
    }
    const memory = this.memories.add({
      agentId,
      text: value,
      kind,
      origin: 'agent',
      threadId,
      now: this.#clock.now(),
    });
    if (threadId !== null) {
      const item = this.#note(threadId, {
        level: 'info',
        code: 'agentRemembered',
        text: this.#words().remembered(value),
        resetsAt: null,
        subject: { kind: 'memory', id: memory.id },
      });
      if (item !== null) this.memories.setNoticeItem(memory.id, item);
    }
    this.#o.emit('memoryChanged', { agentId, id: memory.id, memory });
    return { memory, already: false };
  }

  #schedule(raw: unknown) {
    try {
      return parseSchedule(raw);
    } catch (error) {
      throw new AgentsError('agents.schedule', scheduleHelp(error));
    }
  }

  #zone(raw: string | null): string {
    if (raw === null || raw === '') return systemTimeZone();
    if (!isTimeZone(raw)) throw new AgentsError('agents.schedule', `unknown time zone ${raw}`);
    return raw;
  }

  /** A schedule that never runs again is refused instead of saved silently idle. */
  #checkRuns(record: RoutineRecord): void {
    let next: number | null;
    try {
      const now = this.#clock.now();
      next = nextRun(record.schedule, record.timeZone, now, now);
    } catch (error) {
      throw new AgentsError('agents.schedule', scheduleHelp(error));
    }
    if (next === null) {
      throw new AgentsError('agents.schedule', 'This schedule has no time left to run');
    }
  }

  #requireRoutine(id: string): RoutineRecord {
    const routine = this.routines.get(id);
    if (routine === null) throw new AgentsError('agents.not_found', `No routine ${id}`);
    return routine;
  }

  #ownRoutine(agentId: string, id: string): RoutineRecord {
    const routine = this.routines.get(id);
    if (routine === null || routine.agentId !== agentId) {
      throw new AgentsError('agents.not_found', `You have no routine ${id}`);
    }
    return routine;
  }

  #routine(record: RoutineRecord): Routine {
    const { anchor: _anchor, ...rest } = record;
    const agent = this.store.get(record.agentId);
    return {
      ...rest,
      nextRunAt: agent?.paused === true ? null : record.nextRunAt,
      running: this.scheduler.isRunning(record.id),
    };
  }

  /** Whether an agent's routine change must be approved, and whether it is the first ever. */
  async #mustAsk(agent: Agent): Promise<{ ask: boolean; first: boolean }> {
    const first = this.store.state(CONSENT_KEY) !== '1';
    if (first) return { ask: true, first };
    const controls = await this.#controlsOf(agent.providerId, agent.controls).catch(() => []);
    return { ask: !asksNothing(controls, agent.controls), first };
  }

  async #agentCreatesRoutine(
    agentId: string,
    threadId: string | null,
    input: RoutineInput,
    signal: AbortSignal,
  ): Promise<Routine> {
    const agent = this.require(agentId);
    const schedule = this.#schedule(input.schedule);
    const timeZone = this.#zone(input.timeZone);
    const draft: RoutineDraft = {
      agentId,
      name: clean(input.name, ROUTINE_NAME_LIMIT, 'The name'),
      instruction: clean(input.instruction, ROUTINE_TEXT_LIMIT, 'The instruction'),
      schedule,
      timeZone,
      target: input.ownConversation === true ? 'own' : 'main',
    };
    // Checked in full before the person is asked.
    const probe: RoutineRecord = {
      ...(draft as Omit<RoutineDraft, 'timeZone'>),
      timeZone,
    } as unknown as RoutineRecord;
    this.#checkRuns(probe);
    const { ask, first } = await this.#mustAsk(agent);
    if (ask) {
      const words = this.#words();
      const detail = [
        `${describeSchedule(schedule, timeZone)}: ${draft.instruction}`,
        ...(first ? [words.routineFirst] : []),
      ].join('\n\n');
      const title = words.routineCreate(agent.name, draft.name);
      if (!(await this.#approve(threadId, title, detail, signal))) {
        throw new AgentsError('agents.denied', 'The person did not approve this routine');
      }
      this.store.setState(CONSENT_KEY, '1');
    }
    return this.createRoutine(draft, 'agent');
  }

  async #agentUpdatesRoutine(
    agentId: string,
    threadId: string | null,
    id: string,
    input: Partial<RoutineInput>,
    signal: AbortSignal,
  ): Promise<Routine> {
    const agent = this.require(agentId);
    const current = this.#ownRoutine(agentId, id);
    const patch: RoutinePatch = {
      name: input.name ?? null,
      instruction: input.instruction ?? null,
      schedule:
        input.schedule === undefined || input.schedule === null
          ? null
          : this.#schedule(input.schedule),
      timeZone: input.timeZone ?? null,
      target:
        input.ownConversation === undefined || input.ownConversation === null
          ? null
          : input.ownConversation
            ? 'own'
            : 'main',
    };
    const { ask } = await this.#mustAsk(agent);
    if (ask) {
      const words = this.#words();
      const schedule = patch.schedule ?? current.schedule;
      const timeZone = this.#zone(patch.timeZone ?? current.timeZone);
      const detail = `${describeSchedule(schedule, timeZone)}: ${patch.instruction ?? current.instruction}`;
      const title = words.routineChange(agent.name, current.name);
      if (!(await this.#approve(threadId, title, detail, signal))) {
        throw new AgentsError('agents.denied', 'The person did not approve this change');
      }
    }
    return this.updateRoutine(id, patch);
  }

  async #runRoutine(
    routine: RoutineRecord,
    progress: (patch: { threadId?: string; turnId?: string }) => void,
  ) {
    const agent = this.store.get(routine.agentId);
    if (agent === null || agent.paused) {
      return {
        outcome: 'cancelled' as const,
        threadId: null,
        turnId: null,
        error: 'The agent is paused',
      };
    }
    let threadId: string;
    if (routine.target === 'main') {
      threadId = (await this.#ensureMain(agent)).id;
    } else {
      const existing =
        routine.threadId === null ? null : this.#o.sessions.thread({ id: routine.threadId });
      if (existing !== null && existing.archivedAt === null) {
        threadId = existing.id;
      } else {
        const title = this.#words().routineStarted(routine.name);
        threadId = (await this.#createThread(agent, title)).id;
        const current = this.routines.get(routine.id);
        if (current !== null) {
          const saved = { ...current, threadId };
          this.routines.save(saved);
          this.#o.emit('routineChanged', this.#routine(saved));
        }
      }
    }
    progress({ threadId });
    const outcome = await this.#o.sessions.sendAndWait({
      threadId,
      text: routine.instruction,
      origin: { kind: 'routine', routineId: routine.id, name: routine.name },
    });
    return { outcome: outcome.status, threadId, turnId: outcome.turnId, error: outcome.error };
  }

  #autoPaused(routine: RoutineRecord): void {
    const agent = this.store.get(routine.agentId);
    const text = this.#words().routinePaused(routine.name);
    const threadId = routine.threadId ?? agent?.mainThreadId ?? null;
    if (threadId !== null) {
      this.#note(threadId, {
        level: 'warn',
        code: 'routinePaused',
        text,
        resetsAt: null,
        subject: { kind: 'routine', id: routine.id },
      });
    }
    void this.#notify(routine.agentId, threadId, text, 'high');
  }

  async #sendMessage(input: {
    readonly agentId: string;
    readonly threadId: string | null;
    readonly to: string;
    readonly text: string;
    readonly waitMs: number;
    readonly signal: AbortSignal;
  }): Promise<string> {
    const sender = this.require(input.agentId);
    const wanted = input.to.trim().toLowerCase();
    const target =
      this.store.list().find((a) => a.id === input.to || a.name.toLowerCase() === wanted) ?? null;
    if (target === null) {
      throw new AgentsError('agents.not_found', `There is no agent called ${input.to}`);
    }
    if (target.id === sender.id) {
      throw new AgentsError('agents.invalid', 'You cannot message yourself');
    }
    const text = clean(input.text, MESSAGE_LIMIT, 'The message');
    const now = this.#clock.now();
    const settings = this.#o.settings;
    const check = this.messages.check(sender.id, input.threadId, now, {
      depth: settings.depth(),
      perHour: settings.perHour(),
    });
    let message: AgentMessage = {
      id: crypto.randomUUID(),
      fromAgentId: sender.id,
      toAgentId: target.id,
      text,
      depth: check.depth,
      threadId: null,
      state: 'delivering',
      reply: null,
      error: null,
      sentAt: now,
      repliedAt: null,
    };
    const refusal =
      check.refusal?.code === 'depth'
        ? `This is already a chain of ${check.refusal.limit} agents messaging each other; answer from what you have instead`
        : check.refusal?.code === 'rate'
          ? `You sent ${check.refusal.limit} messages to other agents in the last hour; wait before sending more`
          : target.paused
            ? `${target.name} is paused`
            : null;
    if (refusal !== null) {
      message = { ...message, state: 'refused', error: refusal };
      this.messages.add(message, input.threadId);
      this.#o.emit('messageChanged', message);
      throw new AgentsError('agents.refused', refusal);
    }
    const thread = await this.#ensureMain(target);
    message = { ...message, threadId: thread.id };
    this.messages.add(message, input.threadId);
    this.#o.emit('messageChanged', message);

    const framed = [
      `${sender.name} (another agent here) sends you this:`,
      '',
      text,
      '',
      `Your final message in this turn is passed back to ${sender.name} as your reply.`,
    ].join('\n');
    const turn = this.#o.sessions.sendAndWait({
      threadId: thread.id,
      text: framed,
      origin: { kind: 'agent', agentId: sender.id, name: sender.name },
    });
    let limitTimer: ReturnType<typeof setTimeout> | undefined;
    const limited = new Promise<'limit'>((resolve) => {
      limitTimer = setTimeout(() => resolve('limit'), settings.replyMinutes() * 60_000);
      limitTimer.unref?.();
    });
    const settled = Promise.race([turn, limited]).then((outcome) => {
      clearTimeout(limitTimer);
      return this.#replied(message.id, outcome, target);
    });
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    const waited = await Promise.race([
      settled.then((reply) => ({ reply })),
      new Promise<null>((resolve) => {
        waitTimer = setTimeout(() => resolve(null), input.waitMs);
        input.signal.addEventListener('abort', () => resolve(null), { once: true });
      }),
    ]);
    clearTimeout(waitTimer);
    if (waited !== null) {
      this.#inlineReplies.add(message.id);
      return waited.reply;
    }
    // The reply comes later, as the sender's next message.
    void settled.then((reply) => {
      if (this.#inlineReplies.delete(message.id)) return;
      const senderThread = this.messages.senderThread(message.id);
      const current = this.store.get(sender.id);
      if (senderThread === null || current === null || current.paused) return;
      void this.#o.sessions
        .send({
          threadId: senderThread,
          text: reply,
          attachments: [],
          whenBusy: 'queue',
          origin: { kind: 'agent', agentId: target.id, name: target.name },
        })
        .catch(() => undefined);
    });
    return `${target.name} is still working on it. Their reply will arrive as your next message; end your turn now if you need it.`;
  }

  #replied(id: string, outcome: TurnOutcome | 'limit', target: Agent): string {
    const message = this.messages.get(id);
    if (message === null) return 'The message was removed.';
    const now = this.#clock.now();
    let updated: AgentMessage;
    let reply: string;
    if (outcome === 'limit') {
      const minutes = this.#o.settings.replyMinutes();
      updated = { ...message, state: 'noReply', repliedAt: now };
      reply = `${target.name} did not reply within ${minutes} minutes.`;
      const senderThread = this.messages.senderThread(id);
      if (senderThread !== null) {
        this.#note(senderThread, {
          level: 'info',
          code: 'agentNoReply',
          text: this.#words().noReply(target.name, minutes),
          resetsAt: null,
          subject: null,
        });
      }
      // The notice says it; no message goes back.
      this.#inlineReplies.add(id);
    } else if (outcome.status === 'completed') {
      updated = { ...message, state: 'replied', reply: outcome.text, repliedAt: now };
      reply = `Reply from ${target.name}:\n\n${outcome.text === '' ? '(no text)' : outcome.text}`;
    } else {
      const error = outcome.error ?? outcome.status;
      updated = { ...message, state: 'failed', error, repliedAt: now };
      reply = `${target.name} could not reply (${error}).`;
    }
    this.messages.save(updated);
    this.#o.emit('messageChanged', updated);
    return reply;
  }

  async #agentCreatesAgent(
    agentId: string,
    threadId: string | null,
    input: { name: string; role: string; instructions: string },
    signal: AbortSignal,
  ): Promise<{ id: string; name: string }> {
    const creator = this.require(agentId);
    const name = clean(input.name, NAME_LIMIT, 'The name');
    const detail = [input.role, input.instructions].filter((t) => t.trim() !== '').join('\n\n');
    if (!(await this.#approve(threadId, `${creator.name}: ${name}?`, detail, signal))) {
      throw new AgentsError('agents.denied', 'The person did not approve the new agent');
    }
    const created = await this.create(
      {
        name,
        role: input.role,
        color: null,
        faceSeed: null,
        instructions: input.instructions,
        providerId: creator.providerId,
        controls: creator.controls,
        browserMode: creator.browserMode,
        tools: creator.tools,
        folders: [],
      },
      creator,
    );
    return { id: created.id, name: created.name };
  }

  #onSessions(event: SessionsEvent): void {
    switch (event.type) {
      case 'threadChanged': {
        const scope = event.thread.scope;
        if (scope.kind !== 'agent') return;
        this.#threadAgent.set(event.thread.id, scope.agentId);
        this.status.update(scope.agentId);
        return;
      }
      case 'threadRemoved': {
        const agentId = this.#threadAgent.get(event.threadId) ?? null;
        this.#threadAgent.delete(event.threadId);
        this.#lastTurn.delete(event.threadId);
        this.status.forgetThread(event.threadId);
        if (agentId !== null) this.#o.tools.revoke(`thread:${event.threadId}`);
        this.#o.tools.revoke(`apps:thread:${event.threadId}`);
        if (this.apps.forget(`thread:${event.threadId}`)) {
          this.#o.emit('appsChanged', this.apps.list());
        }
        if (agentId !== null) this.status.update(agentId);
        return;
      }
      case 'itemsChanged': {
        const agentId = this.#agentOfThread(event.threadId);
        if (agentId !== null && this.status.items(event.threadId, event.ops)) {
          this.status.update(agentId);
        }
        return;
      }
      case 'turnEnded': {
        this.#lastTurn.set(event.outcome.threadId, event.outcome.status);
        const agentId = this.#agentOfThread(event.outcome.threadId);
        if (agentId !== null) this.status.update(agentId);
        return;
      }
      case 'providersChanged':
        for (const provider of event.providers) this.#providers.set(provider.id, provider);
        for (const agent of this.store.list()) this.status.update(agent.id);
        return;
      case 'limitsChanged':
        for (const agent of this.store.list()) this.status.update(agent.id);
        return;
    }
  }
}
