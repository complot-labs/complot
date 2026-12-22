/**
 * Runs the plans of the chief of staff. The chief writes a plan once; everything between that and
 * its last word is decided here, in plain code: which task starts, who does it, what waits and
 * for what, what is tried again, and whether the chief is worth a turn. No model is asked how a
 * plan goes, and nothing is polled: this moves when a delegation, a thread of Code, an agent's
 * state or the person changes something, and one timer waits for the next plan limit to reset.
 */
import type { Logger } from '../../node/log';
import type { Agent, AgentStatus, Delegation } from '../../shared/agents';
import type { PolicyMode } from '../../shared/browser';
import {
  type CodeResult,
  GOAL_LIMITS,
  type Goal,
  type GoalTask,
  type OwnerChoice,
  type TaskChange,
  type TaskHold,
  type TaskOwner,
} from '../../shared/goals';
import { waitsForPerson } from '../../shared/sessions';
import { clampBrowser } from '../agents/access';
import type { SchedulerClock } from '../agents/scheduler';
import type { SessionsService, TurnOutcome } from '../sessions/engine/service';
import type { CodeWorks } from './code-work';
import {
  codeTaskForModel,
  needsIn,
  plannedForModel,
  planTaskForModel,
  type TaskForModel,
  taskLineForModel,
  wakeForModel,
} from './framing';
import { blockersOf, circleOf, stuckOf, unreadOf, untoldOf, wakeFor } from './plan';
import type { CodeWork, GoalRecord, GoalStore, TaskRecord } from './store';
import {
  firstWords,
  freshTask,
  ownerWords,
  restarted,
  resultOf,
  saidOf,
  sameOwner,
  stopped,
  type TaskDraft,
  tried,
} from './tasks';
import type { TeamPort } from './team';

/** A refusal in words: the chief's tools and the interface say it as it is. */
export class GoalError extends Error {
  override readonly name = 'GoalError';
  readonly code: 'goals.not_found' | 'goals.refused';

  constructor(message: string, code: GoalError['code'] = 'goals.refused') {
    super(message);
    this.code = code;
  }
}

/** Tries a task gets by itself before the chief decides. */
const FAILURES = 2;
/** Times the chief sends one task back before it has to choose something else. */
const SENT_BACK = 3;
/** A first reading that failed is tried again by itself after this long. */
const READ_AGAIN_MS = 60_000;

export interface RunnerHost {
  readonly clock: SchedulerClock;
  readonly log: Logger;
  readonly store: GoalStore;
  readonly team: TeamPort;
  readonly works: CodeWorks;
  readonly sessions: Pick<SessionsService, 'thread' | 'sendAndWait' | 'note' | 'items'>;
  readonly atOnce: () => number;
  /**
   * One more thread of Code may work now: the one ceiling of lists and plans (`work.together`),
   * and it is not a list's turn. A plain reading: it starts nothing.
   */
  readonly mayTake: () => boolean;
  /** A thread of the plans could start and was not let: a place that is a list's is its to take. */
  readonly passed: () => void;
  /** The person said this agent may start threads in that project. */
  mayStart(agentId: string, projectId: string): boolean;
  /**
   * The tool a thread started for this agent runs on, never with more access than the agent has
   * at that level.
   */
  codeTool(
    agent: Agent,
    level: PolicyMode,
  ): Promise<{
    readonly providerId: string;
    readonly controls: Readonly<Record<string, string>>;
  }>;
  /** Whether a thread runs with more access than the agent has at that level (the person widened it). */
  widerThan(threadId: string, agent: Agent, level: PolicyMode): Promise<boolean>;
  project(id: string): { readonly id: string; readonly name: string } | null;
  changed(goal: Goal): void;
  removed(id: string): void;
  /** The person has to allow work in a project: said once per plan and project. */
  asksToAllow(goal: Goal, projectId: string, name: string): void;
  /** What the person owes the plans changed. */
  asksChanged(): void;
}

export class GoalRunner {
  readonly #h: RunnerHost;
  readonly #running = new Map<string, GoalRecord>();
  /** What each plan looked like when it was last told, so nothing is told twice. */
  readonly #told = new Map<string, string>();
  /** Asks to allow a project that were said, by plan and project. */
  readonly #asked = new Set<string>();
  /** Plans that ended and still leave something for the person. */
  readonly #owed = new Map<string, GoalRecord>();
  /** Works in Code whose tool is at its limit or signed out: they give their place back. */
  readonly #limited = new Set<string>();
  readonly #pumping = new Set<string>();
  readonly #pumpAgain = new Set<string>();
  #timer: unknown = null;
  #stopped = false;

  constructor(host: RunnerHost) {
    this.#h = host;
  }

  // ------------------------------------------------------------- lifecycle

  /** Picks up the plans a previous run left. */
  start(): void {
    for (const goal of this.#h.store.owed()) this.#owed.set(goal.id, goal);
    for (const goal of this.#h.store.running()) {
      this.#running.set(goal.id, goal);
      for (const { state, workId } of goal.tasks) {
        const work = state === 'working' && workId !== null ? this.#h.works.get(workId) : null;
        if (work?.state === 'limited') this.#limited.add(work.id);
      }
      if (goal.wake === null) continue;
      // The chief's reading went with the app: it reads again what it had not finished.
      this.#edit(goal.id, (now) => ({ ...now, wake: null, tasks: untell(now.tasks) }));
    }
    for (const goal of [...this.#running.values()]) {
      for (const task of goal.tasks) {
        if (task.state === 'working') this.#reconcile(goal.id, task);
      }
    }
    for (const id of [...this.#running.keys()]) this.#pump(id);
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) this.#h.clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** A task a previous run had under way: still open, over meanwhile, or never handed over. */
  #reconcile(goalId: string, task: TaskRecord): void {
    if (task.workId !== null) {
      // Open work follows itself up (`CodeWorks.start`); work that ended is counted now.
      const work = this.#h.works.get(task.workId);
      if (work !== null && this.#h.works.isOpen(work)) return;
      if (work?.threadId != null) {
        const ended = work;
        void this.#h.works
          .facts(work.threadId, work.turnId)
          .catch(() => null)
          .then((code) => this.workEnded(ended, code));
        return;
      }
    }
    const delegation =
      task.delegationId === null ? null : this.#h.team.delegation(task.delegationId);
    if (delegation !== null) {
      // The level it was asked at is kept with the plan, not with the message.
      const level = this.#running.get(goalId)?.level;
      if (level !== undefined) this.#h.team.askedAt(delegation.id, level);
      this.delegationChanged(delegation);
      return;
    }
    this.#task(goalId, task.number, (now) => ({ ...now, state: 'waiting', startedAt: null }));
  }

  // --------------------------------------------------------------- reading

  list(limit: number): Goal[] {
    return this.#h.store.list(limit).map((goal) => this.view(this.#running.get(goal.id) ?? goal));
  }

  get(id: string): GoalRecord | null {
    return this.#running.get(id) ?? this.#h.store.get(id);
  }

  view(goal: GoalRecord): Goal {
    const { held } = goal;
    return {
      id: goal.id,
      agentId: goal.agentId,
      threadId: goal.threadId,
      itemId: goal.itemId,
      title: goal.title,
      state: goal.state,
      reading: goal.wake !== null,
      needs: goal.needs,
      wordItemId: goal.wordItemId,
      asks: this.#asksOf(goal),
      held: held !== null && held.until === null ? { error: held.error } : null,
      createdAt: goal.createdAt,
      updatedAt: goal.updatedAt,
      endedAt: goal.endedAt,
      tasks: goal.tasks.map((task) => this.#viewTask(goal, task)),
    };
  }

  #viewTask(goal: GoalRecord, task: TaskRecord): GoalTask {
    return {
      number: task.number,
      title: task.title,
      task: task.task,
      done: task.done,
      after: task.after,
      owner: this.#named(task.owner),
      state: task.state,
      hold: goal.state === 'running' ? this.#holdOf(goal, task) : null,
      result: task.result,
      code: task.code,
      error: task.error,
      threadId: task.threadId,
      turnId: task.turnId,
      words: task.words,
      skipped: task.skipped,
      tries: task.tries,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
    };
  }

  /** The owner by its name of today. */
  #named(owner: TaskOwner): TaskOwner {
    const name =
      owner.kind === 'agent'
        ? this.#h.team.get(owner.agentId)?.name
        : this.#h.project(owner.projectId)?.name;
    return name === undefined ? owner : { ...owner, name };
  }

  #holdOf(goal: GoalRecord, task: TaskRecord): TaskHold | null {
    if (task.state === 'waiting') {
      const blockers = blockersOf(goal.tasks, task);
      if (blockers.length > 0) return { kind: 'after', tasks: blockers };
      const pick = this.#pick(goal, task);
      return 'hold' in pick ? pick.hold : null;
    }
    if (task.state !== 'working') return null;
    if (task.owner.kind === 'code') {
      const work = task.workId === null ? null : this.#h.works.get(task.workId);
      return work === null ? null : this.#h.works.holdOf(work);
    }
    const status = this.#h.team.status(task.owner.agentId);
    if (status === null) return null;
    if (status.state === 'waiting' && (status.threadId ?? task.threadId) === task.threadId) {
      return {
        kind: 'person',
        verb:
          status.waitingFor === 'takeOver'
            ? 'takeOver'
            : status.waitingFor === 'answer'
              ? 'answer'
              : 'review',
        questionId: status.questionId ?? null,
        text: null,
      };
    }
    if (status.state === 'limited') {
      return { kind: 'limit', name: task.owner.name, until: status.resetsAt };
    }
    return null;
  }

  /** Projects a plan's tasks need and the person has not allowed, said ahead of their turn. */
  #asksOf(goal: GoalRecord): Goal['asks'] {
    if (goal.state !== 'running') return [];
    const asks = new Map<string, string>();
    for (const task of goal.tasks) {
      const { owner } = task;
      if (task.state !== 'waiting' || task.byPerson || owner.kind !== 'code') continue;
      if (this.#h.mayStart(goal.agentId, owner.projectId)) continue;
      const project = this.#h.project(owner.projectId);
      if (project !== null) asks.set(project.id, project.name);
    }
    return [...asks].map(([projectId, name]) => ({ projectId, name }));
  }

  /** How the chief's running plans stand, for the chief when it asks. */
  linesFor(agentId: string): string[] {
    return [...this.#running.values()]
      .filter((goal) => goal.agentId === agentId)
      .flatMap((goal) => [
        `Plan "${goal.title}":`,
        ...this.view(goal).tasks.map((task) => `- ${taskLineForModel(task)}`),
      ]);
  }

  /** What each conversation was last told of its plans. */
  readonly #noted = new Map<string, string>();

  /**
   * How a conversation's plans stand, to go behind the next message in it when that changed: the
   * chief answers "how is it going" without looking. A message that wakes it says it itself.
   */
  noteFor(threadId: string): string | null {
    const goals = [...this.#running.values()].filter((goal) => goal.threadId === threadId);
    const now = goals
      .flatMap((goal) => [`"${goal.title}"`, ...this.view(goal).tasks.map(taskLineForModel)])
      .join('\n');
    if (now === (this.#noted.get(threadId) ?? '')) return null;
    this.#noted.set(threadId, now);
    if (now === '' || goals.some((goal) => goal.wake !== null)) return null;
    return `(Your plans now:\n${now})`;
  }

  /** The running plans, for what in them waits for the person. */
  waiting(): Goal[] {
    return [...this.#running.values()].map((goal) => this.view(goal));
  }

  // ------------------------------------------------------------ the chief's

  /** The chief's plan: a new one, or more tasks for the one that runs. */
  plan(
    chief: Agent,
    threadId: string,
    input: {
      readonly goal: string;
      readonly add: boolean;
      readonly tasks: readonly TaskDraft[];
      /** The level the turn that plans works at. */
      readonly level: PolicyMode;
    },
  ): string {
    if (input.tasks.length === 0) throw new GoalError('The plan has no tasks.');
    const mine = [...this.#running.values()].filter((goal) => goal.agentId === chief.id);
    const running = input.add
      ? (mine.filter((goal) => goal.threadId === threadId).at(-1) ?? mine.at(-1) ?? null)
      : null;
    if (input.add && running === null) {
      throw new GoalError('No plan of yours is running: call plan without add.');
    }
    const from = running?.tasks.length ?? 0;
    if (from + input.tasks.length > GOAL_LIMITS.tasks) {
      throw new GoalError(`A plan has at most ${GOAL_LIMITS.tasks} tasks.`);
    }
    if (running === null && mine.length >= GOAL_LIMITS.running) {
      throw new GoalError(
        `You already run ${mine.length} plans; add to one of them, or wait for one to end.`,
      );
    }
    const tasks = input.tasks.map((draft, index) => freshTask(draft, from + index + 1));
    const all = [...(running?.tasks ?? []), ...tasks];
    const numbers = new Set(all.map((task) => task.number));
    for (const task of tasks) {
      const unknown = task.after.find((number) => !numbers.has(number));
      if (unknown !== undefined) {
        throw new GoalError(`Task ${task.number} comes after ${unknown}, which is not a task.`);
      }
    }
    const circle = circleOf(all);
    if (circle !== null) {
      throw new GoalError(`Tasks ${circle.join(', ')} wait for each other; one has to go first.`);
    }
    const goalId = running?.id ?? this.#create(chief, threadId, input, tasks);
    if (running !== null) {
      this.#edit(goalId, (before) => ({
        ...before,
        tasks: all,
        level: clampBrowser(input.level, before.level),
      }));
    }
    this.#pump(goalId);
    const shown = this.view(this.#require(goalId));
    return plannedForModel(shown.title, shown.tasks.map(taskLineForModel));
  }

  #create(
    chief: Agent,
    threadId: string,
    { goal, level }: { readonly goal: string; readonly level: PolicyMode },
    tasks: readonly TaskRecord[],
  ): string {
    const now = this.#h.clock.now();
    const id = crypto.randomUUID();
    const title = goal.trim().slice(0, GOAL_LIMITS.title);
    if (title === '') throw new GoalError('Name the goal in a few words.');
    const itemId = this.#h.sessions.note(threadId, {
      level: 'info',
      code: 'goal',
      text: title,
      resetsAt: null,
      subject: { kind: 'goal', id },
    });
    const made: GoalRecord = {
      id,
      agentId: chief.id,
      threadId,
      itemId,
      title,
      state: 'running',
      level,
      tasks,
      wake: null,
      held: null,
      news: [],
      needs: [],
      wordItemId: null,
      createdAt: now,
      updatedAt: now,
      endedAt: null,
    };
    this.#h.store.save(made, null);
    this.#running.set(id, made);
    this.#tell(made);
    return id;
  }

  /** The chief changes one task of its plan. */
  async change(
    chief: Agent,
    input: {
      readonly number: number;
      readonly to: 'send_back' | 'give_to' | 'skip';
      readonly text: string;
      readonly owner: TaskOwner | null;
      readonly level: PolicyMode;
    },
  ): Promise<string> {
    const { number } = input;
    const goal = this.#goalWith(chief.id, number);
    const task = goal?.tasks.find((entry) => entry.number === number);
    if (goal === null || task === undefined) {
      throw new GoalError(`No plan of yours has a task ${number}.`);
    }
    // What a stricter turn changes keeps its level, and so does what the plan does after it.
    const stricter = clampBrowser(input.level, goal.level);
    if (input.to === 'skip') {
      this.#task(goal.id, number, (now) => ({
        ...stopped(now, this.#h.clock.now()),
        skipped: true,
      }));
      await this.#letGo(task);
      this.#pump(goal.id);
      return `Task ${number} is skipped; what comes after it goes on without it.`;
    }
    if (input.to === 'give_to') {
      if (input.owner === null) throw new GoalError('Say who takes it.');
      this.#reopen(goal.id);
      this.#edit(goal.id, (now) => ({ ...now, level: stricter }));
      await this.#move(goal.id, task, input.owner, input.text, 'chief');
      return `Task ${number} goes to ${ownerWords(input.owner)}.`;
    }
    if (input.text.trim() === '') throw new GoalError('Say what to fix.');
    if (task.state === 'working' || task.state === 'waiting') {
      throw new GoalError(`Task ${number} has no result to send back yet.`);
    }
    if (task.sentBack >= SENT_BACK) {
      throw new GoalError(
        `Task ${number} came back ${SENT_BACK} times already. Give it to someone else, or skip it and tell the person.`,
      );
    }
    this.#reopen(goal.id);
    this.#edit(goal.id, (now) => ({ ...now, level: stricter }));
    this.#task(goal.id, number, (now) => ({
      ...restarted(now, { why: input.text.trim(), by: 'chief' }, true),
      sentBack: now.sentBack + 1,
      tries: [...now.tries, tried(now, 'sentBack', input.text, this.#h.clock.now())],
    }));
    this.#pump(goal.id);
    return `Task ${number} goes back to ${ownerWords(task.owner)}.`;
  }

  /** The person told the chief to end it: the plan it made last. */
  async stopFor(chief: Agent): Promise<string> {
    const goal = [...this.#running.values()].filter((entry) => entry.agentId === chief.id).at(-1);
    if (goal === undefined) throw new GoalError('No plan of yours is running.');
    await this.stopGoal(goal.id);
    return `The plan "${goal.title}" is stopped. What was made stays.`;
  }

  /** The chief's plan a task number means: the one it reads, one that runs, else its last. */
  #goalWith(agentId: string, number: number): GoalRecord | null {
    const mine = [...this.#running.values()].filter(
      (goal) => goal.agentId === agentId && goal.tasks.some((task) => task.number === number),
    );
    const found = mine.find((goal) => goal.wake !== null) ?? mine.at(-1);
    if (found !== undefined) return found;
    const last = this.#h.store.list(20).find((goal) => goal.agentId === agentId) ?? null;
    return last?.tasks.some((task) => task.number === number) === true ? last : null;
  }

  // ----------------------------------------------------------- the person's

  async personChanges(goalId: string, number: number, change: TaskChange): Promise<Goal> {
    const task = this.#require(goalId).tasks.find((entry) => entry.number === number);
    if (task === undefined) throw new GoalError(`No task ${number}`, 'goals.not_found');
    const name = `task ${number} (${task.title})`;
    const open = task.state === 'working' || task.state === 'waiting';
    switch (change.kind) {
      case 'stop': {
        if (!open) break;
        this.#task(goalId, number, (now) => stopped(now, this.#h.clock.now()));
        this.#news(goalId, `They stopped ${name}.`);
        await this.#letGo(task);
        break;
      }
      case 'give': {
        const owner = this.#owner(change.to);
        this.#reopen(goalId);
        this.#news(goalId, `They gave ${name} to ${ownerWords(owner)}.`);
        await this.#move(goalId, task, owner, '', 'person');
        break;
      }
      case 'say': {
        const text = change.text.trim().slice(0, GOAL_LIMITS.word);
        if (text === '') break;
        this.#reopen(goalId);
        this.#news(goalId, `They added to ${name}: ${text}`);
        await this.#said(goalId, task, text);
        break;
      }
      case 'again': {
        if (open) break;
        this.#reopen(goalId);
        this.#news(goalId, `They started ${name} again.`);
        this.#task(goalId, number, (now) => restarted(now, null, false));
        break;
      }
    }
    this.#pump(goalId);
    return this.view(this.#require(goalId));
  }

  /** A word of the person's for a task: with it when it starts, into its turn, or on top of it. */
  async #said(goalId: string, task: TaskRecord, text: string): Promise<void> {
    const words = (now: TaskRecord): TaskRecord => ({ ...now, words: [...now.words, text] });
    if (task.state === 'waiting') {
      this.#task(goalId, task.number, words);
      return;
    }
    if (task.state !== 'working') {
      this.#task(goalId, task.number, (now) =>
        restarted(words(now), { why: text, by: 'person' }, now.threadId !== null),
      );
      return;
    }
    if (task.owner.kind === 'code' && task.threadId !== null) {
      this.#task(goalId, task.number, words);
      await this.#h.works.say(task.threadId, text);
      return;
    }
    // Its turn goes on; the word goes to the same conversation when it ends.
    this.#task(goalId, task.number, (now) => ({
      ...words(now),
      unheard: [...now.unheard, text],
    }));
  }

  personAdds(goalId: string, text: string, to: OwnerChoice): Goal {
    const goal = this.#require(goalId);
    const said = text.trim().slice(0, GOAL_LIMITS.text);
    if (said === '') throw new GoalError('The task is empty');
    if (goal.tasks.length >= GOAL_LIMITS.tasks) {
      throw new GoalError(`A plan has at most ${GOAL_LIMITS.tasks} tasks`);
    }
    const owner = this.#owner(to);
    const number = goal.tasks.length + 1;
    const draft: TaskDraft = {
      title: firstWords(said),
      task: said,
      done: '',
      owner,
      others: [],
      after: [],
      readAtEnd: false,
      pullRequest: false,
    };
    this.#reopen(goalId);
    this.#edit(goalId, (now) => ({
      ...now,
      tasks: [...now.tasks, { ...freshTask(draft, number), byPerson: true }],
    }));
    this.#news(goalId, `They added task ${number} for ${ownerWords(owner)}: ${said}`);
    this.#pump(goalId);
    return this.view(this.#require(goalId));
  }

  /** The person ends the plan: what runs stops, what was made stays, nobody is woken. */
  async stopGoal(goalId: string): Promise<Goal> {
    const goal = this.#require(goalId);
    if (goal.state !== 'running') return this.view(goal);
    const ended = this.#finish(goalId, 'stopped');
    for (const task of goal.tasks) await this.#letGo(task);
    for (const id of [...this.#running.keys()]) this.#pump(id);
    return this.view(ended);
  }

  /** The person asks for the reading that failed again. */
  readAgain(goalId: string): Goal {
    this.#require(goalId);
    this.#edit(goalId, (now) => ({ ...now, held: null }));
    this.#pump(goalId);
    return this.view(this.#require(goalId));
  }

  // ------------------------------------------------ what a plan leaves behind

  /** Plans that ended and wait for the person's word. */
  owed(): Goal[] {
    return [...this.#owed.values()].map((goal) => this.view(goal));
  }

  owesIn(threadId: string): boolean {
    return [...this.#owed.values()].some((goal) => goal.threadId === threadId);
  }

  /** The person wrote in that conversation: the chief has the word again. */
  personWrote(threadId: string, at: number): void {
    for (const goal of [...this.#owed.values()]) {
      if (goal.threadId === threadId && at >= (goal.endedAt ?? 0)) this.#owes(goal, []);
    }
  }

  /** One of the things it left is done. */
  settle(goalId: string, need: string): Goal {
    const goal = this.#require(goalId);
    if (goal.state !== 'running') {
      this.#owes(
        goal,
        goal.needs.filter((entry) => entry !== need),
      );
    }
    return this.view(this.#require(goalId));
  }

  #owes(before: GoalRecord, needs: readonly string[]): void {
    if (this.#stopped || needs.length === before.needs.length) return;
    const after = { ...before, needs, updatedAt: this.#h.clock.now() };
    if (needs.length === 0) this.#owed.delete(after.id);
    else this.#owed.set(after.id, after);
    this.#h.store.save(after, before);
    this.#tell(after);
    this.#h.asksChanged();
  }

  /** The item of the chief's last words in a turn: where what it left for the person is read. */
  #wordOf(threadId: string, turnId: string | null): string | null {
    if (turnId === null) return null;
    const { items } = this.#h.sessions.items({ threadId, beforeSeq: null, limit: 40 });
    return items.findLast((item) => item.kind === 'text' && item.turnId === turnId)?.id ?? null;
  }

  /** The person answered whether this chief may start threads in a project. */
  answered(goalId: string, projectId: string, yes: boolean): Goal {
    this.#require(goalId);
    if (!yes) {
      const now = this.#h.clock.now();
      const refused = this.#require(goalId).tasks.filter(
        (task) =>
          task.state === 'waiting' &&
          !task.byPerson &&
          task.owner.kind === 'code' &&
          task.owner.projectId === projectId,
      );
      const numbers = new Set(refused.map((task) => task.number));
      this.#edit(goalId, (goal) => ({
        ...goal,
        tasks: goal.tasks.map((task) => (numbers.has(task.number) ? stopped(task, now) : task)),
      }));
      if (numbers.size > 0) {
        const name = this.#h.project(projectId)?.name ?? 'that project';
        this.#news(
          goalId,
          `They did not allow threads of Code in ${name}, so this stopped: task ${[...numbers].join(', ')}.`,
        );
      }
    }
    for (const id of [...this.#running.keys()]) this.#pump(id);
    this.#h.asksChanged();
    return this.view(this.#require(goalId));
  }

  // --------------------------------------------------------- what happened

  /** A delegation of a plan moved. */
  delegationChanged(delegation: Delegation): void {
    if (this.#stopped) return;
    const found = this.#find((task) => task.delegationId === delegation.id);
    if (found === null || found.task.state !== 'working') return;
    const { goal, task } = found;
    const now = this.#h.clock.now();
    const where = {
      threadId: delegation.toThreadId ?? task.threadId,
      turnId: delegation.toTurnId ?? task.turnId,
    };
    switch (delegation.state) {
      case 'sent':
      case 'working':
        this.#task(goal.id, task.number, (before) => ({ ...before, ...where }));
        return;
      case 'replied':
      case 'done':
        this.#task(goal.id, task.number, (before) =>
          before.unheard.length > 0
            ? // The person added something while it worked: it goes on with that before it counts.
              {
                ...restarted(before, { why: before.unheard.join('\n\n'), by: 'person' }, true),
                ...where,
                unheard: [],
              }
            : {
                ...before,
                ...where,
                state: 'answered',
                result: (delegation.reply ?? '').slice(0, GOAL_LIMITS.result),
                error: null,
                endedAt: now,
              },
        );
        break;
      case 'failed':
        if (
          delegation.reason === 'limited' ||
          delegation.reason === 'notStarted' ||
          this.#cannotNow(task.owner)
        ) {
          // It never started, or its tool cannot take a turn now: no try was lost. It starts
          // again, with whoever can take it, or waits.
          this.#task(goal.id, task.number, (before) => ({
            ...before,
            ...where,
            state: 'waiting',
            startedAt: null,
            goesOn: true,
          }));
        } else if (delegation.reason === 'stopped') {
          this.#task(goal.id, task.number, (before) => ({ ...stopped(before, now), ...where }));
          this.#news(goal.id, `They stopped task ${task.number} (${task.title}).`);
        } else {
          this.#task(goal.id, task.number, (before) => ({ ...before, ...where }));
          this.#failed(
            goal.id,
            task.number,
            delegation.toolError ?? delegation.error ?? 'The turn failed',
          );
        }
        break;
      default:
        this.#failed(goal.id, task.number, delegation.error ?? 'It was not taken');
    }
    this.#pumpAll(goal.id);
  }

  /**
   * Work in Code moved: what it waits for shows on its task. One whose tool is at its limit gives
   * its place back, and takes one again before it goes on (`CodeWorks.goOn`).
   */
  workMoved(work: CodeWork): void {
    if (this.#stopped || work.goalId === null) return;
    const goal = this.#running.get(work.goalId);
    if (goal === undefined) return;
    const limited = work.state === 'limited';
    const moved = limited !== this.#limited.has(work.id);
    if (limited) this.#limited.add(work.id);
    else this.#limited.delete(work.id);
    this.#tell(goal);
    if (moved) this.#pumpAll(goal.id);
  }

  /** Work in Code is over. */
  workEnded(work: CodeWork, code: CodeResult | null): void {
    if (this.#stopped || work.goalId === null) return;
    const found = this.#find((task) => task.workId === work.id);
    if (found === null || found.task.state !== 'working') return;
    const { goal, task } = found;
    const now = this.#h.clock.now();
    this.#limited.delete(work.id);
    if (work.state === 'answered') {
      this.#task(goal.id, task.number, (before) => ({
        ...before,
        state: 'answered',
        result: work.text.slice(0, GOAL_LIMITS.result),
        code,
        error: null,
        turnId: work.turnId,
        endedAt: now,
      }));
    } else if (work.state === 'failed') {
      this.#task(goal.id, task.number, (before) => ({ ...before, code }));
      // It already went on once by itself: that was its second try.
      this.#failed(goal.id, task.number, work.error ?? 'The turn failed', FAILURES - 1);
    } else {
      this.#task(goal.id, task.number, (before) => ({ ...stopped(before, now), code }));
      this.#news(goal.id, `They stopped task ${task.number} (${task.title}).`);
    }
    this.#pumpAll(goal.id);
  }

  /**
   * The places its threads of Code take under the shared ceiling. One that asks the person keeps
   * its place, as in a list: it goes on the moment they answer. One whose tool cannot take a turn
   * for hours gives it back.
   */
  threadsAtWork(): number {
    let count = 0;
    for (const goal of this.#running.values()) {
      for (const task of goal.tasks) {
        if (task.state !== 'working' || task.owner.kind !== 'code') continue;
        if (task.workId === null || !this.#limited.has(task.workId)) count += 1;
      }
    }
    return count;
  }

  /** A tool's sign-in, its plan's limit or a ceiling changed: what waited for it goes on. */
  toolsChanged(): void {
    if (this.#stopped) return;
    // What was started already goes on before anything new starts.
    this.#h.works.goOn();
    for (const id of [...this.#running.keys()]) this.#pump(id);
    if (this.wantsPlace()) this.#h.passed();
  }

  /** An agent's state moved: one that is free again, at its limit, or waits for the person. */
  statusChanged(status: AgentStatus): void {
    if (this.#stopped) return;
    const isIt = (owner: TaskOwner): boolean =>
      owner.kind === 'agent' && owner.agentId === status.agentId;
    for (const goal of [...this.#running.values()]) {
      const mine =
        goal.agentId === status.agentId ||
        goal.tasks.some(
          (task) =>
            (task.state === 'waiting' || task.state === 'working') &&
            (isIt(task.owner) || task.others.some(isIt)),
        );
      if (mine) this.#pump(goal.id);
    }
  }

  /** An agent was changed or deleted. */
  agentChanged(id: string, agent: Agent | null): void {
    if (this.#stopped) return;
    if (agent === null) {
      for (const goal of [...this.#owed.values()]) if (goal.agentId === id) this.#owes(goal, []);
    }
    for (const goal of [...this.#running.values()]) {
      if (goal.agentId === id && agent === null) void this.stopGoal(goal.id);
      else this.#pump(goal.id);
    }
  }

  /** A conversation's turn ended: a chief that was busy can read now. */
  turnEnded(threadId: string): void {
    if (this.#stopped) return;
    for (const goal of [...this.#running.values()]) {
      if (goal.threadId === threadId) this.#pump(goal.id);
    }
  }

  // --------------------------------------------------------------- running

  /** Starts what can start, then wakes the chief if it is worth a turn. */
  #pump(goalId: string): void {
    if (this.#stopped) return;
    if (this.#pumping.has(goalId)) {
      this.#pumpAgain.add(goalId);
      return;
    }
    this.#pumping.add(goalId);
    try {
      do {
        this.#pumpAgain.delete(goalId);
        this.#startWhatCan(goalId);
      } while (this.#pumpAgain.has(goalId));
      this.#wakeIfWorth(goalId);
      const goal = this.#running.get(goalId);
      if (goal !== undefined) this.#tell(goal);
    } finally {
      this.#pumping.delete(goalId);
    }
    this.#arm();
  }

  /** The plan first; then the others, for whom a place may be free now. */
  #pumpAll(goalId: string): void {
    // What was started already goes on before anything new starts.
    this.#h.works.goOn();
    this.#pump(goalId);
    for (const id of [...this.#running.keys()]) if (id !== goalId) this.#pump(id);
    if (this.wantsPlace()) this.#h.passed();
  }

  #startWhatCan(goalId: string): void {
    const asks = this.#running.get(goalId);
    if (asks !== undefined) this.#askToAllow(asks);
    for (const { number } of this.#running.get(goalId)?.tasks ?? []) {
      const goal = this.#running.get(goalId);
      const task = goal?.tasks.find((entry) => entry.number === number);
      if (goal === undefined || task === undefined || task.state !== 'waiting') continue;
      if (blockersOf(goal.tasks, task).length > 0) continue;
      const pick = this.#pick(goal, task);
      if ('hold' in pick) continue;
      if ('gone' in pick) {
        this.#task(goalId, number, (now) => ({
          ...now,
          state: 'failed',
          error: 'Nobody is left to do it',
          endedAt: this.#h.clock.now(),
          told: false,
        }));
        continue;
      }
      this.#begin(goalId, number, pick.owner, pick.passed);
    }
  }

  /** Whoever can take a task now, passing over one that cannot work; or what it waits for. */
  #pick(
    goal: GoalRecord,
    task: TaskRecord,
    hasPlace: () => boolean = () => this.hasPlace(),
  ):
    | { readonly owner: TaskOwner; readonly passed: 'limited' | 'moved' | null }
    | { readonly hold: TaskHold }
    | { readonly gone: true } {
    const holds: TaskHold[] = [];
    let passed: 'limited' | 'moved' = 'moved';
    for (const owner of [task.owner, ...task.others]) {
      if (owner.kind === 'code') {
        const project = this.#h.project(owner.projectId);
        if (project === null) continue;
        if (!task.byPerson && !this.#h.mayStart(goal.agentId, owner.projectId)) {
          holds.push({ kind: 'allow', projectId: project.id, name: project.name });
          continue;
        }
        const wait = this.#codeWait(goal.agentId);
        if (wait !== null) {
          holds.push(wait);
          passed = 'limited';
          continue;
        }
        if (!hasPlace()) return { hold: { kind: 'turn' } };
      } else {
        const agent = this.#h.team.get(owner.agentId);
        if (agent === null) continue;
        if (agent.paused) {
          holds.push({ kind: 'paused', agentId: agent.id, name: agent.name });
          continue;
        }
        const wait = this.#h.team.waitOf(agent.id);
        if (wait !== null) {
          holds.push(
            wait.for === 'signIn'
              ? { kind: 'signIn', name: agent.name }
              : { kind: 'limit', name: agent.name, until: wait.until },
          );
          passed = 'limited';
          continue;
        }
        // The one whose kind of work it is, busy for a while, is worth the wait.
        if (this.#onATask(agent.id)) return { hold: { kind: 'turn' } };
      }
      if (this.#atWork() >= this.#h.atOnce()) return { hold: { kind: 'turn' } };
      return { owner, passed: owner === task.owner ? null : passed };
    }
    if (holds.length === 0) return { gone: true };
    const allow = holds.find((hold) => hold.kind === 'allow');
    if (allow !== undefined) return { hold: allow };
    const last = Number.MAX_SAFE_INTEGER;
    const soonest = holds
      .flatMap((hold) => (hold.kind === 'limit' ? [hold] : []))
      .sort((a, b) => (a.until ?? last) - (b.until ?? last))[0];
    return { hold: soonest ?? (holds[0] as TaskHold) };
  }

  /** The agent is on a task of some plan. */
  #onATask(agentId: string): boolean {
    return [...this.#running.values()].some((goal) =>
      goal.tasks.some(
        ({ state, owner }) =>
          state === 'working' && owner.kind === 'agent' && owner.agentId === agentId,
      ),
    );
  }

  /** What a chief's threads of Code wait for, while one of them does: another would wait for it too. */
  #codeWait(agentId: string): TaskHold | null {
    for (const goal of this.#running.values()) {
      if (goal.agentId !== agentId) continue;
      for (const task of goal.tasks) {
        if (task.workId === null || !this.#limited.has(task.workId)) continue;
        const hold = this.#holdOf(goal, task);
        if (hold?.kind === 'limit' || hold?.kind === 'signIn') return hold;
      }
    }
    return null;
  }

  /** Tasks of every plan that work now; one that waits for the person takes nobody's place. */
  #atWork(): number {
    let count = 0;
    for (const goal of this.#running.values()) {
      for (const task of goal.tasks) {
        if (task.state === 'working' && this.#holdOf(goal, task)?.kind !== 'person') count += 1;
      }
    }
    return count;
  }

  /** One more thread of Code may work now. */
  hasPlace(): boolean {
    return this.#h.mayTake();
  }

  /** A thread of Code would start, or go on, if there were a place for it. */
  wantsPlace(): boolean {
    if (this.#stopped) return false;
    if (this.#h.works.isInLine()) return true;
    for (const goal of this.#running.values()) {
      for (const task of goal.tasks) {
        if (task.state !== 'waiting' || blockersOf(goal.tasks, task).length > 0) continue;
        const pick = this.#pick(goal, task, () => true);
        if ('owner' in pick && pick.owner.kind === 'code') return true;
      }
    }
    return false;
  }

  #begin(
    goalId: string,
    number: number,
    owner: TaskOwner,
    passed: 'limited' | 'moved' | null,
  ): void {
    const now = this.#h.clock.now();
    this.#task(goalId, number, (task) => ({
      ...task,
      state: 'working',
      ...(passed === null
        ? {}
        : {
            owner,
            others: [...task.others.filter((other) => !sameOwner(other, owner)), task.owner],
            tries: [...task.tries, tried(task, passed, null, now)],
            goesOn: false,
          }),
      result: null,
      code: null,
      error: null,
      startedAt: now,
      endedAt: null,
      told: false,
    }));
    this.#handOver(goalId, number).catch((error: unknown) => {
      if (this.#stopped) return;
      this.#h.log.info('a task was not handed over', { goalId, number, error });
      if (!this.#stillWorks(goalId, number, owner)) return;
      if (this.#cannotNow(owner)) {
        this.#task(goalId, number, (now) => ({ ...now, state: 'waiting', startedAt: null }));
      } else {
        this.#failed(goalId, number, error instanceof Error ? error.message : String(error));
      }
      this.#pump(goalId);
    });
  }

  async #handOver(goalId: string, number: number): Promise<void> {
    const goal = this.#running.get(goalId);
    const task = goal?.tasks.find((entry) => entry.number === number);
    const chief = goal === undefined ? null : this.#h.team.get(goal.agentId);
    if (goal === undefined || task === undefined || chief === null) return;
    const input: TaskForModel = {
      goal: goal.title,
      task: task.task,
      done: task.done,
      chief: chief.name,
      from: goal.tasks
        .filter((entry) => task.after.includes(entry.number) && !entry.skipped)
        .map(resultOf),
      words: task.words,
      again: task.again,
      goesOn: task.goesOn,
    };
    if (task.owner.kind === 'agent') {
      const delegation = await this.#h.team.handOut({
        chiefId: chief.id,
        fromThreadId: goal.threadId,
        agentId: task.owner.agentId,
        said: saidOf(task),
        text: planTaskForModel(input),
        level: goal.level,
        follows: task.goesOn ? task.delegationId : null,
      });
      if (!this.#stillWorks(goalId, number, task.owner)) {
        // Someone changed it meanwhile.
        await this.#h.team.takeBack(delegation.id);
        return;
      }
      this.#task(goalId, number, (now) => ({
        ...now,
        delegationId: delegation.id,
        workId: null,
        threadId: delegation.toThreadId,
        again: null,
      }));
      // What happened to it while it was handed over.
      const current = this.#h.team.delegation(delegation.id);
      if (current !== null) this.delegationChanged(current);
      return;
    }
    const project = this.#h.project(task.owner.projectId);
    if (project === null) throw new GoalError('The project is gone');
    const common = {
      agentId: chief.id,
      agentName: chief.name,
      goalId,
      task: number,
      text: codeTaskForModel({ ...input, pullRequest: task.pullRequest }),
      said: saidOf(task),
      fromThreadId: null,
    };
    const goesOn = task.goesOn && task.workId !== null ? task.threadId : null;
    // The level the plan was asked at, never looser than the chief works at now.
    const level = clampBrowser(goal.level, await this.#h.team.levelNow(chief.id, null));
    if (goesOn !== null && (await this.#h.widerThan(goesOn, chief, level))) {
      throw new GoalError(
        'The person gave that thread more access than its chief has: only they go on with it',
      );
    }
    const work =
      goesOn !== null
        ? await this.#h.works.again(goesOn, common)
        : await this.#h.works.begin({
            ...common,
            project,
            title: task.title,
            tool: await this.#h.codeTool(chief, level),
          });
    if (!this.#stillWorks(goalId, number, task.owner)) {
      await this.#h.works.halt(work.id);
      return;
    }
    this.#task(goalId, number, (now) => ({
      ...now,
      workId: work.id,
      delegationId: null,
      threadId: work.threadId,
      again: null,
    }));
  }

  /** An agent that is paused, at its limit or signed out: nothing it is given is its failure. */
  #cannotNow(owner: TaskOwner): boolean {
    if (owner.kind === 'code') return false;
    const agent = this.#h.team.get(owner.agentId);
    return agent !== null && (agent.paused || this.#h.team.waitOf(agent.id) !== null);
  }

  #stillWorks(goalId: string, number: number, owner: TaskOwner): boolean {
    const task = this.#running.get(goalId)?.tasks.find((entry) => entry.number === number);
    return task !== undefined && task.state === 'working' && sameOwner(task.owner, owner);
  }

  /**
   * A task failed: once more in another way, by someone else when the plan names one; then it is
   * the chief's to decide. `already`: tries it had where it ran.
   */
  #failed(goalId: string, number: number, error: string, already = 0): void {
    const now = this.#h.clock.now();
    this.#task(goalId, number, (task) => {
      const failures = Math.max(task.failures, already) + 1;
      const next = task.others[0];
      const tries = [...task.tries, tried(task, 'failed', error, now)];
      if (failures < FAILURES || (already > 0 && next !== undefined && failures === FAILURES)) {
        return {
          ...restarted(task, { why: error, by: 'app' }, next === undefined),
          ...(next === undefined ? {} : { owner: next, others: task.others.slice(1) }),
          failures,
          tries,
        };
      }
      return { ...task, state: 'failed', error, failures, tries, endedAt: now, told: false };
    });
  }

  async #move(
    goalId: string,
    task: TaskRecord,
    owner: TaskOwner,
    why: string,
    by: 'chief' | 'person',
  ): Promise<void> {
    if (sameOwner(owner, task.owner) && (task.state === 'working' || task.state === 'waiting')) {
      return;
    }
    const now = this.#h.clock.now();
    this.#task(goalId, task.number, (before) => ({
      ...restarted(before, why.trim() === '' ? null : { why: why.trim(), by }, false),
      owner,
      others: before.others.filter((other) => !sameOwner(other, owner)),
      byPerson: by === 'person',
      tries:
        before.startedAt === null
          ? before.tries
          : [...before.tries, tried(before, 'moved', null, now)],
    }));
    await this.#letGo(task);
    this.#pump(goalId);
  }

  /** Stops what did a task, as it was: the plan no longer waits for it. */
  async #letGo(was: TaskRecord): Promise<void> {
    if (was.state !== 'working') return;
    if (was.workId !== null) await this.#h.works.halt(was.workId);
    else if (was.delegationId !== null) await this.#h.team.takeBack(was.delegationId);
  }

  // --------------------------------------------------------------- reading

  #wakeIfWorth(goalId: string): void {
    const goal = this.#running.get(goalId);
    if (goal === undefined || goal.wake !== null) return;
    const now = this.#h.clock.now();
    if (goal.held !== null && (goal.held.until === null || goal.held.until > now)) return;
    const step = wakeFor(goal);
    if (step === null) return;
    const chief = this.#h.team.get(goal.agentId);
    const thread = this.#h.sessions.thread({ id: goal.threadId });
    if (chief === null) return;
    if (thread === null) {
      this.#finish(goalId, 'done');
      return;
    }
    const anything = goal.tasks.some(
      (task) =>
        task.state === 'answered' ||
        task.state === 'done' ||
        task.state === 'failed' ||
        task.skipped,
    );
    if (step === 'end' && !anything) {
      // The person stopped all of it: there is nothing to say.
      this.#finish(goalId, 'stopped');
      return;
    }
    // Paused, at its limit, or busy: it reads when that is over (`statusChanged`, `turnEnded`).
    if (chief.paused || this.#h.team.waitOf(chief.id) !== null) return;
    if (thread.state === 'running' || waitsForPerson(thread) || thread.queued.length > 0) {
      return;
    }
    const unread = unreadOf(goal.tasks);
    const untold = untoldOf(goal.tasks);
    const shown = new Set([...unread, ...untold].map((task) => task.number));
    const text = wakeForModel({
      goal: goal.title,
      step,
      read: unread.map((task) => ({ ...resultOf(task), done: task.done })),
      failed: untold.map((task) => ({
        number: task.number,
        title: task.title,
        by: ownerWords(task.owner),
        error: task.error ?? 'It failed',
      })),
      stuck: [...stuckOf(goal.tasks)],
      rest: this.view(goal)
        .tasks.filter((task) => !shown.has(task.number))
        .map(taskLineForModel),
      news: goal.news,
    });
    const { news } = goal;
    this.#edit(goalId, (before) => ({
      ...before,
      wake: {
        step,
        tasks: unread.map((task) => ({ number: task.number, endedAt: task.endedAt ?? 0 })),
        at: now,
      },
      news: [],
      tasks: before.tasks.map((task) =>
        task.state === 'failed' && !task.told ? { ...task, told: true } : task,
      ),
    }));
    // What the chief does in that turn goes on with the plan: at the level it was asked at.
    this.#h.team.askedAt(goalId, goal.level);
    this.#h.sessions
      .sendAndWait({ threadId: goal.threadId, text, origin: { kind: 'goal', goalId, step } })
      .catch(
        (error: unknown): TurnOutcome => ({
          threadId: goal.threadId,
          turnId: null,
          status: 'failed',
          text: '',
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      .then((outcome) => this.#read(goalId, outcome, news));
  }

  /** The chief read: what it did not object to counts. */
  #read(goalId: string, outcome: TurnOutcome, news: readonly string[]): void {
    if (this.#stopped) return;
    const goal = this.#running.get(goalId);
    const wake = goal?.wake ?? null;
    if (goal === undefined || wake === null) return;
    if (outcome.status !== 'completed') {
      this.#notRead(goal, outcome, news);
      return;
    }
    const given = new Map(wake.tasks.map((entry) => [entry.number, entry.endedAt]));
    const read = this.#edit(goalId, (now) => ({
      ...now,
      wake: null,
      held: null,
      tasks: now.tasks.map((task) =>
        task.state === 'answered' && given.get(task.number) === (task.endedAt ?? 0)
          ? { ...task, state: 'done' as const }
          : task,
      ),
    }));
    const over =
      read !== null &&
      wake.step === 'end' &&
      wakeFor(read) === 'end' &&
      unreadOf(read.tasks).length === 0 &&
      untoldOf(read.tasks).length === 0;
    if (over) {
      this.#finish(goalId, 'done', {
        needs: needsIn(outcome.text),
        wordItemId: this.#wordOf(goal.threadId, outcome.turnId),
      });
    } else this.#pump(goalId);
  }

  /** Its turn failed: read again at the reset, once more by itself, then when the person asks. */
  #notRead(goal: GoalRecord, outcome: TurnOutcome, news: readonly string[]): void {
    const now = this.#h.clock.now();
    const chief = this.#h.team.get(goal.agentId);
    const wait = chief === null ? null : this.#h.team.waitAfter(chief, outcome);
    const tries = goal.held?.tries ?? 0;
    // At its limit or signed out, it reads when that is over: nobody has to ask.
    if (wait !== null) {
      this.#edit(goal.id, (before) => ({
        ...before,
        wake: null,
        news: [...news, ...before.news],
        tasks: untell(before.tasks),
      }));
      this.#arm();
      return;
    }
    const until = outcome.status === 'failed' && tries === 0 ? now + READ_AGAIN_MS : null;
    this.#edit(goal.id, (before) => ({
      ...before,
      wake: null,
      news: [...news, ...before.news],
      held: { error: outcome.error, until, tries: tries + 1 },
      tasks: untell(before.tasks),
    }));
    this.#arm();
  }

  #finish(
    goalId: string,
    state: 'done' | 'stopped',
    word: Pick<GoalRecord, 'needs' | 'wordItemId'> = { needs: [], wordItemId: null },
  ): GoalRecord {
    const now = this.#h.clock.now();
    const ended = this.#edit(goalId, (goal) => ({
      ...goal,
      ...word,
      state,
      wake: null,
      held: null,
      endedAt: now,
      tasks: goal.tasks.map((task) =>
        task.state === 'waiting' || task.state === 'working' ? stopped(task, now) : task,
      ),
    }));
    this.#running.delete(goalId);
    if (ended !== null && ended.needs.length > 0) this.#owed.set(goalId, ended);
    for (const key of [...this.#asked]) if (key.startsWith(`${goalId}:`)) this.#asked.delete(key);
    this.#h.asksChanged();
    for (const id of this.#h.store.trim()) {
      this.#told.delete(id);
      this.#owed.delete(id);
      this.#h.removed(id);
    }
    return ended ?? this.#require(goalId);
  }

  // ------------------------------------------------------------- the timer

  /** One timer for every plan: the next plan limit that resets, or a reading to try again. */
  #arm(): void {
    if (this.#timer !== null) this.#h.clock.clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#stopped) return;
    const now = this.#h.clock.now();
    const times: number[] = [];
    for (const goal of this.#running.values()) {
      if (goal.wake === null && goal.held?.until != null) times.push(goal.held.until);
      if (wakeFor(goal) !== null) times.push(this.#h.team.waitOf(goal.agentId)?.until ?? 0);
      for (const task of goal.tasks) {
        const hold = task.state === 'waiting' ? this.#holdOf(goal, task) : null;
        if (hold?.kind === 'limit') times.push(hold.until ?? 0);
      }
    }
    const next = Math.min(...times.filter((time) => time > now));
    if (!Number.isFinite(next)) return;
    this.#timer = this.#h.clock.setTimeout(
      () => {
        this.#timer = null;
        for (const id of [...this.#running.keys()]) this.#pump(id);
        this.#arm();
      },
      Math.min(2_000_000_000, Math.max(1000, next - now)),
    );
  }

  // ----------------------------------------------------------------- parts

  /** Asked as soon as the plan needs it, not when the task's turn comes: the person is there now. */
  #askToAllow(goal: GoalRecord): void {
    for (const { projectId, name } of this.#asksOf(goal)) {
      const key = `${goal.id}:${projectId}`;
      if (this.#asked.has(key)) continue;
      this.#asked.add(key);
      this.#h.asksToAllow(this.view(goal), projectId, name);
      this.#h.asksChanged();
    }
  }

  #owner(choice: OwnerChoice): TaskOwner {
    if (choice.kind === 'agent') {
      const agent = this.#h.team.get(choice.agentId);
      if (agent === null) throw new GoalError('That agent is gone', 'goals.not_found');
      return { kind: 'agent', agentId: agent.id, name: agent.name };
    }
    const project = this.#h.project(choice.projectId);
    if (project === null) throw new GoalError('That project is gone', 'goals.not_found');
    return { kind: 'code', projectId: project.id, name: project.name };
  }

  #require(id: string): GoalRecord {
    const goal = this.get(id);
    if (goal === null) throw new GoalError('That plan is gone', 'goals.not_found');
    return goal;
  }

  /** A plan that ended runs again when someone changes it. */
  #reopen(goalId: string): void {
    if (this.#running.has(goalId)) return;
    this.#running.set(goalId, this.#require(goalId));
    this.#owed.delete(goalId);
    this.#edit(goalId, (now) => ({
      ...now,
      state: 'running',
      endedAt: null,
      needs: [],
      wordItemId: null,
    }));
  }

  #find(
    test: (task: TaskRecord) => boolean,
  ): { readonly goal: GoalRecord; readonly task: TaskRecord } | null {
    for (const goal of this.#running.values()) {
      const task = goal.tasks.find(test);
      if (task !== undefined) return { goal, task };
    }
    return null;
  }

  #news(goalId: string, line: string): void {
    this.#edit(goalId, (goal) => ({ ...goal, news: [...goal.news, line].slice(-20) }));
  }

  #task(goalId: string, number: number, change: (task: TaskRecord) => TaskRecord): void {
    this.#edit(goalId, (goal) => ({
      ...goal,
      tasks: goal.tasks.map((task) => (task.number === number ? change(task) : task)),
    }));
  }

  #edit(goalId: string, change: (goal: GoalRecord) => GoalRecord): GoalRecord | null {
    const before = this.#running.get(goalId);
    if (before === undefined || this.#stopped) return null;
    const after = { ...change(before), updatedAt: this.#h.clock.now() };
    this.#running.set(goalId, after);
    this.#h.store.save(after, before);
    this.#tell(after);
    return after;
  }

  #tell(goal: GoalRecord): void {
    const view = this.view(goal);
    const seen = JSON.stringify({ ...view, updatedAt: 0 });
    if (this.#told.get(goal.id) === seen) return;
    this.#told.set(goal.id, seen);
    this.#h.changed(view);
  }
}

/** Failures the chief was told of in a reading that never happened. */
const untell = (tasks: readonly TaskRecord[]): readonly TaskRecord[] =>
  tasks.map((task) => (task.state === 'failed' ? { ...task, told: false } : task));
