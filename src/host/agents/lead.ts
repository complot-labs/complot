import type { Logger } from '../../node/log';
import {
  type Agent,
  type AgentDraft,
  type AgentQuestion,
  type AgentStatus,
  APPROVAL_PASSED,
  type Delegation,
} from '../../shared/agents';
import type { Language } from '../../shared/i18n';
import type {
  ItemOp,
  MessageOrigin,
  Notice,
  ProviderStatus,
  SessionControl,
  Thread,
} from '../../shared/sessions';
import { isUnattended } from '../sessions/engine/engine';
import type { SessionsService, TurnOutcome } from '../sessions/engine/service';
import {
  type ChiefCreates,
  chiefCreates,
  lifeWords,
  makingRefusal,
  pickModel,
  pickTool,
  readBack,
  shortRole,
  stateWords,
} from './chief';
import { type DelegationStore, isOpen, taskLine } from './delegations';
import { madeForModel, newsForModel, resumeForModel, taskForModel } from './framing';
import type { Questions } from './questions';
import type { SchedulerClock } from './scheduler';
import type { StatusTracker } from './status';
import type { AgentStore } from './store';
import { type News, Supervisor, WAITS, type Waits } from './supervise';
import { chiefWords } from './team-lead/strings';
import type { AgentProposalInput } from './toolsets';

/** What the chief of staff's work needs of the rest of the engine. */
export interface LeadHost {
  readonly clock: SchedulerClock;
  readonly waits?: Waits;
  readonly log: Logger;
  readonly sessions: SessionsService;
  readonly store: AgentStore;
  readonly delegations: DelegationStore;
  readonly questions: Questions;
  readonly status: StatusTracker;
  readonly settings: {
    creates(): ChiefCreates;
    perDay(): number;
    teamSize(): number;
    language(): Language;
  };
  stopped(): boolean;
  /** A refusal the model can act on (the domain's `AgentsError`). */
  refuse(code: string, message: string): Error;
  /** The agent's level asks nothing in the turn of that conversation (its tool's own mode, or its permission). */
  asksNothing(agent: Agent, threadId: string | null): Promise<boolean>;
  providers(): readonly ProviderStatus[];
  controlsOf(
    providerId: string,
    values: Readonly<Record<string, string>>,
  ): Promise<readonly SessionControl[]>;
  create(draft: AgentDraft, creator: Agent): Promise<Agent>;
  propose(chief: Agent, threadId: string | null, members: readonly AgentProposalInput[]): string;
  note(threadId: string, notice: Notice, replace?: string | null): string | null;
  threads(agentId: string): readonly Thread[];
  /** When the conversation asked for a page before the app was closed, while the ask stands. */
  lapsedPage(threadId: string): number | null;
  lastFailure(agentId: string): string | null;
  /** Hands a task's message to the specialist and follows its turn to the end. */
  sendTask(delegation: Delegation, text: string, said: string | null): void;
  /** A task ended without its turn: written, both notices rewritten, the assigner told. */
  endTask(id: string, outcome: TurnOutcome): void;
  delegationChanged(id: string): void;
  secret(text: string): boolean;
}

/** A new agent as the chief names it. */
export interface MakeInput {
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
  readonly tool: string | null;
  readonly model: string | null;
}

/** A task that waits on the person: what they do in its conversation carries it on, or ends it. */
interface HeldTask {
  readonly id: string;
  readonly outcome: TurnOutcome;
  /** It waits on what the agent was asking when the app closed, not on a question of its own. */
  readonly lapsed?: true;
}

type UserItem = Extract<ThreadItem, { kind: 'user' }>;
type ThreadItem = Extract<ItemOp, { op: 'add' | 'replace' }>['item'];

function delegationAbout(
  origin: MessageOrigin | null | undefined,
): { readonly id: string; readonly direction: string } | null {
  if (origin?.kind !== 'agent') return null;
  const about = origin.about ?? null;
  return about?.kind === 'delegation' ? about : null;
}

/**
 * What a chief of staff does beyond handing out a task: it creates agents
 * itself (within the person's ceilings), reads its agents back, follows a
 * task up in the same conversation, is woken once per thing an agent needs,
 * answers a plain question for the person when it knows the answer (never an
 * approval), and picks its open tasks up again after a restart.
 */
export class TeamLead {
  readonly #h: LeadHost;
  readonly #supervisor: Supervisor;
  /** The chief's turns that read an answer, by turn: the task they closed when they end. */
  readonly #answerTurns = new Map<string, string>();
  /** How each chief got new agents when its session last started. */
  readonly #creates = new Map<string, ChiefCreates>();
  /**
   * Tasks whose turn ended on a question to the person, by the conversation that took them: the
   * task waits, and the turn the answer starts is the task's again. What the agent said when it
   * stopped is kept for a question dismissed without an answer.
   */
  readonly #held = new Map<string, HeldTask>();
  /** Turns an answer started in a held conversation, by turn: the task they carry on. */
  readonly #heldTurns = new Map<string, string>();

  constructor(host: LeadHost) {
    this.#h = host;
    this.#supervisor = new Supervisor({
      clock: host.clock,
      waits: host.waits ?? WAITS,
      stillTrue: (news) => this.#stillTrue(news),
      busy: (threadId) => {
        const state = host.sessions.thread({ id: threadId })?.state;
        return state === 'running' || state === 'waiting';
      },
      wake: (threadId, news) => this.#wake(threadId, news),
      skipped: (threadId, news) =>
        host.log.info('chief wake held back by the hourly ceiling', {
          threadId,
          events: news.length,
        }),
    });
  }

  stop(): void {
    this.#supervisor.stop();
  }

  /** How the chief gets a new agent now: its setting, unless its level asks nothing. */
  async creates(chief: Agent): Promise<ChiefCreates> {
    const creates = await this.#createsIn(chief, null);
    this.#creates.set(chief.id, creates);
    return creates;
  }

  async #createsIn(chief: Agent, threadId: string | null): Promise<ChiefCreates> {
    const free = await this.#h.asksNothing(chief, threadId).catch(() => false);
    return chiefCreates(this.#h.settings.creates(), free);
  }

  /** The last `creates` worked out for this chief (its setting before any session). */
  known(chief: Agent): ChiefCreates {
    return this.#creates.get(chief.id) ?? this.#h.settings.creates();
  }

  // ------------------------------------------------------------ new agents

  /**
   * The chief's `create_agent`: made at once, or a card for the person when it
   * asks first. Never more access than the chief, on its tool and model unless
   * it names others; refused past the person's ceilings and for a second
   * agent of the same name or role.
   */
  async make(chief: Agent, threadId: string | null, given: MakeInput): Promise<string> {
    const h = this.#h;
    // The role names what it is for, four words at most, cut between words.
    const input = { ...given, role: shortRole(given.role) };
    if ((await this.#createsIn(chief, threadId)) === 'ask') {
      return h.propose(chief, threadId, [
        { name: input.name, role: input.role, instructions: input.instructions },
      ]);
    }
    const refusal = makingRefusal({
      name: input.name,
      role: input.role,
      chiefId: chief.id,
      agents: h.store.list(),
      now: h.clock.now(),
      perDay: h.settings.perDay(),
      teamSize: h.settings.teamSize(),
    });
    if (refusal !== null) throw h.refuse('agents.refused', refusal.message);
    const tool = pickTool(input.tool, chief.providerId, h.providers());
    if ('refusal' in tool) throw h.refuse('agents.invalid', tool.refusal);
    const same = tool.providerId === chief.providerId;
    let controls: Readonly<Record<string, string>> = same ? chief.controls : {};
    const model = pickModel(input.model, await h.controlsOf(tool.providerId, controls));
    if (model !== null && 'refusal' in model) throw h.refuse('agents.invalid', model.refusal);
    if (model !== null) controls = { ...controls, [model.control]: model.value };
    const made = await h.create(
      {
        name: input.name,
        role: input.role,
        color: null,
        faceSeed: null,
        instructions: input.instructions,
        providerId: tool.providerId,
        controls,
        browserMode: chief.browserMode,
        tools: chief.tools,
        folders: [],
      },
      chief,
    );
    if (threadId !== null) {
      h.note(threadId, {
        level: 'info',
        code: 'agentMade',
        text: chiefWords[h.settings.language()].agentMade(made.name, made.role),
        resetsAt: null,
        subject: { kind: 'agentMade', id: made.id },
      });
    }
    return madeForModel(made.name);
  }

  // ------------------------------------------------------------- read-back

  /** An agent's main conversation read back for the chief, newest first, a page at a time. */
  readAgent(chief: Agent, target: Agent, page: number): string {
    const h = this.#h;
    if (target.id === chief.id) throw h.refuse('agents.invalid', 'That is you');
    const threads = h.threads(target.id);
    const main =
      threads.find((thread) => thread.id === target.mainThreadId) ??
      [...threads].sort((a, b) => b.updatedAt - a.updatedAt)[0] ??
      null;
    const items =
      main === null
        ? []
        : h.sessions.items({ threadId: main.id, beforeSeq: null, limit: 400 }).items;
    return readBack({
      agent: target,
      state: stateWords(h.status.get(target.id)),
      items,
      page,
      chiefId: chief.id,
      name: (agentId) => h.store.get(agentId)?.name ?? 'another agent',
      questions: h.questions.pending(target.id),
      lastFailure: h.lastFailure(target.id),
      others: Math.max(0, threads.length - (main === null ? 0 : 1)),
      secret: h.secret,
    });
  }

  // -------------------------------------------------------- the person's part

  /**
   * The chief answers a plain question of an agent working on its task, for the
   * person. An approval is never its to give: it is told to tell the person.
   */
  answer(chief: Agent, target: Agent, answer: string): string {
    const h = this.#h;
    const working = h.delegations
      .list(target.id)
      .some((d) => d.fromAgentId === chief.id && d.toAgentId === target.id && isOpen(d));
    if (!working) {
      throw h.refuse(
        'agents.refused',
        `${target.name} is not working on a task from you; answer only for agents on your tasks.`,
      );
    }
    const pending = h.questions.pending(target.id);
    const question = pending.find((q) => q.kind !== 'approval') ?? null;
    if (question === null) {
      const status = h.status.get(target.id);
      // Approvals, and what a tool asks in its own conversation, are the person's. Passing an
      // approval on is the chief's part done right, not a failed call.
      const approval =
        pending.length > 0 || (status?.state === 'waiting' && status.waitingFor !== 'answer');
      if (approval) {
        return `${target.name} waits for the person to allow something. ${APPROVAL_PASSED} (opening a site, sending, deleting, spending): it stays with them. Tell them what it waits for.`;
      }
      throw h.refuse(
        'agents.refused',
        status?.state === 'waiting'
          ? `${target.name} asks in its own tool; only the person can answer there. Tell them what it asks.`
          : `${target.name} has no open question.`,
      );
    }
    const text = answer.trim();
    if (text === '') throw h.refuse('agents.invalid', 'The answer is empty');
    h.questions.answer(question.id, text, { id: chief.id, name: chief.name });
    return `Answered ${target.name}'s question ("${question.text}") with: ${text}. It goes on with your answer.`;
  }

  // ------------------------------------------------------------- the tasks

  /** The tasks the chief handed out, open ones first, a chain as one line with its life. */
  lines(chief: Agent): string {
    const h = this.#h;
    const mine = h.delegations
      .list(chief.id)
      .filter(
        (d) => d.fromAgentId === chief.id && (d.parentId ?? null) === null && d.plan !== true,
      );
    if (mine.length === 0) return 'You have not assigned any tasks.';
    return mine
      .slice(0, 20)
      .map((root) => {
        const chain = h.delegations.chain(root.id);
        const name = h.store.get(root.toAgentId)?.name ?? root.toName;
        const life = lifeWords(chain, h.status.get(root.toAgentId));
        return `- [${root.id}] ${name}: ${life} — ${taskLine(root.task)}`;
      })
      .join('\n');
  }

  /** At startup: tasks a previous host had open are open still; their messages go again. */
  resume(): void {
    const h = this.#h;
    for (const delegation of h.delegations.open()) {
      const target = h.store.get(delegation.toAgentId);
      const chief = h.store.get(delegation.fromAgentId);
      const threadId = delegation.toThreadId;
      const thread = threadId === null ? null : h.sessions.thread({ id: threadId });
      if (target === null || chief === null || thread === null || threadId === null) {
        h.endTask(delegation.id, {
          threadId: threadId ?? '',
          turnId: null,
          status: 'failed',
          text: '',
          error: 'The agent or its conversation is gone',
        });
        continue;
      }
      // Its own message still in the queue goes again with the rest of this pick-up, once.
      let waiting: string | null = null;
      for (const queued of thread.queued) {
        const about = delegationAbout(queued.origin);
        if (about?.id === delegation.id && about.direction === 'task') {
          waiting = queued.text;
          h.sessions.editQueued({ threadId, queuedId: queued.id, text: null });
        }
      }
      const started = delegation.state === 'working';
      // A task that stopped on a question to the person waits for the answer: it goes on then.
      if (started && this.#asked(delegation)) {
        this.#held.set(threadId, { id: delegation.id, outcome: this.#stoppedWith(delegation) });
        continue;
      }
      // One that was asking when the app closed waits for the person too: no turn of its own.
      if (started && this.#lapsed(threadId, delegation.createdAt)) {
        this.#held.set(threadId, {
          id: delegation.id,
          outcome: {
            threadId,
            turnId: delegation.toTurnId,
            status: 'interrupted',
            text: '',
            error: null,
          },
          lapsed: true,
        });
        continue;
      }
      if (started) {
        h.delegations.save({ ...delegation, state: 'sent', updatedAt: h.clock.now() });
      }
      // A plan's task says more than its words (what it builds on): what waited goes again whole.
      const text = started
        ? resumeForModel(delegation.task, chief.name, delegation.id)
        : delegation.plan === true && waiting !== null
          ? waiting
          : taskForModel(delegation.task, chief.name, delegation.id);
      // Picked up again, it is the same task: the conversation already shows it once.
      h.sendTask(delegation, text, started ? null : delegation.task);
    }
    // Answers and news held in an assigner's queue by the restart go on when nothing of the
    // person's waits there (held messages of the person's wait for the person).
    for (const agent of h.store.list()) {
      for (const thread of h.threads(agent.id)) {
        // Behind what the person was asked before the app closed, they wait for the person.
        if (thread.state !== 'idle' || thread.queued.length === 0 || thread.lapsed != null)
          continue;
        const engine = thread.queued.every((queued) => {
          const about = delegationAbout(queued.origin);
          return about !== null && about.direction !== 'task';
        });
        const first = thread.queued[0];
        if (!engine || first === undefined) continue;
        void h.sessions
          .sendQueued({ threadId: thread.id, queuedId: first.id })
          .catch((error: unknown) => h.log.warn('a held answer did not go on', { error }));
      }
    }
  }

  /**
   * A task's turn completed while its agent still waits on the person's answer to a question it
   * asked during the task: the task is not answered yet. It waits, and the turn the answer starts
   * carries it on.
   */
  holds(delegation: Delegation, outcome: TurnOutcome): boolean {
    const threadId = delegation.toThreadId;
    if (outcome.status !== 'completed' || threadId === null || !this.#asked(delegation)) {
      return false;
    }
    this.#held.set(threadId, { id: delegation.id, outcome });
    return true;
  }

  /** The agent waits on a question it asked the person in the task's conversation, since the task. */
  #asked(delegation: Delegation): boolean {
    return this.#h.questions
      .pending(delegation.toAgentId)
      .some((q) => q.threadId === delegation.toThreadId && q.askedAt >= delegation.createdAt);
  }

  /** What its tool was asking there when the app closed (or a page it asked for) still stands. */
  #lapsed(threadId: string, since: number): boolean {
    const asked = this.#h.sessions.thread({ id: threadId })?.lapsed?.at ?? null;
    if (asked !== null && asked >= since) return true;
    const page = this.#h.lapsedPage(threadId);
    return page !== null && page >= since;
  }

  /**
   * What was asked before the app closed may have been let go: the task that waited on it ends as
   * stopped. Asked again, answered or handed back, its turn already carries the task on.
   */
  lapsedGone(threadId: string): void {
    const held = this.#held.get(threadId);
    if (held?.lapsed !== true || this.#lapsed(threadId, 0)) return;
    this.#held.delete(threadId);
    this.#h.endTask(held.id, held.outcome);
  }

  /** What the agent said last in the task's conversation (a task picked up after a restart). */
  #stoppedWith(delegation: Delegation): TurnOutcome {
    const threadId = delegation.toThreadId ?? '';
    const items = this.#h.sessions.items({ threadId, beforeSeq: null, limit: 40 }).items;
    const last = items.filter((item) => item.kind === 'text').at(-1);
    return {
      threadId,
      turnId: delegation.toTurnId,
      status: 'completed',
      text: last?.kind === 'text' ? last.text : '',
      error: null,
    };
  }

  /** A question changed: one dismissed ends the task that waited on it, with what the agent said. */
  questionChanged(question: AgentQuestion): void {
    if (question.state !== 'cancelled') return;
    const held = this.#held.get(question.threadId);
    if (held === undefined) return;
    const still = this.#h.questions
      .pending(question.agentId)
      .some((q) => q.threadId === question.threadId);
    if (still) return;
    this.#held.delete(question.threadId);
    this.#h.endTask(held.id, held.outcome);
  }

  /**
   * Items of a conversation: the chief's turns that read an answer are noted, and so is the turn
   * an answer starts in a conversation whose task waits on it.
   */
  itemsChanged(threadId: string, ops: readonly ItemOp[]): void {
    for (const op of ops) {
      if (op.op === 'append' || op.item.kind !== 'user' || op.item.turnId === null) continue;
      const item = op.item as UserItem;
      const turnId = item.turnId as string;
      const held = this.#held.get(threadId);
      const carries =
        item.origin?.kind === 'answer' || (held?.lapsed === true && !isUnattended(item.origin));
      if (held !== undefined && carries) {
        this.#held.delete(threadId);
        this.#heldTurns.set(turnId, held.id);
        continue;
      }
      const about = delegationAbout(item.origin);
      if (about !== null && (about.direction === 'answer' || about.direction === 'failure')) {
        this.#answerTurns.set(turnId, about.id);
      }
    }
  }

  /**
   * A turn ended. The chief's turn that read an answer and followed nothing up
   * closes the task: done. A conversation the supervisor held a wake for gets it now.
   */
  turnEnded(outcome: TurnOutcome): void {
    const h = this.#h;
    this.#supervisor.idle(outcome.threadId);
    if (outcome.turnId === null) return;
    const carried = this.#heldTurns.get(outcome.turnId);
    if (carried !== undefined) {
      this.#heldTurns.delete(outcome.turnId);
      h.endTask(carried, outcome);
      return;
    }
    const id = this.#answerTurns.get(outcome.turnId);
    if (id === undefined) return;
    this.#answerTurns.delete(outcome.turnId);
    if (outcome.status !== 'completed') return;
    const read = h.delegations.get(id);
    if (read === null || read.state !== 'replied') return;
    const chain = h.delegations.chain(read.parentId ?? read.id);
    // A follow-up handed out in that turn keeps the task going.
    if (chain.at(-1)?.id !== read.id) return;
    const now = h.clock.now();
    for (const round of chain) {
      if (round.state !== 'replied') continue;
      h.delegations.save({ ...round, state: 'done', updatedAt: now });
      h.delegationChanged(round.id);
    }
  }

  // ------------------------------------------------------------ supervising

  /** An agent's state changed: an agent on one of the chief's tasks may need it. */
  statusChanged(status: AgentStatus): void {
    const h = this.#h;
    if (h.stopped()) return;
    // One still in the queue too: what holds the turn ahead of it holds the task.
    const open = h.delegations
      .list(status.agentId)
      .filter((d) => d.toAgentId === status.agentId && isOpen(d));
    if (open.length === 0) return;
    const agent = h.store.get(status.agentId);
    if (agent === null) return;
    for (const delegation of open) {
      const from = h.store.get(delegation.fromAgentId);
      if (from === null || !from.primary || delegation.fromThreadId === null) continue;
      const base = {
        delegationId: delegation.id,
        agentId: agent.id,
        agentName: agent.name,
        threadId: delegation.fromThreadId,
        options: [] as readonly string[],
        resetsAt: null,
      };
      // A plan says these itself, where the person reads it: only a question is worth a turn of
      // the chief's, which may know the answer.
      if (delegation.plan === true && status.waitingFor !== 'answer') continue;
      if (status.state === 'limited') {
        this.#supervisor.expect(
          {
            ...base,
            kind: 'limit',
            key: `limit:${delegation.id}`,
            subject: null,
            resetsAt: status.resetsAt,
          },
          h.clock.now(),
        );
        continue;
      }
      if (status.state !== 'waiting' || status.threadId !== delegation.toThreadId) continue;
      const question = status.questionId === null ? null : h.questions.get(status.questionId);
      if (question !== null) {
        this.#supervisor.expect(
          {
            ...base,
            kind: question.kind === 'approval' ? 'approval' : 'question',
            key: `ask:${question.id}`,
            subject: question.text,
            options: question.options,
          },
          question.askedAt + (h.waits ?? WAITS).beforeWake,
        );
        continue;
      }
      // The tool's own request, asked in its conversation: the person answers it there.
      const thread = h.sessions.thread({ id: delegation.toThreadId as string });
      const requestId = thread?.pendingRequestId ?? null;
      if (requestId === null || delegation.plan === true) continue;
      this.#supervisor.expect(
        {
          ...base,
          kind: status.waitingFor === 'answer' ? 'request' : 'approval',
          key: `request:${requestId}`,
          subject: this.#requestTitle(delegation.toThreadId as string, requestId),
        },
        h.clock.now() + (h.waits ?? WAITS).beforeWake,
      );
    }
  }

  #requestTitle(threadId: string, requestId: string): string | null {
    const items = this.#h.sessions.items({ threadId, beforeSeq: null, limit: 60 }).items;
    for (const item of items) {
      if (item.kind === 'request' && item.request.id === requestId) return item.request.title;
    }
    return null;
  }

  #stillTrue(news: News): boolean {
    const h = this.#h;
    const delegation = h.delegations.get(news.delegationId);
    if (delegation === null || !isOpen(delegation)) return false;
    const status = h.status.get(news.agentId);
    if (news.kind === 'limit') return status?.state === 'limited';
    if (news.key.startsWith('ask:')) {
      const question: AgentQuestion | null = h.questions.get(news.key.slice(4));
      return question !== null && (question.state === 'waiting' || question.state === 'open');
    }
    const requestId = news.key.slice('request:'.length);
    return (
      status?.state === 'waiting' &&
      h.sessions.thread({ id: delegation.toThreadId ?? '' })?.pendingRequestId === requestId
    );
  }

  /** One message to the chief for every event gathered: what each agent needs, and what to do. */
  #wake(threadId: string, news: readonly News[]): void {
    const h = this.#h;
    const first = news[0];
    if (first === undefined || h.stopped()) return;
    const chief = h.store.get(h.delegations.get(first.delegationId)?.fromAgentId ?? '');
    if (chief === null || chief.paused) return;
    const words = chiefWords[h.settings.language()];
    const said = news
      .map((entry) =>
        entry.kind === 'limit'
          ? words.newsLimit(entry.agentName)
          : entry.kind === 'approval'
            ? words.newsApproval(entry.agentName)
            : words.newsQuestion(entry.agentName),
      )
      .join('\n');
    const text = newsForModel(
      news.map((entry) => ({
        kind: entry.kind,
        agent: entry.agentName,
        delegationId: entry.delegationId,
        subject: entry.subject,
        options: entry.options,
        resetsAt: entry.resetsAt === null ? null : new Date(entry.resetsAt).toISOString(),
      })),
    );
    void h.sessions
      .send({
        threadId,
        text,
        attachments: [],
        whenBusy: 'queue',
        origin: {
          kind: 'agent',
          agentId: first.agentId,
          name: first.agentName,
          about: { kind: 'delegation', id: first.delegationId, direction: 'news' },
          said,
        },
      })
      .catch((error: unknown) => {
        if (!h.stopped()) h.log.warn('the chief was not woken', { error });
      });
  }
}
