import type { Logger } from '../../node/log';
import type {
  MergeMethod,
  PullRequestDetail,
  PullRequestSummary,
  RepoRef,
} from '../../shared/hosting';
import { RpcError } from '../../shared/rpc/errors';
import type { PendingMerge, ShipDomain } from '../../shared/ship';
import { mergeBlocker } from '../git/plan';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

type Events = ShipDomain['events'];

/**
 * "Merge when the checks pass": the person's word, kept until it can be done.
 *
 * It is the merge the person confirmed and nothing wider. It is for one commit:
 * the pull request is merged only while its head is the commit they looked at,
 * and only when its checks have passed and nothing else stands in the way. A new
 * commit, a failed check, requested changes or a conflict takes the word back;
 * the person is asked again. The merge itself goes through the hosting domain's
 * own `mergePullRequest`, which reads the pull request once more and refuses
 * when it moved.
 *
 * It outlives the window and a restart of the app: the word is stored.
 */

export const mergeLaterMigration: Migration = {
  name: 'create-ship-merges',
  up: `
    CREATE TABLE ship_merges (
      thread_id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      number INTEGER NOT NULL,
      method TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      at INTEGER NOT NULL
    ) STRICT;
  `,
};

/** The watch says when a pull request moves; this looks as well, for one that moved while the app was closed. */
const LOOK_MS = 2 * 60_000;

export interface MergeLaterOptions {
  readonly db: Database;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly hosting: {
    pullRequest(repo: RepoRef, number: number): Promise<PullRequestDetail>;
    mergePullRequest(
      repo: RepoRef,
      number: number,
      method: MergeMethod | null,
      expectedHead: string | null,
    ): Promise<PullRequestSummary>;
    /** The watch looks again now, so the thread hears of the merge at once. */
    nudge(threadId: string): void;
  };
  /** Says in the thread that its pull request was not merged: it has new commits, or GitHub refused. */
  readonly note: (merge: PendingMerge, why: 'moved' | 'refused') => void;
  readonly lookMs?: number;
}

interface Row {
  thread_id: string;
  owner: string;
  name: string;
  number: number;
  method: string;
  head_sha: string;
  at: number;
}

export class MergeLater {
  readonly #o: MergeLaterOptions;
  /** Threads whose merge is on its way: a second look must not start another. */
  readonly #merging = new Set<string>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #stopped = false;

  constructor(options: MergeLaterOptions) {
    this.#o = options;
  }

  start(): void {
    this.#keepLooking();
    void this.#lookAtAll();
  }

  stop(): void {
    this.#stopped = true;
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  #all(): PendingMerge[] {
    return (
      this.#o.db
        .prepare('SELECT thread_id, owner, name, number, method, head_sha, at FROM ship_merges')
        .all() as unknown as Row[]
    ).map(toMerge);
  }

  of(threadId: string): PendingMerge | null {
    const row = this.#o.db
      .prepare(
        'SELECT thread_id, owner, name, number, method, head_sha, at FROM ship_merges WHERE thread_id = ?',
      )
      .get(threadId) as unknown as Row | undefined;
    return row === undefined ? null : toMerge(row);
  }

  /**
   * Keeps the person's word, once they confirmed it. Refused when the pull request is not open,
   * moved since they looked, or already needs them. Null: its checks had passed, and it is merged.
   */
  async ask(params: {
    readonly threadId: string;
    readonly repo: RepoRef;
    readonly number: number;
    readonly method: MergeMethod;
    readonly expectedHead: string;
  }): Promise<PendingMerge | null> {
    const pull = await this.#o.hosting.pullRequest(params.repo, params.number);
    const refuse = (reason: string): never => {
      throw new RpcError('hosting.not_mergeable', 'This pull request cannot be merged', { reason });
    };
    if (pull.state !== 'open') refuse('closed');
    if (pull.headSha !== params.expectedHead) refuse('headChanged');
    if (!pull.allowedMergeMethods.includes(params.method)) refuse('methodNotAllowed');
    // With no check to wait for there is nothing to promise: it is merged the plain way.
    if (pull.checks.state === 'none') refuse('unknown');
    const blocker = mergeBlocker(pull);
    if (blocker !== null && blocker !== 'checksPending') refuse(pull.blockedReason ?? blocker);
    const at = Date.now();
    this.#o.db
      .prepare(
        `INSERT OR REPLACE INTO ship_merges (thread_id, owner, name, number, method, head_sha, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.threadId,
        params.repo.owner,
        params.repo.name,
        params.number,
        params.method,
        params.expectedHead,
        at,
      );
    this.#o.emit('pendingMergeChanged', {
      threadId: params.threadId,
      merge: this.of(params.threadId),
    });
    this.#keepLooking();
    await this.look(params.threadId, pull);
    return this.of(params.threadId);
  }

  /** Takes the word back: the person did, the thread is gone, or something stands in the way. */
  drop(threadId: string): void {
    const done = this.#o.db.prepare('DELETE FROM ship_merges WHERE thread_id = ?').run(threadId);
    if (Number(done.changes) === 0) return;
    this.#o.emit('pendingMergeChanged', { threadId, merge: null });
    this.#keepLooking();
  }

  /** The thread's pull request as it is now: merged when it can be, the word taken back when it must. */
  async look(threadId: string, pull: PullRequestSummary): Promise<void> {
    const merge = this.of(threadId);
    if (merge === null || this.#stopped || this.#merging.has(threadId)) return;
    if (
      pull.number !== merge.number ||
      pull.repo.owner.toLowerCase() !== merge.repo.owner.toLowerCase() ||
      pull.repo.name.toLowerCase() !== merge.repo.name.toLowerCase()
    ) {
      return;
    }
    if (pull.state !== 'open') {
      this.drop(threadId);
      return;
    }
    if (pull.headSha !== merge.headSha) {
      this.drop(threadId);
      this.#o.note(merge, 'moved');
      return;
    }
    const blocker = mergeBlocker(pull);
    if (blocker === 'checksPending') return;
    if (blocker !== null) {
      // The watch says in the thread what failed or was asked for: this only stops waiting.
      this.drop(threadId);
      return;
    }
    // No check at all is not a check that passed: they may not have started yet.
    if (pull.checks.state !== 'passed') return;
    this.#merging.add(threadId);
    try {
      await this.#o.hosting.mergePullRequest(merge.repo, merge.number, merge.method, merge.headSha);
      if (this.#stopped) return;
      this.drop(threadId);
      this.#o.hosting.nudge(threadId);
      this.#o.log.info('merged when its checks passed', { number: merge.number });
    } catch (error) {
      if (this.#stopped) return;
      const code = error instanceof RpcError ? error.code : 'unknown';
      this.#o.log.info('not merged yet', { code });
      // Out of reach for now (offline, a rate limit, signed out): the next look tries again.
      if (['hosting.network', 'hosting.rate_limited', 'hosting.not_connected'].includes(code)) {
        return;
      }
      this.drop(threadId);
      const reason = (error as { data?: { reason?: unknown } }).data?.reason;
      this.#o.note(merge, reason === 'headChanged' ? 'moved' : 'refused');
    } finally {
      this.#merging.delete(threadId);
    }
  }

  async #lookAtAll(): Promise<void> {
    for (const merge of this.#all()) {
      if (this.#stopped) return;
      try {
        await this.look(
          merge.threadId,
          await this.#o.hosting.pullRequest(merge.repo, merge.number),
        );
      } catch (error) {
        this.#o.log.debug('a pull request to merge was not read', {
          code: error instanceof RpcError ? error.code : 'unknown',
        });
      }
    }
  }

  /** Looks only while something waits. */
  #keepLooking(): void {
    const waiting = !this.#stopped && this.#all().length > 0;
    if (!waiting) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    } else if (this.#timer === undefined) {
      this.#timer = setInterval(() => void this.#lookAtAll(), this.#o.lookMs ?? LOOK_MS);
      this.#timer.unref?.();
    }
  }
}

function toMerge(row: Row): PendingMerge {
  return {
    threadId: row.thread_id,
    repo: { host: 'github', owner: row.owner, name: row.name },
    number: row.number,
    method: row.method as MergeMethod,
    headSha: row.head_sha,
    at: row.at,
  };
}
