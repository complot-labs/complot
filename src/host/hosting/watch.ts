import type { Logger } from '../../node/log';
import type {
  CheckFailure,
  HostingDomain,
  PullRequestDetail,
  PullRequestLink,
  RepoRef,
  WatchEvent,
} from '../../shared/hosting';
import { RpcError } from '../../shared/rpc/errors';
import type { Database } from '../kernel/database';

type Events = HostingDomain['events'];

/**
 * Follows the pull requests linked to threads. Each one is polled on its own
 * backoff: fast right after a link or a push, slower while nothing changes,
 * never again once merged or closed. Polling pauses while GitHub is not
 * connected, while offline (one probe a minute), and until a rate limit resets.
 * The first look at a pull request only records its state; events are about
 * what changed after that.
 */

export interface WatcherOptions {
  readonly db: Database;
  readonly log: Logger;
  readonly read: (repo: RepoRef, number: number) => Promise<PullRequestDetail>;
  /** The connected account's login: its own comments are not news. */
  readonly self: () => string | null;
  readonly connected: () => boolean;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly timing?:
    | { readonly fastMs: number; readonly maxMs: number; readonly offlineMs: number }
    | undefined;
}

/** What is remembered of a pull request between polls (stored with the link). */
export interface LastSeen {
  readonly state: 'open' | 'closed' | 'merged';
  readonly headSha: string;
  readonly headBranch: string;
  readonly checks: 'none' | 'pending' | 'passed' | 'failed';
  readonly failed: readonly string[];
  readonly reviewIds: readonly number[];
  readonly maxCommentId: number;
  readonly conflicts: boolean;
  readonly summary: string;
}

interface Row {
  thread_id: string;
  host: string;
  owner: string;
  name: string;
  number: number;
  created_at: number;
  state: 'watching' | 'done';
  last: string | null;
}

interface Schedule {
  nextAt: number;
  interval: number;
  lastChange: number;
}

const DEFAULT_TIMING = { fastMs: 15_000, maxMs: 5 * 60_000, offlineMs: 60_000 };

export class PullRequestWatcher {
  readonly #options: WatcherOptions;
  readonly #timing: { fastMs: number; maxMs: number; offlineMs: number };
  readonly #schedule = new Map<string, Schedule>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #pausedUntil = 0;
  #paused = false;
  #running = false;
  #stopped = true;

  constructor(options: WatcherOptions) {
    this.#options = options;
    this.#timing = options.timing ?? DEFAULT_TIMING;
  }

  start(): void {
    this.#stopped = false;
    const now = Date.now();
    for (const row of this.#rows(null)) {
      if (row.state === 'watching')
        this.#schedule.set(keyOf(row), {
          nextAt: now + 2000,
          interval: this.#timing.fastMs,
          lastChange: now,
        });
    }
    this.#arm();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  pause(): void {
    this.#paused = true;
    clearTimeout(this.#timer);
  }

  resume(): void {
    this.#paused = false;
    this.#pausedUntil = 0;
    const now = Date.now();
    for (const schedule of this.#schedule.values())
      schedule.nextAt = Math.min(schedule.nextAt, now + 1000);
    this.#arm();
  }

  // --------------------------------------------------------------- links

  #rows(threadId: string | null): Row[] {
    const sql =
      'SELECT thread_id, host, owner, name, number, created_at, state, last FROM hosting_links';
    return (threadId === null
      ? this.#options.db.prepare(`${sql} ORDER BY created_at`).all()
      : this.#options.db
          .prepare(`${sql} WHERE thread_id = ? ORDER BY created_at`)
          .all(threadId)) as unknown as Row[];
  }

  links(threadId: string | null): PullRequestLink[] {
    return this.#rows(threadId).map(toLink);
  }

  link(threadId: string, repo: RepoRef, number: number): PullRequestLink {
    const now = Date.now();
    this.#options.db
      .prepare(
        `INSERT INTO hosting_links (thread_id, host, owner, name, number, created_at, state, last)
         VALUES (?, ?, ?, ?, ?, ?, 'watching', NULL)
         ON CONFLICT(thread_id, host, owner, name, number) DO UPDATE SET state = 'watching'`,
      )
      .run(threadId, repo.host, repo.owner, repo.name, number, now);
    const row = this.#rows(threadId).find(
      (item) => item.owner === repo.owner && item.name === repo.name && item.number === number,
    );
    if (row === undefined) throw new RpcError('internal', 'The link was not stored');
    this.#schedule.set(keyOf(row), { nextAt: now, interval: this.#timing.fastMs, lastChange: now });
    this.#arm();
    return toLink(row);
  }

  unlink(threadId: string): void {
    for (const row of this.#rows(threadId)) this.#schedule.delete(keyOf(row));
    this.#options.db.prepare('DELETE FROM hosting_links WHERE thread_id = ?').run(threadId);
  }

  nudgeThread(threadId: string): void {
    this.#nudge(this.#rows(threadId));
  }

  nudgeBranch(repo: RepoRef, branch: string): void {
    this.#nudge(
      this.#rows(null).filter((row) => {
        if (row.owner !== repo.owner || row.name !== repo.name) return false;
        const last = parseLast(row.last);
        return last === null || last.headBranch === branch;
      }),
    );
  }

  /**
   * The app itself just changed it on the service (merged, closed, marked ready): read at once, so
   * every list says so in the same moment as the button that did it.
   */
  changedHere(repo: RepoRef, number: number): void {
    const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
    this.#nudge(
      this.#rows(null).filter(
        (row) => row.number === number && same(row.owner, repo.owner) && same(row.name, repo.name),
      ),
      0,
    );
  }

  /** `after`: what a push leaves the service to work out before it is asked. */
  #nudge(rows: readonly Row[], after = 3000): void {
    const now = Date.now();
    for (const row of rows) {
      if (row.state !== 'watching') continue;
      this.#schedule.set(keyOf(row), {
        nextAt: now + after,
        interval: this.#timing.fastMs,
        lastChange: now,
      });
    }
    this.#arm();
  }

  // ------------------------------------------------------------- polling

  #arm(): void {
    clearTimeout(this.#timer);
    if (this.#stopped || this.#paused || this.#running || this.#schedule.size === 0) return;
    const next = Math.min(
      ...[...this.#schedule.values()].map((item) => item.nextAt),
      Number.MAX_SAFE_INTEGER,
    );
    const wait = Math.max(0, Math.max(next, this.#pausedUntil) - Date.now());
    this.#timer = setTimeout(() => void this.#tick(), wait);
    this.#timer.unref?.();
  }

  async #tick(): Promise<void> {
    if (this.#running || this.#stopped || this.#paused) return;
    if (!this.#options.connected()) {
      this.#paused = true;
      return;
    }
    this.#running = true;
    try {
      const now = Date.now();
      const due = this.#rows(null).filter((row) => {
        const schedule = this.#schedule.get(keyOf(row));
        return row.state === 'watching' && schedule !== undefined && schedule.nextAt <= now;
      });
      for (const row of due) {
        const ok = await this.#poll(row);
        if (!ok) break;
      }
    } finally {
      this.#running = false;
      this.#arm();
    }
  }

  /** Polls one link. Returns false when polling should stop for now (offline, rate limit, signed out). */
  async #poll(row: Row): Promise<boolean> {
    const key = keyOf(row);
    const schedule = this.#schedule.get(key);
    if (schedule === undefined) return true;
    const repo: RepoRef = { host: 'github', owner: row.owner, name: row.name };
    let detail: PullRequestDetail;
    try {
      detail = await this.#options.read(repo, row.number);
    } catch (error) {
      // Stopped while the request was in flight: the database may be closed by now.
      if (this.#stopped) return false;
      const code = error instanceof RpcError ? error.code : 'unknown';
      if (code === 'hosting.network') {
        this.#pausedUntil = Date.now() + this.#timing.offlineMs;
        return false;
      }
      if (code === 'hosting.rate_limited') {
        const data = (error as RpcError).data as { resetsAt?: number } | undefined;
        const resetsAt = Number(data?.resetsAt);
        this.#pausedUntil =
          Number.isFinite(resetsAt) && resetsAt > Date.now() ? resetsAt : Date.now() + 15 * 60_000;
        return false;
      }
      if (code === 'hosting.not_connected' || code === 'hosting.auth_failed') {
        this.#paused = true;
        return false;
      }
      if (code === 'hosting.not_found') {
        this.#finish(row);
        return true;
      }
      schedule.interval = Math.min(schedule.interval * 2, this.#timing.maxMs);
      schedule.nextAt = Date.now() + schedule.interval;
      this.#options.log.warn('pull request poll failed', { code });
      return true;
    }
    if (this.#stopped) return false;

    const before = parseLast(row.last);
    const after = lastSeen(detail, before);
    const events = before === null ? [] : diffEvents(before, after, detail, this.#options.self());
    this.#options.db
      .prepare(
        'UPDATE hosting_links SET last = ? WHERE thread_id = ? AND host = ? AND owner = ? AND name = ? AND number = ?',
      )
      .run(JSON.stringify(after), row.thread_id, row.host, row.owner, row.name, row.number);

    const {
      body: _body,
      checkRuns: _runs,
      reviews: _reviews,
      threads: _threads,
      comments: _comments,
      allowedMergeMethods: _m,
      requestedReviewers: _q,
      blockedReason: _b,
      ...summary
    } = detail;
    if (before === null || before.summary !== after.summary) {
      this.#options.emit('pullRequestChanged', { threadId: row.thread_id, pullRequest: summary });
    }
    for (const event of events) {
      this.#options.emit('watch', {
        threadId: row.thread_id,
        repo,
        number: row.number,
        pullRequest: summary,
        event,
        at: Date.now(),
      });
    }

    if (after.state !== 'open') {
      this.#finish(row);
      return true;
    }
    const now = Date.now();
    if (before === null || before.summary !== after.summary) schedule.lastChange = now;
    const cap =
      after.checks === 'pending' ? Math.min(60_000, this.#timing.maxMs) : this.#timing.maxMs;
    const quiet = now - schedule.lastChange > 60 * 60_000;
    schedule.interval = quiet ? Math.max(cap, 10 * 60_000) : Math.min(schedule.interval * 2, cap);
    schedule.nextAt = now + schedule.interval;
    return true;
  }

  #finish(row: Row): void {
    this.#schedule.delete(keyOf(row));
    this.#options.db
      .prepare(
        "UPDATE hosting_links SET state = 'done' WHERE thread_id = ? AND host = ? AND owner = ? AND name = ? AND number = ?",
      )
      .run(row.thread_id, row.host, row.owner, row.name, row.number);
  }
}

function keyOf(row: Row): string {
  return `${row.thread_id}|${row.host}|${row.owner}|${row.name}|${row.number}`.toLowerCase();
}

function toLink(row: Row): PullRequestLink {
  return {
    threadId: row.thread_id,
    repo: { host: 'github', owner: row.owner, name: row.name },
    number: row.number,
    createdAt: row.created_at,
    state: row.state,
  };
}

function parseLast(text: string | null): LastSeen | null {
  if (text === null) return null;
  try {
    return JSON.parse(text) as LastSeen;
  } catch {
    return null;
  }
}

export function lastSeen(detail: PullRequestDetail, before: LastSeen | null = null): LastSeen {
  const commentIds = [
    ...detail.comments.map((c) => c.id),
    ...detail.threads.flatMap((t) => t.comments.map((c) => c.id)),
  ];
  return {
    state: detail.state,
    headSha: detail.headSha,
    headBranch: detail.headBranch,
    checks: detail.checks.state,
    failed: detail.checkRuns
      .filter((run) => run.state === 'failed' || run.state === 'cancelled')
      .map((run) => run.id),
    reviewIds: detail.reviews.map((review) => review.id),
    maxCommentId: commentIds.length === 0 ? 0 : Math.max(...commentIds),
    // While the service works it out (after every push) what was known still stands: a conflict
    // that was never gone does not end and begin again.
    conflicts:
      detail.mergeable === false ||
      detail.mergeableState === 'dirty' ||
      (detail.mergeable === null && detail.state === 'open' && before?.conflicts === true),
    summary: JSON.stringify([
      detail.state,
      detail.title,
      detail.draft,
      detail.headSha,
      detail.mergeable,
      detail.mergeableState,
      detail.reviewDecision,
      detail.checks,
    ]),
  };
}

/** The events between two looks at the same pull request. */
export function diffEvents(
  before: LastSeen,
  after: LastSeen,
  detail: PullRequestDetail,
  self: string | null,
): WatchEvent[] {
  const events: WatchEvent[] = [];
  if (before.state === 'open' && after.state === 'merged') return [{ kind: 'merged' }];
  if (before.state === 'open' && after.state === 'closed') return [{ kind: 'closed' }];

  const headMoved = before.headSha !== after.headSha;
  if (after.checks === 'failed') {
    const known = new Set(before.failed);
    const fresh = after.failed.some((id) => !known.has(id));
    if (before.checks !== 'failed' || headMoved || fresh) {
      const failed: CheckFailure[] = detail.checkRuns
        .filter((run) => run.state === 'failed' || run.state === 'cancelled')
        .map((run) => ({ id: run.id, name: run.name, url: run.url, excerpt: run.summary }));
      events.push({ kind: 'checksFailed', failed });
    }
  } else if (
    after.checks === 'passed' &&
    (before.checks === 'pending' || before.checks === 'failed' || headMoved)
  ) {
    events.push({ kind: 'checksPassed' });
  }

  const comments = [...detail.comments, ...detail.threads.flatMap((thread) => thread.comments)]
    .filter(
      (comment) => comment.id > before.maxCommentId && (self === null || comment.author !== self),
    )
    .sort((a, b) => a.id - b.id)
    .slice(0, 20);
  if (comments.length > 0) events.push({ kind: 'newComments', comments });

  const seen = new Set(before.reviewIds);
  for (const review of detail.reviews) {
    if (seen.has(review.id) || (self !== null && review.author === self)) continue;
    if (review.state === 'changesRequested') {
      events.push({ kind: 'changesRequested', reviewer: review.author, body: review.body });
    } else if (review.state === 'approved') {
      events.push({ kind: 'approved', reviewer: review.author });
    }
  }

  if (after.conflicts && !before.conflicts) events.push({ kind: 'conflicts' });
  if (before.conflicts && !after.conflicts) events.push({ kind: 'conflictsGone' });
  return events;
}
