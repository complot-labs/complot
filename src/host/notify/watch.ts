/**
 * Turns what other domains already publish into notifications and into the
 * attention book: a thread that starts waiting, a turn that ends or fails, an
 * agent's state, a routine's run, a pull request's news. Nothing is polled:
 * every input is an event that already exists.
 */
import type { AgentState, AgentStatus, Routine, RoutineRun } from '../../shared/agents';
import type { DeskTerminal } from '../../shared/desk';
import type { WatchNotice } from '../../shared/hosting';
import type { Translation } from '../../shared/i18n';
import type { NotifyRequest } from '../../shared/notify';
import { type Thread, waitsForPerson } from '../../shared/sessions';
import type { AgentsService } from '../agents/services';
import type { SessionsEvent, SessionsService, TurnOutcome } from '../sessions/engine/service';
import type { AttentionBook } from './attention';
import type { notifyStrings } from './strings';

type Words = Translation<(typeof notifyStrings)['en']>;

/** What the watcher hears from the kernel (`ctx.listen`), narrowed to its topics. */
export interface WatchEvents {
  statusChanged(listener: (status: AgentStatus) => void): () => void;
  agentChanged(
    listener: (agent: { readonly id: string; readonly name: string }) => void,
  ): () => void;
  agentRemoved(listener: (removed: { readonly id: string }) => void): () => void;
  routineChanged(listener: (routine: Routine) => void): () => void;
  runChanged(listener: (run: RoutineRun) => void): () => void;
  pullRequestWatch(listener: (notice: WatchNotice) => void): () => void;
  /** The terminals of the desk: counted here, announced by the desk itself. Absent in tests. */
  deskChanged?(listener: (terminal: DeskTerminal) => void): () => void;
  deskRemoved?(listener: (removed: { readonly id: string }) => void): () => void;
}

export interface WatcherOptions {
  readonly sessions: Pick<SessionsService, 'subscribe' | 'threads' | 'thread' | 'items'>;
  /** `null` when no agents domain runs (tests). */
  readonly agents: () =>
    | (Pick<AgentsService, 'list' | 'get' | 'status'> &
        Partial<Pick<AgentsService, 'roomOfThread' | 'chiefOfThread' | 'spokeFirst'>>)
    | null;
  readonly events: WatchEvents;
  readonly words: () => Words;
  readonly notify: (request: NotifyRequest) => void;
  readonly attention: AttentionBook;
}

/**
 * A notification about a thread names the thread as it is named when the
 * notification goes out, not when it was raised: a quick first turn gets its
 * generated name a moment after it ends, while its notification is still on
 * the way. `titleOf` reads a thread's name now (`null`: no such thread).
 */
export function namedNow(
  request: NotifyRequest,
  titleOf: (threadId: string) => string | null,
): NotifyRequest {
  if (request.target?.kind !== 'thread') return request;
  const title = titleOf(request.target.threadId) ?? '';
  return title.trim() === '' || title === request.title ? request : { ...request, title };
}

const BODY = 160;

function clip(text: string, max = BODY): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

export class Watcher {
  readonly #o: WatcherOptions;
  readonly #threads = new Map<string, { state: Thread['state']; pending: string | null }>();
  readonly #agents = new Map<string, AgentState>();
  readonly #routineNames = new Map<string, string>();
  /** Agent conversations a routine is running in: the run's own notification speaks for them. */
  readonly #routineThreads = new Set<string>();
  readonly #offs: (() => void)[] = [];
  #stopped = false;

  constructor(options: WatcherOptions) {
    this.#o = options;
  }

  start(): void {
    const { sessions, events } = this.#o;
    for (const thread of sessions.threads({ scope: null, archived: false })) {
      this.#seed(thread);
    }
    const agents = this.#agentsService();
    if (agents !== null) {
      for (const agent of agents.list()) {
        const status = agents.status(agent.id);
        if (status !== null) this.#agentState(status, agent.name, agent.order, false);
      }
    }
    this.#offs.push(
      sessions.subscribe((event) => this.#onSession(event)),
      events.statusChanged((status) => this.#onStatus(status)),
      events.agentChanged((agent) => this.#onAgentChanged(agent.id)),
      events.agentRemoved(({ id }) => {
        this.#agents.delete(id);
        this.#o.attention.agent(id, null);
      }),
      events.routineChanged((routine) => this.#routineNames.set(routine.id, routine.name)),
      events.runChanged((run) => this.#onRun(run)),
      events.pullRequestWatch((notice) => this.#onPullRequest(notice)),
      events.deskChanged?.((terminal) => this.#onDesk(terminal)) ?? (() => undefined),
      events.deskRemoved?.(({ id }) => this.#o.attention.desk(id, null)) ?? (() => undefined),
    );
  }

  stop(): void {
    this.#stopped = true;
    for (const off of this.#offs.splice(0)) off();
  }

  /** A coding tool in a terminal counts as a thread does; a shell is nobody's work. */
  #onDesk(terminal: DeskTerminal): void {
    if (this.#stopped) return;
    const { id, tool, state, title, activeAt } = terminal;
    const counts = tool !== null && (state === 'working' || state === 'needs');
    this.#o.attention.desk(id, counts ? { label: title, state, updatedAt: activeAt } : null);
  }

  #agentsService():
    | (Pick<AgentsService, 'list' | 'get' | 'status'> &
        Partial<Pick<AgentsService, 'roomOfThread' | 'chiefOfThread' | 'spokeFirst'>>)
    | null {
    try {
      return this.#o.agents();
    } catch {
      return null;
    }
  }

  #notify(request: NotifyRequest): void {
    if (!this.#stopped) this.#o.notify(request);
  }

  #title(thread: Thread): string {
    return thread.title.trim() === '' ? this.#o.words().untitled : thread.title;
  }

  // ----------------------------------------------------------- Code threads

  #seed(thread: Thread): void {
    if (thread.scope.kind === 'agent' || thread.archivedAt !== null) return;
    this.#threads.set(thread.id, { state: thread.state, pending: thread.pendingRequestId });
    this.#o.attention.thread(thread.id, {
      label: this.#title(thread),
      // What it was asking when the app closed waits as it did: counted, never announced again.
      state: waitsForPerson(thread) ? 'waiting' : thread.state,
      updatedAt: thread.updatedAt,
    });
  }

  #onSession(event: SessionsEvent): void {
    if (this.#stopped) return;
    if (event.type === 'threadChanged') this.#onThread(event.thread);
    else if (event.type === 'threadRemoved') {
      this.#threads.delete(event.threadId);
      this.#o.attention.thread(event.threadId, null);
    } else if (event.type === 'turnEnded') this.#onTurnEnded(event.outcome);
  }

  #onThread(thread: Thread): void {
    if (thread.scope.kind === 'agent') return;
    if (thread.archivedAt !== null) {
      this.#threads.delete(thread.id);
      this.#o.attention.thread(thread.id, null);
      return;
    }
    const before = this.#threads.get(thread.id);
    this.#seed(thread);
    const startsWaiting =
      thread.state === 'waiting' &&
      (before?.state !== 'waiting' || before.pending !== thread.pendingRequestId);
    if (startsWaiting) this.#needsYou(thread);
  }

  #needsYou(thread: Thread): void {
    const words = this.#o.words();
    let asked: string | null = null;
    try {
      const page = this.#o.sessions.items({ threadId: thread.id, beforeSeq: null, limit: 40 });
      for (const item of page.items) {
        if (item.kind === 'request' && item.request.id === thread.pendingRequestId) {
          asked = item.request.title;
        }
      }
    } catch {
      // The line still says the thread waits.
    }
    this.#notify({
      kind: 'needsYou',
      title: this.#title(thread),
      body: asked === null || asked.trim() === '' ? words.waiting : clip(words.waitingFor(asked)),
      target: { kind: 'thread', threadId: thread.id },
    });
  }

  #onTurnEnded(outcome: TurnOutcome): void {
    if (outcome.status !== 'completed' && outcome.status !== 'failed') return;
    const thread = this.#o.sessions.thread({ id: outcome.threadId });
    if (thread === null || thread.scope.kind === 'agent') return;
    const words = this.#o.words();
    const target = { kind: 'thread' as const, threadId: thread.id };
    if (outcome.status === 'completed') {
      const text = clip(outcome.text);
      this.#notify({
        kind: 'done',
        title: this.#title(thread),
        body: text === '' ? words.finished : text,
        target,
      });
      return;
    }
    this.#notify({
      kind: 'failed',
      title: this.#title(thread),
      body: this.#limitStopped(thread.id, outcome.turnId)
        ? words.limitReached
        : outcome.error === null || outcome.error.trim() === ''
          ? words.failed
          : clip(words.failedWith(outcome.error)),
      target,
    });
  }

  /** Whether the turn stopped on the tool's plan limit (its notice says so). */
  #limitStopped(threadId: string, turnId: string | null): boolean {
    try {
      const page = this.#o.sessions.items({ threadId, beforeSeq: null, limit: 40 });
      return page.items.some(
        (item) =>
          item.kind === 'notice' &&
          item.notice.code === 'limitReached' &&
          (turnId === null || item.turnId === turnId),
      );
    } catch {
      return false;
    }
  }

  // ----------------------------------------------------------------- agents

  #agentName(agentId: string): { name: string; order: number } {
    const agent = this.#agentsService()?.get(agentId) ?? null;
    return { name: agent?.name ?? agentId, order: agent?.order ?? 0 };
  }

  #onAgentChanged(agentId: string): void {
    const state = this.#agents.get(agentId);
    const status = this.#agentsService()?.status(agentId) ?? null;
    if (state === undefined || status === null) return;
    const { name, order } = this.#agentName(agentId);
    this.#o.attention.agent(agentId, {
      label: name,
      state,
      threadId: status.threadId,
      order,
    });
  }

  #onStatus(status: AgentStatus): void {
    if (this.#stopped) return;
    const { name, order } = this.#agentName(status.agentId);
    this.#agentState(status, name, order, true);
  }

  #agentState(status: AgentStatus, name: string, order: number, speak: boolean): void {
    const before = this.#agents.get(status.agentId);
    this.#agents.set(status.agentId, status.state);
    this.#o.attention.agent(status.agentId, {
      label: name,
      state: status.state,
      threadId: status.threadId,
      order,
    });
    if (!speak || before === status.state) return;
    const words = this.#o.words();
    // A member's conversation for a room: its answer is seen in the room, so the target says which.
    const roomId =
      status.threadId === null
        ? null
        : (this.#agentsService()?.roomOfThread?.(status.threadId) ?? null);
    // An agent on the chief's task: its card in the chief's conversation says it too.
    const chiefId =
      status.threadId === null
        ? null
        : (this.#agentsService()?.chiefOfThread?.(status.threadId) ?? null);
    const target = {
      kind: 'agent' as const,
      agentId: status.agentId,
      threadId: status.threadId,
      ...(roomId === null ? {} : { roomId }),
      ...(chiefId === null ? {} : { chiefId }),
    };
    switch (status.state) {
      case 'waiting':
        // An ask the agent made (a question, an approval) is announced once by the agents
        // domain, with what it asks: a second, vaguer line here would be one per attempt.
        if (status.questionId !== null) return;
        this.#notify({
          kind: 'needsYou',
          title: name,
          body:
            status.waitingFor === 'review'
              ? words.agentReview
              : status.waitingFor === 'takeOver'
                ? words.agentTakeOver
                : words.agentAnswer,
          target,
        });
        return;
      case 'failed':
        if (status.threadId !== null && this.#routineThreads.has(status.threadId)) return;
        this.#notify({
          kind: 'failed',
          title: name,
          body:
            status.error === null || status.error.trim() === ''
              ? words.failed
              : clip(words.failedWith(status.error)),
          target,
        });
        return;
      case 'doneUnread': {
        if (status.threadId !== null && this.#routineThreads.has(status.threadId)) return;
        // The chief spoke first: its greeting is said where it shows, never as a notification.
        if (
          status.threadId !== null &&
          this.#agentsService()?.spokeFirst?.(status.threadId, null) === true
        ) {
          return;
        }
        const thread =
          status.threadId === null ? null : this.#o.sessions.thread({ id: status.threadId });
        const preview = clip(thread?.preview ?? '');
        this.#notify({
          kind: 'done',
          title: name,
          body: preview === '' ? words.finished : preview,
          target,
        });
        return;
      }
      default:
        return;
    }
  }

  #onRun(run: RoutineRun): void {
    if (this.#stopped) return;
    if (run.outcome === 'running') {
      if (run.threadId !== null) this.#routineThreads.add(run.threadId);
      return;
    }
    if (run.threadId !== null) this.#routineThreads.delete(run.threadId);
    if (run.outcome !== 'completed' && run.outcome !== 'failed') return;
    const words = this.#o.words();
    const routine = this.#routineNames.get(run.routineId) ?? words.aRoutine;
    const { name } = this.#agentName(run.agentId);
    this.#notify({
      kind: run.outcome === 'completed' ? 'routine' : 'failed',
      title: name,
      body:
        run.outcome === 'completed'
          ? words.routineRan(routine)
          : clip(words.routineFailed(routine, run.error ?? '')),
      target: { kind: 'agent', agentId: run.agentId, threadId: run.threadId },
    });
  }

  // ---------------------------------------------------------- pull requests

  #onPullRequest(notice: WatchNotice): void {
    if (this.#stopped) return;
    const words = this.#o.words();
    const event = notice.event;
    const said = ((): Pick<NotifyRequest, 'kind' | 'body'> | null => {
      switch (event.kind) {
        case 'checksFailed':
          return {
            kind: 'failed',
            body: words.checksFailed(event.failed.map((check) => check.name).join(', ')),
          };
        case 'checksPassed':
          return { kind: 'info', body: words.checksPassed };
        case 'changesRequested':
          return { kind: 'needsYou', body: words.changesRequested(event.reviewer ?? '') };
        case 'approved':
          return { kind: 'done', body: words.approved(event.reviewer ?? '') };
        case 'newComments':
          return { kind: 'info', body: words.newComments(event.comments.length) };
        case 'conflicts':
          return { kind: 'needsYou', body: words.conflicts };
        case 'merged':
          return { kind: 'done', body: words.merged };
        case 'closed':
          return { kind: 'info', body: words.closed };
        default:
          return null;
      }
    })();
    if (said === null) return;
    this.#notify({
      ...said,
      body: clip(said.body),
      title: clip(words.pullRequest(notice.number, notice.pullRequest.title), 120),
      target: { kind: 'pullRequest', threadId: notice.threadId, number: notice.number },
    });
  }
}
