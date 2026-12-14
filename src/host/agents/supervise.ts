import type { SchedulerClock } from './scheduler';

/**
 * The chief of staff is woken when an agent it gave work to needs something:
 * it waits on the person's answer or allowance for longer than a few minutes,
 * or it reached its plan limit. (A finished or failed task already comes back
 * as the chief's next message.) Each such event wakes it once, never in a
 * loop; events close together are one wake; and a ceiling per hour holds,
 * because every wake spends the chief's plan.
 */

/** How long an agent waits on the person before its chief hears of it. */
export const WAIT_BEFORE_WAKE_MS = 3 * 60_000;
/** Events this close together are one wake. */
export const GATHER_MS = 20_000;
/** The most wakes in an hour, for one chief. */
export const WAKES_PER_HOUR = 6;
const HOUR_MS = 3_600_000;

/** `request`: a question the tool asks in its own conversation (the person answers it there). */
export type NewsKind = 'question' | 'request' | 'approval' | 'limit';

/** Something about a task its assigner is woken for. */
export interface News {
  readonly kind: NewsKind;
  /** What makes it one event: a question, a request, a task at its limit. */
  readonly key: string;
  readonly delegationId: string;
  readonly agentId: string;
  readonly agentName: string;
  /** The assigning conversation, where the chief is woken. */
  readonly threadId: string;
  /** The question, the request's title, or `null` at a limit. */
  readonly subject: string | null;
  readonly options: readonly string[];
  readonly resetsAt: number | null;
}

/** How long a wake waits: for the person, and for events close by (tests shorten them). */
export interface Waits {
  readonly beforeWake: number;
  readonly gather: number;
}

export const WAITS: Waits = { beforeWake: WAIT_BEFORE_WAKE_MS, gather: GATHER_MS };

export interface SupervisorHost {
  readonly clock: SchedulerClock;
  readonly waits?: Waits;
  /** Still true when its time came (the question still waits, the limit still holds). */
  stillTrue(news: News): boolean;
  /** The conversation runs a turn: the wake waits until it ends, so one turn reads it all. */
  busy(threadId: string): boolean;
  /** Wakes the chief in that conversation with these events, as one message. */
  wake(threadId: string, news: readonly News[]): void;
  /** A wake the hourly ceiling held back: the person still sees the events where they are. */
  skipped(threadId: string, news: readonly News[]): void;
}

export class Supervisor {
  readonly #host: SupervisorHost;
  /** Events that already woke (or were held back): each one wakes once. */
  readonly #once = new Set<string>();
  /** Events that wake once their wait is over, by key. */
  readonly #due = new Map<string, unknown>();
  /** Events gathered for a conversation, waiting to go as one wake. */
  readonly #gathered = new Map<string, News[]>();
  readonly #gathering = new Map<string, unknown>();
  /** When each conversation's chief was woken in the last hour. */
  readonly #wakes = new Map<string, number[]>();
  #stopped = false;

  constructor(host: SupervisorHost) {
    this.#host = host;
  }

  /** An event that wakes the chief once `at` is reached (now, when it has passed). */
  expect(news: News, at: number): void {
    if (this.#stopped || this.#once.has(news.key) || this.#due.has(news.key)) return;
    const clock = this.#host.clock;
    const wait = Math.max(0, at - clock.now());
    if (wait === 0) {
      this.#raise(news);
      return;
    }
    const handle = clock.setTimeout(() => {
      this.#due.delete(news.key);
      if (this.#host.stillTrue(news)) this.#raise(news);
    }, wait);
    this.#due.set(news.key, handle);
  }

  /** The conversation's turn ended: what was gathered for it goes now. */
  idle(threadId: string): void {
    if (this.#gathered.has(threadId) && !this.#gathering.has(threadId)) this.#flush(threadId);
  }

  /** How many wakes a conversation had in the last hour. */
  wakesInHour(threadId: string): number {
    const now = this.#host.clock.now();
    return (this.#wakes.get(threadId) ?? []).filter((at) => at > now - HOUR_MS).length;
  }

  stop(): void {
    this.#stopped = true;
    const clock = this.#host.clock;
    for (const handle of this.#due.values()) clock.clearTimeout(handle);
    for (const handle of this.#gathering.values()) clock.clearTimeout(handle);
    this.#due.clear();
    this.#gathering.clear();
    this.#gathered.clear();
  }

  #raise(news: News): void {
    if (this.#stopped || this.#once.has(news.key)) return;
    this.#once.add(news.key);
    const list = this.#gathered.get(news.threadId) ?? [];
    list.push(news);
    this.#gathered.set(news.threadId, list);
    if (this.#gathering.has(news.threadId)) return;
    const clock = this.#host.clock;
    this.#gathering.set(
      news.threadId,
      clock.setTimeout(() => {
        this.#gathering.delete(news.threadId);
        this.#flush(news.threadId);
      }, this.#host.waits?.gather ?? GATHER_MS),
    );
  }

  #flush(threadId: string): void {
    if (this.#stopped) return;
    const news = this.#gathered.get(threadId) ?? [];
    if (news.length === 0) return;
    // A turn that runs reads nothing new: the wake goes when it ends (`idle`).
    if (this.#host.busy(threadId)) return;
    this.#gathered.delete(threadId);
    const live = news.filter((entry) => this.#host.stillTrue(entry));
    if (live.length === 0) return;
    const now = this.#host.clock.now();
    const recent = (this.#wakes.get(threadId) ?? []).filter((at) => at > now - HOUR_MS);
    if (recent.length >= WAKES_PER_HOUR) {
      this.#wakes.set(threadId, recent);
      this.#host.skipped(threadId, live);
      return;
    }
    this.#wakes.set(threadId, [...recent, now]);
    this.#host.wake(threadId, live);
  }
}
