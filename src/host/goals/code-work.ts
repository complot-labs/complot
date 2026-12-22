/**
 * Work an agent handed to Code: a normal thread of the project, in a worktree of its own, started
 * through the Code domain and followed until its work is over. Over means its turn ended, nothing
 * waits in its queue, and the project's own checks ran. What it made is read from git, the checks
 * and the code host, never from what the thread says of itself.
 *
 * Nothing here polls: it hears the engine, the Code domain and the checks. Twice at most it sends
 * the thread on by itself: a turn that failed goes on once, and checks that failed go back to it
 * once. At its tool's limit it waits for the reset. What the thread asks the person stays the
 * person's, in the thread, as in any thread of theirs.
 */
import type { Logger } from '../../node/log';
import type { ToolWait } from '../../shared/agents';
import { isBad, type TurnChecks } from '../../shared/checks';
import type { StartedThread, StartThreadParams, ThreadWorkspace } from '../../shared/code';
import type { CodeResult, TaskHold } from '../../shared/goals';
import type { PullRequestLink, PullRequestSummary, RepoRef } from '../../shared/hosting';
import { type MessageOrigin, type Thread, waitsForPerson } from '../../shared/sessions';
import type { SchedulerClock } from '../agents/scheduler';
import type { CodeTurnEvent } from '../code/service';
import type {
  CarryContext,
  SessionsEvent,
  SessionsService,
  TurnOutcome,
} from '../sessions/engine/service';
import type { CodeWork, CodeWorkStore } from './store';

/** After a turn, how long its closing snapshot may take: a machine at work takes its time. */
const SNAPSHOT_GRACE_MS = 60_000;
/** A limit whose reset the tool did not say is tried again after this long. */
const TRY_AGAIN_MS = 60 * 60_000;
/** Times the app sends a thread on by itself. */
const PUSHES = 2;
const PATHS_KEPT = 12;

/** The Code domain as this needs it. */
export interface CodePort {
  startThread(
    params: StartThreadParams & {
      readonly title: string;
      /** Who wrote the first message: the thread shows it, and is marked with it. */
      readonly origin: MessageOrigin;
    },
  ): Promise<StartedThread>;
  carry(thread: Thread): Promise<CarryContext | null>;
  workspace(threadId: string): ThreadWorkspace | null;
  /** Lines added and removed by the thread's turns so far. */
  changed(threadId: string): { readonly added: number; readonly removed: number };
}

export interface ChecksPort {
  turns(threadId: string): readonly TurnChecks[];
  /** Once it is known whether this turn has checks. */
  found(turnId: string): Promise<void>;
  /** Sends a turn's failures to the thread's tool. */
  send(threadId: string, turnId: string): Promise<void>;
}

export interface HostingPort {
  links(threadId: string): readonly PullRequestLink[];
  summary(repo: RepoRef, number: number): Promise<PullRequestSummary>;
}

export interface CodeWorksHost {
  readonly clock: SchedulerClock;
  readonly log: Logger;
  readonly store: CodeWorkStore;
  readonly sessions: Pick<SessionsService, 'thread' | 'send' | 'interrupt' | 'items' | 'subscribe'>;
  readonly code: CodePort;
  /** `null` where there is none (tests, a build without them). */
  readonly checks: () => ChecksPort | null;
  readonly hosting: () => HostingPort | null;
  /** What a thread's tool makes it wait for: now, and after a turn that ended so. */
  waitOn(thread: Thread): ToolWait | null;
  waitAfter(thread: Thread, outcome: TurnOutcome): ToolWait | null;
  /** Whether one more thread may work now, for a work that gave its place back (`goOn`). */
  hasPlace(work: CodeWork): boolean;
  /** It moved: it works, waits for the person, checks, waits for a reset. */
  moved(work: CodeWork): void;
  /** It is over. */
  ended(work: CodeWork, result: CodeResult | null): void;
}

export interface StartWork {
  readonly agentId: string;
  readonly agentName: string;
  readonly project: { readonly id: string; readonly name: string };
  readonly goalId: string | null;
  readonly task: number | null;
  readonly title: string;
  /** What the tool gets, and what a person reads of it in the thread. */
  readonly text: string;
  readonly said: string;
  readonly fromThreadId: string | null;
  readonly tool: {
    readonly providerId: string;
    readonly controls: Readonly<Record<string, string>>;
  };
}

export class CodeWorks {
  readonly #h: CodeWorksHost;
  readonly #timers = new Map<string, unknown>();
  /** Works whose thread was asking the person when the app closed: they go on by their press. */
  readonly #asked = new Set<string>();
  /** Works that could go on and wait for a place, the one that waits longest first. */
  readonly #inLine = new Set<string>();
  #off: (() => void) | null = null;
  #stopped = false;

  constructor(host: CodeWorksHost) {
    this.#h = host;
  }

  /** Follows the engine, and picks up what a previous run left open. */
  start(): void {
    this.#off = this.#h.sessions.subscribe((event) => this.#onSessions(event));
    for (const work of this.#h.store.open()) {
      if (work.threadId === null) {
        this.#finish(work, 'failed', { error: 'Complot stopped before the thread started' });
        continue;
      }
      const thread = this.#h.sessions.thread({ id: work.threadId });
      if (thread === null) {
        this.#finish(work, 'stopped', {});
      } else if (work.state === 'limited') {
        this.#at(work.id, (work.until ?? 0) - this.#h.clock.now(), () => void this.#goOn(work.id));
      } else if (waitsForPerson(thread) || thread.state === 'running') {
        // What it was asking when the app closed waits for the person: nothing is sent to it.
        if (thread.lapsed != null) this.#asked.add(work.id);
        this.#h.moved(work);
      } else {
        // Its turn went with the app: the thread goes on where it stopped.
        void this.#push(
          work,
          'Complot restarted while you were on this. Go on where you left off.',
        );
      }
    }
  }

  stop(): void {
    this.#stopped = true;
    this.#off?.();
    for (const handle of this.#timers.values()) this.#h.clock.clearTimeout(handle);
    this.#timers.clear();
  }

  /** A new thread of Code for this work, in a worktree of its own. */
  async begin(input: StartWork): Promise<CodeWork> {
    const now = this.#h.clock.now();
    const work: CodeWork = {
      id: crypto.randomUUID(),
      agentId: input.agentId,
      threadId: null,
      projectId: input.project.id,
      projectName: input.project.name,
      goalId: input.goalId,
      task: input.task,
      title: input.title,
      fromThreadId: input.fromThreadId,
      state: 'working',
      until: null,
      turnId: null,
      text: '',
      error: null,
      code: null,
      pushes: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.#h.store.save(work);
    let started: StartedThread;
    try {
      started = await this.#h.code.startThread({
        projectId: input.project.id,
        workspace: 'worktree',
        baseRef: null,
        providerId: input.tool.providerId,
        controls: input.tool.controls,
        firstMessage: input.text,
        attachments: [],
        title: input.title,
        origin: this.#origin(input),
      });
    } catch (error) {
      this.#h.store.save({ ...work, state: 'failed', updatedAt: this.#h.clock.now() });
      throw error;
    }
    return this.#save({ ...work, threadId: started.thread.id });
  }

  /** The same thread goes on with more to do. */
  async again(
    threadId: string,
    input: Pick<
      StartWork,
      'agentId' | 'agentName' | 'goalId' | 'task' | 'text' | 'said' | 'fromThreadId'
    >,
  ): Promise<CodeWork> {
    const last = this.#h.store.ofThread(threadId);
    if (last === null) throw new Error('No agent started that thread');
    this.#clear(last.id);
    const work = this.#save({
      ...last,
      goalId: input.goalId,
      task: input.task,
      fromThreadId: input.fromThreadId,
      state: 'working',
      until: null,
      error: null,
      code: null,
      pushes: 0,
    });
    await this.#h.sessions.send({
      threadId,
      text: input.text,
      attachments: [],
      whenBusy: 'queue',
      origin: this.#origin(input),
    });
    return work;
  }

  /** The person's own word to the thread, as if they had written it there. */
  async say(threadId: string, text: string): Promise<void> {
    await this.#h.sessions.send({ threadId, text, attachments: [], whenBusy: 'auto' });
  }

  /** Stops following it, and its turn; the thread and what it made stay. */
  async halt(id: string): Promise<void> {
    const work = this.#h.store.get(id);
    if (work === null || !this.isOpen(work)) return;
    this.#clear(id);
    this.#inLine.delete(id);
    this.#save({ ...work, state: 'stopped' });
    if (work.threadId === null) return;
    const state = this.#h.sessions.thread({ id: work.threadId })?.state;
    if (state === 'running' || state === 'waiting') {
      await this.#h.sessions.interrupt({ threadId: work.threadId }).catch(() => undefined);
    }
  }

  get(id: string): CodeWork | null {
    return this.#h.store.get(id);
  }

  isOpen(work: CodeWork): boolean {
    return work.state === 'working' || work.state === 'checking' || work.state === 'limited';
  }

  /** What an open work waits for now, for the person's eyes. */
  holdOf(work: CodeWork): TaskHold | null {
    if (work.state === 'checking') return { kind: 'checks' };
    const thread = work.threadId === null ? null : this.#h.sessions.thread({ id: work.threadId });
    if (this.#inLine.has(work.id)) return { kind: 'turn' };
    if (work.state === 'limited') {
      const wait = thread === null ? null : this.#h.waitOn(thread);
      return wait?.for === 'signIn'
        ? { kind: 'signIn', name: work.projectName }
        : { kind: 'limit', name: work.projectName, until: work.until };
    }
    if (thread?.lapsed != null) {
      const verb = thread.lapsed.type === 'question' ? 'answer' : 'review';
      return { kind: 'person', verb, questionId: null, text: thread.lapsed.title };
    }
    if (thread?.state !== 'waiting' || thread.pendingRequestId === null) return null;
    const { items } = this.#h.sessions.items({ threadId: thread.id, beforeSeq: null, limit: 80 });
    for (const item of items) {
      if (item.kind !== 'request' || item.request.id !== thread.pendingRequestId) continue;
      return {
        kind: 'person',
        verb: item.request.type === 'question' ? 'answer' : 'review',
        questionId: null,
        text: item.request.title,
      };
    }
    return { kind: 'person', verb: 'review', questionId: null, text: null };
  }

  /** What a thread made so far, read from git, the checks and the code host. */
  async facts(threadId: string, turnId: string | null): Promise<CodeResult | null> {
    const thread = this.#h.sessions.thread({ id: threadId });
    if (thread === null) return null;
    const carry = await this.#h.code.carry(thread).catch(() => null);
    const files = carry?.files ?? [];
    const changed = this.#h.code.changed(threadId);
    const checks = this.#checksOf(threadId, turnId);
    const names = (bad: boolean): string[] =>
      (checks?.results ?? []).flatMap((result) =>
        (bad ? isBad(result.status) : result.status === 'passed') ? [result.name] : [],
      );
    return {
      branch: carry?.branch ?? null,
      files: files.length,
      added: changed.added,
      removed: changed.removed,
      paths: files.slice(0, PATHS_KEPT).map((file) => file.path),
      checks:
        checks === null || checks.results.length === 0
          ? null
          : { passed: names(false), failed: names(true) },
      pullRequest: await this.#pullRequest(threadId),
    };
  }

  // ------------------------------------------------------------- following

  /** The Code domain measured a turn's changes. */
  onTurn(event: CodeTurnEvent): void {
    if (event.type !== 'closed') return;
    const work = this.#following(event.threadId);
    if (work === null || work.state !== 'checking' || work.turnId !== event.turnId) return;
    const checks = this.#h.checks();
    if (event.files === 0 || checks === null) {
      void this.#over(work.id);
      return;
    }
    // From here on it is the checks that say when it is over; without any, it is over now.
    this.#clear(work.id);
    const heard = (): void => {
      const now = this.#h.store.get(work.id);
      if (now === null || now.state !== 'checking' || now.turnId !== event.turnId) return;
      if (this.#checksOf(event.threadId, event.turnId) === null) void this.#over(work.id);
      else this.#checked(now);
    };
    // The checks domain hears of the turn in the same breath: asked a moment later, it knows.
    void Promise.resolve()
      .then(() => checks.found(event.turnId))
      .then(heard, heard);
  }

  onChecks(threadId: string, turnId: string): void {
    const work = this.#following(threadId);
    if (work === null || work.state !== 'checking' || work.turnId !== turnId) return;
    this.#checked(work);
  }

  /** Its copy of the project could not be made. */
  onWorkspace(workspace: ThreadWorkspace): void {
    if (workspace.state !== 'failed') return;
    const work = this.#following(workspace.threadId);
    if (work === null) return;
    this.#finish(work, 'failed', {
      error: workspace.failure?.message ?? 'The copy of the project could not be made',
    });
  }

  #onSessions(event: SessionsEvent): void {
    if (this.#stopped) return;
    if (event.type === 'threadRemoved') {
      const work = this.#following(event.threadId);
      if (work !== null) this.#finish(work, 'stopped', {});
      this.#h.store.forgetThread(event.threadId);
      return;
    }
    if (event.type === 'threadChanged') {
      if (event.thread.scope.kind === 'agent') return;
      const work = this.#following(event.thread.id);
      if (work === null) return;
      // Asked again or answered, its next turn carries it on; let go, it is over.
      if (event.thread.lapsed == null && this.#asked.delete(work.id)) {
        if (event.thread.state === 'idle') {
          this.#finish(work, 'stopped', {});
          return;
        }
      }
      // It works again (its checks' failures went back, or the person wrote in it).
      if (event.thread.state === 'running' && work.state === 'checking') {
        this.#clear(work.id);
        this.#save({ ...work, state: 'working' });
        return;
      }
      this.#h.moved(work);
      return;
    }
    if (event.type !== 'turnEnded') return;
    const work = this.#following(event.outcome.threadId);
    if (work === null || work.state !== 'working') return;
    this.#turnEnded(work, event.outcome);
  }

  #turnEnded(work: CodeWork, outcome: TurnOutcome): void {
    const thread = this.#h.sessions.thread({ id: outcome.threadId });
    // Messages wait behind it: the work goes on with them.
    if (outcome.status === 'completed' && (thread?.queued.length ?? 0) > 0) return;
    if (outcome.status === 'interrupted') {
      this.#finish({ ...work, text: outcome.text, turnId: outcome.turnId }, 'stopped', {});
      return;
    }
    if (outcome.status !== 'completed') {
      // Its tool cannot take a turn now: no fault of the work. It goes on when that is over
      // (`toolsChanged`), or at the reset; one the tool did not say is tried now and then.
      const wait = thread === null ? null : this.#h.waitAfter(thread, outcome);
      if (wait !== null) {
        this.#save({ ...work, state: 'limited', until: wait.until });
        const again = wait.until ?? this.#h.clock.now() + TRY_AGAIN_MS;
        this.#at(work.id, again - this.#h.clock.now(), () => void this.#goOn(work.id));
        return;
      }
      const error = outcome.error ?? 'The turn failed';
      if (work.pushes < PUSHES - 1) {
        void this.#push(
          work,
          `Your last turn stopped with an error (${error}). Go on where you were; if something does not work, find another way.`,
        );
        return;
      }
      this.#finish({ ...work, turnId: outcome.turnId }, 'failed', { error });
      return;
    }
    const checking = this.#save({
      ...work,
      state: 'checking',
      turnId: outcome.turnId,
      text: outcome.text,
    });
    this.#at(checking.id, SNAPSHOT_GRACE_MS, () => void this.#over(checking.id));
  }

  #checked(work: CodeWork): void {
    const threadId = work.threadId as string;
    const checks = this.#checksOf(threadId, work.turnId);
    if (checks === null) return;
    if (checks.state === 'running') {
      // They run as long as they need: each has its own limit.
      this.#clear(work.id);
      return;
    }
    const failed = checks.results.some((result) => isBad(result.status));
    const port = this.#h.checks();
    if (!failed || checks.sentAt !== null || work.pushes >= PUSHES || port === null) {
      void this.#over(work.id);
      return;
    }
    // Failed checks go back to the thread once by themselves: nobody needs to read them first.
    this.#clear(work.id);
    this.#save({ ...work, state: 'working', pushes: PUSHES });
    port.send(threadId, checks.turnId).catch((error: unknown) => {
      this.#h.log.warn('failed checks were not sent back', { error });
      void this.#over(work.id);
    });
  }

  async #over(id: string): Promise<void> {
    const work = this.#h.store.get(id);
    if (work === null || !this.isOpen(work) || this.#stopped) return;
    this.#clear(id);
    this.#finish(work, 'answered', {});
  }

  #finish(
    work: CodeWork,
    state: 'answered' | 'failed' | 'stopped',
    more: { readonly error?: string },
  ): void {
    this.#clear(work.id);
    this.#inLine.delete(work.id);
    const ended = { ...work, state, until: null, error: more.error ?? null } as CodeWork;
    this.#h.store.save({ ...ended, updatedAt: this.#h.clock.now() });
    const facts =
      ended.threadId === null
        ? Promise.resolve(null)
        : this.facts(ended.threadId, ended.turnId).catch(() => null);
    void facts.then((code) => {
      if (this.#stopped) return;
      // The thread may have been sent on meanwhile: then this end is no longer its state.
      if (this.#h.store.get(work.id)?.state !== state) return;
      const told = { ...ended, code };
      this.#h.store.save(told);
      this.#h.ended(told, code);
    });
  }

  async #push(work: CodeWork, text: string): Promise<void> {
    const pushed = this.#save({ ...work, state: 'working', until: null, pushes: work.pushes + 1 });
    try {
      await this.#h.sessions.send({
        threadId: work.threadId as string,
        text,
        attachments: [],
        whenBusy: 'queue',
        origin: { kind: 'code', workId: work.id, said: null },
      });
    } catch (error) {
      this.#finish(pushed, 'failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** A tool's sign-in or limit changed: what waited for it goes on. */
  toolsChanged(): void {
    for (const work of this.#h.store.open()) {
      if (work.state !== 'limited' || work.threadId === null) continue;
      const thread = this.#h.sessions.thread({ id: work.threadId });
      if (thread !== null && this.#h.waitOn(thread) === null) void this.#goOn(work.id);
    }
  }

  isInLine(): boolean {
    return this.#inLine.size > 0;
  }

  /** A place came free: those that wait for one go on, as many as there is room for. */
  goOn(): void {
    for (const id of [...this.#inLine]) void this.#goOn(id);
  }

  /**
   * What it waited for is over: it goes on where it stopped, once there is a place for it (it
   * gave its own back). A wait is never one of its tries.
   */
  async #goOn(id: string): Promise<void> {
    const work = this.#h.store.get(id);
    if (work === null || work.state !== 'limited') {
      this.#inLine.delete(id);
      return;
    }
    this.#clear(id);
    if (!this.#h.hasPlace(work)) {
      if (this.#inLine.has(id)) return;
      this.#inLine.add(id);
      this.#h.moved(work);
      return;
    }
    this.#inLine.delete(id);
    await this.#push(
      { ...work, pushes: work.pushes - 1 },
      'You could not take a turn for a while; now you can. Go on where you left off.',
    );
  }

  // ----------------------------------------------------------------- parts

  #origin(input: Pick<StartWork, 'agentId' | 'agentName' | 'said'>): MessageOrigin {
    return { kind: 'agent', agentId: input.agentId, name: input.agentName, said: input.said };
  }

  #following(threadId: string): CodeWork | null {
    const work = this.#h.store.ofThread(threadId);
    return work !== null && this.isOpen(work) ? work : null;
  }

  #checksOf(threadId: string, turnId: string | null): TurnChecks | null {
    if (turnId === null) return null;
    try {
      return (
        this.#h
          .checks()
          ?.turns(threadId)
          .find((run) => run.turnId === turnId) ?? null
      );
    } catch {
      return null;
    }
  }

  async #pullRequest(threadId: string): Promise<CodeResult['pullRequest']> {
    const hosting = this.#h.hosting();
    const link = hosting?.links(threadId).at(-1);
    if (hosting === null || link === undefined) return null;
    const plain = {
      repo: link.repo,
      number: link.number,
      title: null,
      url: `https://github.com/${link.repo.owner}/${link.repo.name}/pull/${link.number}`,
      state: null,
    };
    try {
      const pr = await hosting.summary(link.repo, link.number);
      return {
        ...plain,
        title: pr.title,
        url: pr.url,
        state: pr.state === 'open' && pr.draft ? 'draft' : pr.state,
      };
    } catch {
      return plain;
    }
  }

  #save(work: CodeWork): CodeWork {
    const saved = { ...work, updatedAt: this.#h.clock.now() };
    this.#h.store.save(saved);
    if (!this.#stopped) this.#h.moved(saved);
    return saved;
  }

  #at(id: string, ms: number, run: () => void): void {
    this.#clear(id);
    this.#timers.set(
      id,
      this.#h.clock.setTimeout(
        () => {
          this.#timers.delete(id);
          if (!this.#stopped) run();
        },
        Math.max(0, Math.min(ms, 2_000_000_000)),
      ),
    );
  }

  #clear(id: string): void {
    const handle = this.#timers.get(id);
    if (handle === undefined) return;
    this.#h.clock.clearTimeout(handle);
    this.#timers.delete(id);
  }
}
