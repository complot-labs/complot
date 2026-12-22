/**
 * Runs a project's own checks at the end of a Code turn that changed files, keeps what they
 * said on the turn, and hands a failure to the thread's agent when asked.
 *
 * - After a turn that changed files: the static checks (types, lint, a format or general check);
 *   tests too only when the project says so. Tests are otherwise one press away.
 * - One check at a time in the whole app, so never two in the same folder; each in the thread's
 *   own folder, hidden, below normal priority, with a time limit (`runner.ts`).
 * - Stopped when the thread's next turn starts, when it is archived or deleted, and when a turn
 *   is undone. They keep running while the window is hidden: that is work, not drawing.
 * - A folder whose content was already checked (the same snapshot tree) is not checked again:
 *   the results are carried over.
 * - Nothing is sent to an agent by itself unless the project's switch is on, and then at most
 *   `AUTO_SENDS` times per message of the person.
 */
import { existsSync } from 'node:fs';
import type { Logger } from '../../node/log';
import {
  type CheckResult,
  type CheckSpec,
  type ChecksConfig,
  type ChecksDomain,
  isBad,
  NO_CHECKS_CONFIG,
  type ProjectChecks,
  type TurnChecks,
} from '../../shared/checks';
import { checksMessageStrings } from '../../shared/checks-message/message';
import type { Language } from '../../shared/i18n';
import { RpcError } from '../../shared/rpc/errors';
import type { CodeTurnEvent, CodeTurns } from '../code/service';
import type { HostServices } from '../services';
import type { SessionsEvent } from '../sessions/engine/service';
import { applyConfig, type Detected, detectChecks } from './detect';
import { type FailedCheck, failureMessage } from './message';
import { type CheckOptions, type CheckProcess, startCheck } from './runner';
import type { ChecksStore, RunRecord } from './store';

type Events = ChecksDomain['events'];

/**
 * The longest a type check, a lint or a general check may run. Wide on purpose: a check runs below
 * normal priority, and with every core taken (several agents at work) it gets a small share of a
 * turn: `node -e 0` took 25 s that way against half a second. A slow machine is not a failed check.
 */
export const STATIC_LIMIT_MS = 10 * 60_000;
/** The longest a test run may take. */
export const TESTS_LIMIT_MS = 20 * 60_000;
/** Failures sent to the agent by themselves, per message of the person. */
export const AUTO_SENDS = 2;
/** Turn endings remembered to tell a stopped turn from a finished one. */
const ENDS_KEPT = 200;

type Sessions = Pick<HostServices['sessions'], 'subscribe' | 'thread' | 'send'>;

export interface ChecksServiceOptions {
  readonly store: ChecksStore;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly language: () => Language;
  readonly sessions: () => Sessions;
  readonly code: () => Pick<CodeTurns, 'onTurn' | 'workspace'>;
  /** A project's folder, for Settings. */
  readonly projectPath: (projectId: string) => Promise<string | null>;
  /** Replaceable in tests. */
  readonly detect?: (folder: string) => Promise<Detected>;
  readonly start?: (command: string, options: CheckOptions) => CheckProcess;
  readonly now?: () => number;
  readonly limits?: { readonly staticMs: number; readonly testsMs: number };
}

interface Job {
  readonly threadId: string;
  readonly turnId: string;
  readonly projectId: string | null;
  readonly folder: string;
  readonly specs: readonly CheckSpec[];
  cancelled: boolean;
}

const asView = (record: RunRecord): TurnChecks => ({
  threadId: record.threadId,
  turnId: record.turnId,
  state: record.state,
  results: record.results,
  testsLeft: record.testsLeft,
  startedAt: record.startedAt,
  endedAt: record.endedAt,
  sentAt: record.sentAt,
});

const waiting = (spec: CheckSpec): CheckResult => ({
  id: spec.id,
  name: spec.name,
  command: spec.command,
  kind: spec.kind,
  tests: spec.tests,
  status: 'waiting',
  ms: null,
  exitCode: null,
  reused: false,
});

const specOf = (result: CheckResult): CheckSpec => ({
  id: result.id,
  name: result.name,
  command: result.command,
  kind: result.kind,
  found: !result.id.startsWith('own:'),
  tests: result.tests,
});

export class ChecksService {
  readonly #o: ChecksServiceOptions;
  readonly #store: ChecksStore;
  readonly #now: () => number;
  readonly #detect: (folder: string) => Promise<Detected>;
  readonly #start: (command: string, options: CheckOptions) => CheckProcess;
  readonly #limits: { readonly staticMs: number; readonly testsMs: number };
  readonly #queue: Job[] = [];
  #current: { readonly job: Job; specId: string | null; process: CheckProcess | null } | null =
    null;
  /** How each turn ended, from the engine, until its closing snapshot is measured. */
  readonly #ends = new Map<string, string>();
  /** Turns whose checks are being found, until they are written down or there are none. */
  readonly #finding = new Map<string, Promise<void>>();
  /** Bumped when a thread's turn starts: work planned before it is dropped. */
  readonly #generation = new Map<string, number>();
  /** Failures sent by themselves since the person's last message, per thread. */
  readonly #autoSent = new Map<string, number>();
  /** Messages this service sent, not yet seen back as the thread's items. */
  readonly #ownMessages = new Map<string, string[]>();
  #offs: (() => void)[] = [];
  #stopped = false;

  constructor(options: ChecksServiceOptions) {
    this.#o = options;
    this.#store = options.store;
    this.#now = options.now ?? Date.now;
    this.#detect = options.detect ?? ((folder) => detectChecks(folder));
    this.#start = options.start ?? startCheck;
    this.#limits = options.limits ?? { staticMs: STATIC_LIMIT_MS, testsMs: TESTS_LIMIT_MS };
  }

  start(): void {
    this.#store.settleInterrupted(this.#now());
    this.#offs.push(this.#o.code().onTurn((event) => this.#onCode(event)));
    this.#offs.push(this.#o.sessions().subscribe((event) => this.#onSessions(event)));
  }

  /** After this nothing is written, published or started; what runs is stopped. */
  stop(): void {
    this.#stopped = true;
    for (const off of this.#offs) off();
    this.#offs = [];
    this.#queue.length = 0;
    const current = this.#current;
    if (current !== null) {
      current.job.cancelled = true;
      void current.process?.stop();
    }
  }

  // ---------------------------------------------------------------- reading

  turns(threadId: string): readonly TurnChecks[] {
    return this.#store.ofThread(threadId).map(asView);
  }

  /** Once it is known which checks this turn has: after it, `turns` holds them, or it has none. */
  found(turnId: string): Promise<void> {
    return this.#finding.get(turnId) ?? Promise.resolve();
  }

  /** The checks of the thread's latest turn that has any. */
  latest(threadId: string): TurnChecks | null {
    const record = this.#store.latest(threadId);
    return record === null ? null : asView(record);
  }

  output(threadId: string, turnId: string): Readonly<Record<string, string>> {
    const record = this.#record(threadId, turnId);
    const current = this.#current;
    if (current === null || current.job.turnId !== turnId || current.specId === null) {
      return record.output;
    }
    const live = current.process?.output.text() ?? '';
    return { ...record.output, [current.specId]: live };
  }

  message(threadId: string, turnId: string): string | null {
    const record = this.#record(threadId, turnId);
    const failed: FailedCheck[] = record.results.map((result) => ({
      result,
      output: record.output[result.id] ?? '',
      limitMs: result.tests ? this.#limits.testsMs : this.#limits.staticMs,
    }));
    return failureMessage(failed, checksMessageStrings[this.#o.language()]);
  }

  #record(threadId: string, turnId: string): RunRecord {
    const record = this.#store.get(turnId);
    if (record === null || record.threadId !== threadId) {
      throw new RpcError('checks.not_found', 'This turn has no checks', { turnId });
    }
    return record;
  }

  // --------------------------------------------------------------- acting

  /** A press: the tests this turn has not run, or every check of the turn again. */
  async run(threadId: string, turnId: string, which: 'tests' | 'again'): Promise<void> {
    const record = this.#record(threadId, turnId);
    if (record.state === 'running') return;
    if (!existsSync(record.folder)) {
      throw new RpcError('checks.folder_missing', 'The folder no longer exists');
    }
    const projectId = this.#o.code().workspace(threadId)?.projectId ?? null;
    let specs: CheckSpec[];
    let results: CheckResult[];
    if (which === 'again') {
      specs = record.results.map(specOf);
      results = specs.map(waiting);
    } else {
      const have = new Set(record.results.map((result) => result.id));
      const all = await this.#specs(record.folder, projectId);
      specs = all.filter((spec) => spec.tests && !have.has(spec.id));
      results = [...record.results, ...specs.map(waiting)];
    }
    if (this.#stopped || specs.length === 0) return;
    const output = { ...record.output };
    for (const spec of specs) delete output[spec.id];
    this.#save({
      ...record,
      state: 'running',
      endedAt: null,
      sentAt: null,
      testsLeft: which === 'tests' ? 0 : record.testsLeft,
      results,
      output,
      // A press checks the folder as it is now, not as the turn left it.
      tree: null,
    });
    this.#enqueue({ threadId, turnId, projectId, folder: record.folder, specs, cancelled: false });
  }

  /** Stops what runs and waits for a thread. */
  stopThread(threadId: string): void {
    this.#cancel(threadId);
  }

  /** Sends a turn's failures to the thread's agent, queued by the composer's rule while a turn runs. */
  async send(threadId: string, turnId: string, by: 'press' | 'self' = 'press'): Promise<void> {
    const text = this.message(threadId, turnId);
    if (text === null) throw new RpcError('checks.nothing_failed', 'No check failed');
    const own = this.#ownMessages.get(threadId) ?? [];
    own.push(text);
    this.#ownMessages.set(threadId, own);
    if (by === 'self') this.#autoSent.set(threadId, (this.#autoSent.get(threadId) ?? 0) + 1);
    try {
      await this.#o.sessions().send({ threadId, text, attachments: [], whenBusy: 'auto' });
    } catch (error) {
      own.splice(own.indexOf(text), 1);
      throw error;
    }
    if (this.#stopped) return;
    const record = this.#store.get(turnId);
    if (record !== null) this.#save({ ...record, sentAt: this.#now() });
  }

  // -------------------------------------------------------------- projects

  async project(projectId: string): Promise<ProjectChecks> {
    const config = this.#store.config(projectId);
    const folder = await this.#o.projectPath(projectId);
    const detected: Detected =
      folder === null || !existsSync(folder)
        ? { found: [], unready: [] }
        : await this.#detect(folder);
    const { checks, removed } = applyConfig(
      { found: [...detected.found, ...detected.unready], unready: [] },
      config,
    );
    return { projectId, checks, removed, config };
  }

  async setProject(projectId: string, patch: Partial<ChecksConfig>): Promise<ProjectChecks> {
    const config = { ...this.#store.config(projectId), ...patch };
    this.#store.setConfig(projectId, config);
    const view = await this.project(projectId);
    if (!this.#stopped) this.#o.emit('projectChanged', view);
    return view;
  }

  removeProject(projectId: string): void {
    this.#store.removeProject(projectId);
  }

  // ------------------------------------------------------------ following

  #onSessions(event: SessionsEvent): void {
    if (this.#stopped) return;
    if (event.type === 'itemsChanged') {
      for (const op of event.ops) {
        // A message that starts a turn (the code domain's snapshots follow the same sign).
        if (op.op !== 'add' || op.item.kind !== 'user' || op.item.turnId === null) continue;
        this.#onMessage(event.threadId, op.item.text, op.item.origin ?? null);
        // The thread moved on: what was planned or runs for its last turn is stale.
        this.#generation.set(event.threadId, (this.#generation.get(event.threadId) ?? 0) + 1);
        this.#cancel(event.threadId);
      }
    } else if (event.type === 'turnEnded') {
      const { turnId, status } = event.outcome;
      if (turnId === null) return;
      this.#ends.set(turnId, status);
      if (this.#ends.size > ENDS_KEPT) {
        const oldest = this.#ends.keys().next().value;
        if (oldest !== undefined) this.#ends.delete(oldest);
      }
    } else if (event.type === 'threadRemoved') {
      this.#cancel(event.threadId);
      this.#store.removeThread(event.threadId);
      this.#autoSent.delete(event.threadId);
      this.#ownMessages.delete(event.threadId);
    } else if (event.type === 'threadChanged' && event.thread.archivedAt !== null) {
      this.#cancel(event.thread.id);
    }
  }

  /** A message of the person resets the count of failures sent by themselves; ours do not. */
  #onMessage(threadId: string, text: string, origin: unknown): void {
    const own = this.#ownMessages.get(threadId);
    const at = own?.indexOf(text) ?? -1;
    if (own !== undefined && at >= 0) {
      own.splice(at, 1);
      if (own.length === 0) this.#ownMessages.delete(threadId);
      return;
    }
    if (origin === null) this.#autoSent.delete(threadId);
  }

  #onCode(event: CodeTurnEvent): void {
    if (this.#stopped) return;
    if (event.type === 'undone') {
      this.#undone(event.threadId, event.turnId, event.since);
      return;
    }
    const ended = this.#ends.get(event.turnId);
    this.#ends.delete(event.turnId);
    // A turn the person stopped is not checked: the next message is on its way.
    if (ended === 'cancelled' || ended === 'interrupted') return;
    if (event.files === null || event.files === 0) return;
    const finding = this.#afterTurn(event)
      .catch((error: unknown) => {
        if (!this.#stopped)
          this.#o.log.warn('checks: a turn could not be checked', { error: String(error) });
      })
      .finally(() => this.#finding.delete(event.turnId));
    this.#finding.set(event.turnId, finding);
  }

  async #afterTurn(event: Extract<CodeTurnEvent, { type: 'closed' }>): Promise<void> {
    const { threadId, turnId, folder, tree, projectId } = event;
    const generation = this.#generation.get(threadId) ?? 0;
    const thread = this.#o.sessions().thread({ id: threadId });
    if (thread === null || thread.archivedAt !== null || thread.state === 'running') return;
    if (!existsSync(folder)) return;
    const config = projectId === null ? NO_CHECKS_CONFIG : this.#store.config(projectId);
    const specs = await this.#specs(folder, projectId);
    if (this.#stopped || (this.#generation.get(threadId) ?? 0) !== generation) return;
    const run = specs.filter((spec) => !spec.tests || config.testsAfterTurn);
    const testsLeft = specs.length - run.length;
    if (run.length === 0 && testsLeft === 0) return;

    // The same content in the same folder was checked already: its results stand.
    const before = this.#store.sameContent(folder, tree).filter((other) => other.turnId !== turnId);
    const output: Record<string, string> = {};
    const results = run.map((spec): CheckResult => {
      for (const other of before) {
        const found = other.results.find(
          (result) =>
            result.command === spec.command &&
            (result.status === 'passed' || result.status === 'failed'),
        );
        if (found === undefined) continue;
        output[spec.id] = other.output[found.id] ?? '';
        return {
          ...waiting(spec),
          status: found.status,
          ms: found.ms,
          exitCode: found.exitCode,
          reused: true,
        };
      }
      return waiting(spec);
    });
    const left = run.filter((_, index) => results[index]?.status === 'waiting');
    const now = this.#now();
    const record: RunRecord = {
      threadId,
      turnId,
      folder,
      tree,
      state: left.length === 0 ? 'done' : 'running',
      results,
      testsLeft,
      startedAt: now,
      endedAt: left.length === 0 ? now : null,
      sentAt: null,
      output,
    };
    this.#save(record);
    if (left.length > 0) {
      this.#enqueue({ threadId, turnId, projectId, folder, specs: left, cancelled: false });
    } else {
      this.#sendBySelf(record, projectId);
    }
  }

  /** What runs for a folder now: found there, less what the person took out, plus their own. */
  async #specs(folder: string, projectId: string | null): Promise<CheckSpec[]> {
    const config = projectId === null ? NO_CHECKS_CONFIG : this.#store.config(projectId);
    return applyConfig(await this.#detect(folder), config).checks;
  }

  #undone(threadId: string, turnId: string, since: boolean): void {
    this.#cancel(threadId);
    const records = this.#store.ofThread(threadId);
    const from = records.findIndex((record) => record.turnId === turnId);
    const gone =
      since && from >= 0 ? records.slice(from) : records.filter((r) => r.turnId === turnId);
    for (const record of gone) {
      this.#store.remove(record.turnId);
      this.#o.emit('changed', { threadId, turnId: record.turnId });
    }
  }

  // ---------------------------------------------------------------- running

  #save(record: RunRecord): void {
    if (this.#stopped) return;
    this.#store.save(record);
    this.#o.emit('changed', { threadId: record.threadId, turnId: record.turnId });
  }

  #change(turnId: string, change: (record: RunRecord) => RunRecord): RunRecord | null {
    const record = this.#store.get(turnId);
    if (record === null) return null;
    const next = change(record);
    this.#save(next);
    return next;
  }

  #enqueue(job: Job): void {
    // A newer run of the same turn replaces one still in line.
    for (let index = this.#queue.length - 1; index >= 0; index--) {
      if (this.#queue[index]?.turnId === job.turnId) this.#queue.splice(index, 1);
    }
    this.#queue.push(job);
    this.#pump();
  }

  /** Stops what runs for a thread and drops what waits; their turns say they were stopped. */
  #cancel(threadId: string): void {
    const turns = new Set<string>();
    for (let index = this.#queue.length - 1; index >= 0; index--) {
      const job = this.#queue[index];
      if (job?.threadId !== threadId) continue;
      this.#queue.splice(index, 1);
      turns.add(job.turnId);
    }
    for (const turnId of turns) this.#settleStopped(turnId);
    const current = this.#current;
    if (current !== null && current.job.threadId === threadId && !current.job.cancelled) {
      current.job.cancelled = true;
      void current.process?.stop();
    }
  }

  #settleStopped(turnId: string): void {
    this.#change(turnId, (record) => ({
      ...record,
      state: 'stopped',
      endedAt: this.#now(),
      results: record.results.map((result) =>
        result.status === 'waiting' || result.status === 'running'
          ? { ...result, status: 'stopped' }
          : result,
      ),
    }));
  }

  #pump(): void {
    if (this.#current !== null || this.#stopped) return;
    const job = this.#queue.shift();
    if (job === undefined) return;
    const current = { job, specId: null as string | null, process: null as CheckProcess | null };
    this.#current = current;
    void this.#work(current)
      .catch((error: unknown) => {
        if (!this.#stopped) this.#o.log.warn('checks: a run failed', { error: String(error) });
      })
      .finally(() => {
        if (this.#current === current) this.#current = null;
        this.#pump();
      });
  }

  async #work(current: {
    readonly job: Job;
    specId: string | null;
    process: CheckProcess | null;
  }): Promise<void> {
    const { job } = current;
    for (const spec of job.specs) {
      if (job.cancelled || this.#stopped) break;
      current.specId = spec.id;
      this.#change(job.turnId, (record) => ({
        ...record,
        results: record.results.map((result) =>
          result.id === spec.id ? { ...result, status: 'running' } : result,
        ),
      }));
      const process = this.#start(spec.command, {
        cwd: job.folder,
        limitMs: spec.tests ? this.#limits.testsMs : this.#limits.staticMs,
      });
      current.process = process;
      const end = await process.ended;
      current.process = null;
      if (this.#stopped) return;
      const status =
        end.how === 'exit'
          ? end.code === 0
            ? 'passed'
            : 'failed'
          : end.how === 'slow'
            ? 'slow'
            : end.how === 'stopped'
              ? 'stopped'
              : 'failed';
      const text = end.how === 'notStarted' ? (end.error ?? '') : process.output.text();
      this.#change(job.turnId, (record) => ({
        ...record,
        results: record.results.map((result) =>
          result.id === spec.id ? { ...result, status, ms: end.ms, exitCode: end.code } : result,
        ),
        output: { ...record.output, [spec.id]: text },
      }));
    }
    current.specId = null;
    if (this.#stopped) return;
    if (job.cancelled) {
      this.#settleStopped(job.turnId);
      return;
    }
    const done = this.#change(job.turnId, (record) => ({
      ...record,
      state: 'done',
      endedAt: this.#now(),
    }));
    if (done !== null) this.#sendBySelf(done, job.projectId);
  }

  /** With the project's switch on, a failure goes to the agent by itself, within the count. */
  #sendBySelf(record: RunRecord, projectId: string | null): void {
    if (projectId === null || record.sentAt !== null) return;
    if (!record.results.some((result) => isBad(result.status))) return;
    if (!this.#store.config(projectId).sendFailures) return;
    if ((this.#autoSent.get(record.threadId) ?? 0) >= AUTO_SENDS) return;
    void this.send(record.threadId, record.turnId, 'self').catch((error: unknown) => {
      if (!this.#stopped)
        this.#o.log.warn('checks: a failure could not be sent', { error: String(error) });
    });
  }
}
