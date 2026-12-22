/**
 * Continuations: a thread that sends on by itself at the time the person
 * chose, the reset of the limit it stopped on. Stored, so a restart keeps
 * them; a time that passed while the app was closed sends once it runs again.
 *
 * At most one timer exists, for the earliest continuation, and none while
 * nothing is scheduled.
 */
import type { Logger } from '../../node/log';
import type { Continuation, ContinuationRun } from '../../shared/limits';
import { RpcError } from '../../shared/rpc/errors';
import { type Item, waitsForPerson } from '../../shared/sessions';
import type { SessionsService } from '../sessions/engine/service';

/** The longest delay a timer takes; later times re-arm when it fires. */
const MAX_DELAY = 2_147_000_000;
/** A continuation is for a reset the tool announced: at most this far ahead. */
export const MAX_AHEAD_MS = 8 * 24 * 3_600_000;
/** Items read at a time to see whether the person went on by hand. */
const PAGE = 200;
/** How long a continuation waits for its tool to be ready after the app starts. */
export const READY_WAIT_MS = 3 * 60_000;

export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ContinuationStore {
  all(): Continuation[];
  put(continuation: Continuation): void;
  remove(threadId: string): void;
}

export interface ContinuationsOptions {
  readonly store: ContinuationStore;
  readonly sessions: Pick<
    SessionsService,
    'thread' | 'items' | 'send' | 'sendQueued' | 'isReady' | 'subscribe' | 'note'
  >;
  readonly text: () => string;
  /** Words for the thread when it sent on, or could not. */
  readonly words: () => {
    readonly continued: string;
    readonly continueFailed: (error: string) => string;
    readonly threadGone: string;
  };
  readonly onChange: (list: readonly Continuation[]) => void;
  readonly onRan: (run: ContinuationRun) => void;
  readonly log: Logger;
  readonly now?: () => number;
  readonly timers?: Timers;
}

export class Continuations {
  readonly #o: ContinuationsOptions;
  readonly #now: () => number;
  readonly #timers: Timers;
  readonly #running = new Set<string>();
  #timer: unknown = null;
  #stopped = false;

  constructor(options: ContinuationsOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#timers = options.timers ?? {
      setTimeout: (run, ms) => setTimeout(run, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
  }

  /** Arms the timer for what was stored before the app started. */
  start(): void {
    this.#arm();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) this.#timers.clearTimeout(this.#timer);
    this.#timer = null;
  }

  list(): readonly Continuation[] {
    return [...this.#o.store.all()].sort((a, b) => a.at - b.at);
  }

  schedule(threadId: string, at: number): Continuation {
    const thread = this.#o.sessions.thread({ id: threadId });
    if (thread === null) throw new RpcError('limits.no_thread', 'That thread does not exist');
    const now = this.#now();
    if (!Number.isFinite(at) || at < now - 60_000 || at > now + MAX_AHEAD_MS) {
      throw new RpcError('limits.bad_time', 'That time is not a reset the tool announced');
    }
    const continuation: Continuation = {
      threadId,
      providerId: thread.providerId,
      at: Math.round(at),
      queuedId: thread.queued[0]?.id ?? null,
      text: this.#o.text(),
      createdAt: now,
    };
    this.#o.store.put(continuation);
    this.#changed();
    return continuation;
  }

  cancel(threadId: string): void {
    if (!this.#o.store.all().some((entry) => entry.threadId === threadId)) return;
    this.#o.store.remove(threadId);
    this.#changed();
  }

  /**
   * A turn of the thread ended: when it was the person going on by hand, there is nothing left to
   * continue and the continuation goes. One that failed (at the same limit, most likely) leaves
   * it: the reset is still what the thread waits for.
   */
  turnEnded(threadId: string): void {
    const entry = this.#o.store.all().find((other) => other.threadId === threadId);
    if (entry === undefined || this.#running.has(threadId)) return;
    if (this.#wentOn(entry)) this.cancel(threadId);
  }

  /** Whether a message the person sent after scheduling ran in a turn that did not fail. */
  #wentOn(entry: Continuation): boolean {
    const failed = new Set<string>();
    let before: number | null = null;
    for (;;) {
      const page: { readonly items: readonly Item[]; readonly hasMore: boolean } =
        this.#o.sessions.items({ threadId: entry.threadId, beforeSeq: before, limit: PAGE });
      for (let at = page.items.length - 1; at >= 0; at--) {
        const item = page.items[at] as Item;
        if (item.at <= entry.createdAt) return false;
        if (item.kind === 'turnEnd' && item.summary.status === 'failed' && item.turnId !== null) {
          failed.add(item.turnId);
        }
        // Another agent, a routine or a room moves the thread on too, but it is not the person.
        if (item.kind !== 'user' || (item.origin ?? null) !== null) continue;
        if (item.turnId !== null && !failed.has(item.turnId)) return true;
      }
      const first = page.items[0];
      if (!page.hasMore || first === undefined) return false;
      before = first.seq;
    }
  }

  #changed(): void {
    if (this.#stopped) return;
    this.#arm();
    this.#o.onChange(this.list());
  }

  #arm(): void {
    if (this.#timer !== null) this.#timers.clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#stopped) return;
    const next = this.list().find((entry) => !this.#running.has(entry.threadId));
    if (next === undefined) return;
    const delay = Math.min(MAX_DELAY, Math.max(0, next.at - this.#now()));
    this.#timer = this.#timers.setTimeout(() => {
      this.#timer = null;
      this.#fire();
    }, delay);
  }

  #fire(): void {
    if (this.#stopped) return;
    const now = this.#now();
    for (const entry of this.list()) {
      if (entry.at > now || this.#running.has(entry.threadId)) continue;
      this.#running.add(entry.threadId);
      void this.#run(entry).finally(() => {
        this.#running.delete(entry.threadId);
        if (!this.#stopped) this.#arm();
      });
    }
    this.#arm();
  }

  async #run(entry: Continuation): Promise<void> {
    const { sessions } = this.#o;
    const words = this.#o.words();
    const known = sessions.thread({ id: entry.threadId });
    if (known !== null) await this.#ready(known.providerId);
    // That may take minutes: cancelled meanwhile, it is over; and the thread is read as it is now.
    if (this.#stopped || !this.#stands(entry)) return;
    const thread = known === null ? null : sessions.thread({ id: entry.threadId });
    if (thread === null) {
      this.#finish(entry, { threadId: entry.threadId, ok: false, error: words.threadGone });
      return;
    }
    try {
      // The person came back first: the thread already runs or asks (and its queue follows by
      // itself), they went on by hand and finished, or they put the thread away.
      if (
        thread.state === 'running' ||
        waitsForPerson(thread) ||
        thread.archivedAt !== null ||
        this.#wentOn(entry)
      ) {
        this.#finish(entry, { threadId: entry.threadId, ok: true, error: null });
        return;
      }
      // The message the person queued (the one seen when scheduling, or the first one now) goes first.
      const queuedId =
        entry.queuedId !== null && thread.queued.some((q) => q.id === entry.queuedId)
          ? entry.queuedId
          : (thread.queued[0]?.id ?? null);
      if (queuedId !== null) {
        await sessions.sendQueued({ threadId: entry.threadId, queuedId });
      } else {
        await sessions.send({
          threadId: entry.threadId,
          text: entry.text,
          attachments: [],
          whenBusy: 'queue',
        });
      }
      if (this.#stopped) return;
      this.#finish(entry, { threadId: entry.threadId, ok: true, error: null });
    } catch (error) {
      if (this.#stopped) return;
      const message = error instanceof Error ? error.message : String(error);
      this.#o.log.warn('a continuation could not send', { threadId: entry.threadId });
      try {
        sessions.note(entry.threadId, {
          level: 'warn',
          code: 'continueFailed',
          text: words.continueFailed(message),
          resetsAt: null,
        });
      } catch {
        // The run below still says it.
      }
      this.#finish(entry, { threadId: entry.threadId, ok: false, error: message });
    }
  }

  /** Whether this very continuation is still stored: not cancelled, nor scheduled again since. */
  #stands(entry: Continuation): boolean {
    const current = this.#o.store.all().find((other) => other.threadId === entry.threadId);
    return current !== undefined && current.createdAt === entry.createdAt;
  }

  #finish(entry: Continuation, run: ContinuationRun): void {
    // Only the continuation that ran is removed: one scheduled again meanwhile stays.
    if (this.#stands(entry)) this.#o.store.remove(entry.threadId);
    if (this.#stopped) return;
    this.#o.onChange(this.list());
    this.#o.onRan(run);
  }

  /** Waits (a little) for the tool to be ready: right after a start, its first check may still run. */
  #ready(providerId: string): Promise<void> {
    const { sessions } = this.#o;
    if (sessions.isReady(providerId)) return Promise.resolve();
    return new Promise((resolve) => {
      let off = (): void => undefined;
      const timer = this.#timers.setTimeout(() => {
        off();
        resolve();
      }, READY_WAIT_MS);
      off = sessions.subscribe((event) => {
        if (event.type !== 'providersChanged' || !sessions.isReady(providerId)) return;
        this.#timers.clearTimeout(timer);
        off();
        resolve();
      });
    });
  }
}
