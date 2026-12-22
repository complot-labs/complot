import type { Logger } from '../../node/log';
import { appMessageStrings, type PullAsk, writePullAsk } from '../../shared/app-message/message';
import type { RepoInfo } from '../../shared/git';
import type { PullRequestLink, RepoRef, WatchNotice } from '../../shared/hosting';
import type { Language } from '../../shared/i18n';
import type { Item, Notice, Thread } from '../../shared/sessions';
import type { LastWake, ShipDomain, ThreadWatch, WatchAction, WatchMode } from '../../shared/ship';
import { WATCH_MODES } from '../../shared/ship';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';
import type { SessionsEvent } from '../sessions/engine/service';
import { pullRequestNumbers } from './links';
import { mergeLaterMigration } from './merge-later';
import { shipStrings } from './strings';

type Events = ShipDomain['events'];

/**
 * Brings what happens to a thread's pull request back into the thread.
 *
 * The hosting domain polls the linked pull requests and says what changed;
 * this decides what the thread does about it:
 *   - `off`: nothing is written in the thread;
 *   - `notify`: an unread notice;
 *   - `wake`: failing checks and requested changes are sent to the coding
 *     tool as a message, with the details it needs to act.
 *
 * Waking spends the person's subscription without them, so it is bounded:
 * never more than `maxWakes` automatic messages in a row without a message
 * from the person (after that the thread is only notified), never while the
 * person is writing in that thread (the message waits until they stop), never
 * in an archived thread, and never by default.
 *
 * It also links a pull request to a thread when the thread's own command
 * output shows its address, and tidies up after a merge (the worktree through
 * the Code domain, which owns the thread's folder; the thread per
 * `ship.archiveOnMerge`).
 */

export const shipMigrations: readonly Migration[] = [
  {
    name: 'create-ship-threads',
    up: `
      CREATE TABLE ship_threads (
        thread_id TEXT PRIMARY KEY,
        mode TEXT,
        wakes INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
  mergeLaterMigration,
  {
    name: 'add-last-wake',
    up: 'ALTER TABLE ship_threads ADD COLUMN last_wake TEXT;',
  },
  {
    // The notices of a state that still stands (`OpenNote[]`), rewritten when it ends.
    name: 'add-open-notes',
    up: 'ALTER TABLE ship_threads ADD COLUMN open_notes TEXT;',
  },
];

export interface WatchSessions {
  thread(params: { id: string }): Thread | null;
  send(params: {
    threadId: string;
    text: string;
    attachments: readonly [];
    whenBusy: 'queue';
  }): Promise<unknown>;
  /** With `replace`, rewrites that notice instead. Returns the item id. */
  note(threadId: string, notice: Notice, replace?: string | null): string;
  updateThread(params: {
    id: string;
    title: null;
    controls: null;
    cwd: null;
    archived: boolean | null;
    unread: boolean | null;
  }): Promise<unknown>;
}

export interface WatchHosting {
  link(threadId: string, repo: RepoRef, number: number): PullRequestLink;
  unlink(threadId: string): void;
  links(threadId: string | null): readonly PullRequestLink[];
}

export interface WatchGit {
  inspect(folder: string): Promise<RepoInfo>;
}

export interface ShipWatchOptions {
  readonly db: Database;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly settings: {
    watch(): WatchMode;
    maxWakes(): number;
    archiveOnMerge(): boolean;
    language(): Language;
  };
  readonly sessions: WatchSessions;
  readonly hosting: WatchHosting;
  /** Null when git is not available: nothing is linked from output then. */
  readonly git: () => WatchGit | null;
  /**
   * The thread's worktree goes after its merge, when nothing would be lost with it; the thread
   * gets it again when it is written in (`CodeTurns.leaveWorktree`). Whether it went.
   */
  readonly leaveWorktree: (threadId: string, mergedHead: string) => Promise<boolean>;
  /** How long after the last key press the person still counts as writing. */
  readonly typingQuietMs?: number;
  readonly now?: () => number;
}

interface Row {
  thread_id: string;
  mode: string | null;
  wakes: number;
  last_wake: string | null;
}

/** A notice that says how the pull request stands: it is rewritten once that is no longer so. */
interface OpenNote {
  /** The notice's item in the thread. */
  readonly item: string;
  /** The pull request, as the notice's subject names it. */
  readonly pull: string;
  readonly kind: 'checksFailed' | 'conflicts';
}

/** Older ones than this many keep the words they were written with. */
const OPEN_NOTES_KEPT = 20;

interface PendingWake {
  readonly notice: WatchNotice;
  readonly text: string;
}

const TYPING_QUIET_MS = 8000;
/** Tool items already read for a pull request address. */
const SCANNED_KEPT = 500;
const REPO_TTL_MS = 60_000;

export class ShipWatch {
  readonly #o: ShipWatchOptions;
  readonly #quietMs: number;
  readonly #typing = new Map<string, number>();
  readonly #pending = new Map<string, PendingWake[]>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The automatic messages still on their way into each thread: they are not the person's. */
  readonly #ownMessages = new Map<string, string[]>();
  readonly #scanned = new Set<string>();
  readonly #repos = new Map<string, { at: number; repo: Promise<RepoRef | null> }>();
  #stopped = false;

  constructor(options: ShipWatchOptions) {
    this.#o = options;
    this.#quietMs = options.typingQuietMs ?? TYPING_QUIET_MS;
  }

  #now(): number {
    return this.#o.now?.() ?? Date.now();
  }

  stop(): void {
    this.#stopped = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#pending.clear();
  }

  // ------------------------------------------------------------ per thread

  #row(threadId: string): Row | null {
    return (
      (this.#o.db
        .prepare('SELECT thread_id, mode, wakes, last_wake FROM ship_threads WHERE thread_id = ?')
        .get(threadId) as unknown as Row | undefined) ?? null
    );
  }

  #save(threadId: string, mode: WatchMode | null, wakes: number): void {
    this.#o.db
      .prepare(
        `INSERT INTO ship_threads (thread_id, mode, wakes, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET mode = excluded.mode, wakes = excluded.wakes, updated_at = excluded.updated_at`,
      )
      .run(threadId, mode, wakes, this.#now());
  }

  state(threadId: string): ThreadWatch {
    const row = this.#row(threadId);
    const mode = isMode(row?.mode) ? row.mode : null;
    return {
      threadId,
      mode,
      effective: mode ?? this.#o.settings.watch(),
      wakes: row?.wakes ?? 0,
      limit: this.#o.settings.maxWakes(),
      lastWake: readWake(row?.last_wake ?? null),
    };
  }

  /** What the agent was woken for, kept for the pull request's card. The row exists: it was just counted. */
  #noteWake(threadId: string, wake: LastWake): void {
    this.#o.db
      .prepare('UPDATE ship_threads SET last_wake = ? WHERE thread_id = ?')
      .run(JSON.stringify(wake), threadId);
    this.#o.emit('watchChanged', this.state(threadId));
  }

  setMode(threadId: string, mode: WatchMode | null): ThreadWatch {
    this.#save(threadId, mode, this.#row(threadId)?.wakes ?? 0);
    const state = this.state(threadId);
    this.#o.emit('watchChanged', state);
    // Turning waking off drops what was waiting to be sent.
    if (state.effective !== 'wake') this.#dropPending(threadId);
    return state;
  }

  #setWakes(threadId: string, wakes: number): void {
    const row = this.#row(threadId);
    if ((row?.wakes ?? 0) === wakes) return;
    this.#save(threadId, isMode(row?.mode) ? row.mode : null, wakes);
    this.#o.emit('watchChanged', this.state(threadId));
  }

  /** The person is writing in the thread: an automatic message waits. */
  typing(threadId: string): void {
    this.#typing.set(threadId, this.#now());
    if (this.#typing.size > 200) {
      const oldest = this.#typing.keys().next().value;
      if (oldest !== undefined) this.#typing.delete(oldest);
    }
  }

  #dropPending(threadId: string): void {
    this.#pending.delete(threadId);
    const timer = this.#timers.get(threadId);
    if (timer !== undefined) clearTimeout(timer);
    this.#timers.delete(threadId);
  }

  forget(threadId: string): void {
    this.#dropPending(threadId);
    this.#typing.delete(threadId);
    this.#ownMessages.delete(threadId);
    this.#o.db.prepare('DELETE FROM ship_threads WHERE thread_id = ?').run(threadId);
  }

  // --------------------------------------------------- from the hosting watch

  /** One change of a linked pull request, as the hosting domain reports it. */
  onNotice(notice: WatchNotice): void {
    if (this.#stopped) return;
    const thread = this.#o.sessions.thread({ id: notice.threadId });
    if (thread === null) return;
    const s = shipStrings[this.#o.settings.language()];
    const { number, pullRequest, event } = notice;
    const watch = this.state(notice.threadId);
    const mode: WatchMode =
      watch.effective === 'wake' && thread.archivedAt !== null ? 'notify' : watch.effective;

    switch (event.kind) {
      case 'checksFailed': {
        const names = event.failed.map((check) => check.name).join(', ');
        if (mode === 'off') return;
        if (mode === 'wake' && watch.wakes < watch.limit) {
          this.#wake(
            notice,
            this.#ask(notice, {
              checks: event.failed.slice(0, 10).map(({ name, url, excerpt }) => ({
                name,
                url,
                log: clip(excerpt?.trim() ?? '', 3000),
              })),
            }),
          );
          return;
        }
        const held = mode === 'wake';
        this.#notify(
          notice,
          'checksFailed',
          'warn',
          held ? s.checksFailedHeld(number, names, watch.limit) : s.checksFailed(number, names),
          held,
        );
        return;
      }
      case 'changesRequested': {
        const reviewer = event.reviewer ?? s.someone;
        if (mode === 'off') return;
        if (mode === 'wake' && watch.wakes < watch.limit) {
          const body = clip(event.body.trim(), 4000);
          this.#wake(notice, this.#ask(notice, { reviews: [{ author: reviewer, body }] }));
          return;
        }
        const held = mode === 'wake';
        this.#notify(
          notice,
          'changesRequested',
          'warn',
          held
            ? s.changesRequestedHeld(number, reviewer, watch.limit)
            : s.changesRequested(number, reviewer),
          held,
        );
        return;
      }
      case 'conflicts':
        if (mode === 'off') return;
        this.#notify(notice, 'conflicts', 'warn', s.conflicts(number, pullRequest.baseBranch));
        return;
      case 'conflictsGone':
        this.#ended(notice, 'conflicts');
        return;
      case 'checksPassed':
        // Passing checks show in the pull request view; what the thread said of them ends here.
        this.#ended(notice, 'checksFailed');
        return;
      case 'newComments':
        if (mode === 'off') return;
        this.#notify(notice, 'newComments', 'info', s.newComments(number, event.comments.length));
        return;
      case 'merged':
        // It merged: whatever stood in its way was settled.
        this.#ended(notice, 'conflicts');
        void this.#afterMerge(notice, thread, mode);
        return;
      case 'closed':
        if (mode === 'off') return;
        this.#note(notice.threadId, 'info', 'pullRequest.closed', s.closed(number), notice);
        return;
      default:
        // Approvals show in the pull request view; the thread stays quiet.
        return;
    }
  }

  /** A merge the person asked for did not happen, and nothing else in the thread says why. */
  notMerged(threadId: string, repo: RepoRef, number: number, why: 'moved' | 'refused'): void {
    if (this.#stopped || this.#o.sessions.thread({ id: threadId }) === null) return;
    const s = shipStrings[this.#o.settings.language()];
    this.#note(
      threadId,
      'warn',
      'pullRequest.notMerged',
      why === 'moved' ? s.notMergedMoved(number) : s.notMergedRefused(number),
      { repo, number },
    );
  }

  #note(
    threadId: string,
    level: Notice['level'],
    code: string,
    text: string,
    notice: Pick<WatchNotice, 'repo' | 'number'>,
    replace: string | null = null,
  ): string | null {
    try {
      return this.#o.sessions.note(
        threadId,
        {
          level,
          code,
          text,
          resetsAt: null,
          action: null,
          subject: { kind: 'pullRequest', id: pullId(notice) },
        },
        replace,
      );
    } catch (error) {
      this.#o.log.warn('a pull request notice was not written', { error: message(error) });
      return null;
    }
  }

  #openNotes(threadId: string): OpenNote[] {
    const row = this.#o.db
      .prepare('SELECT open_notes FROM ship_threads WHERE thread_id = ?')
      .get(threadId) as { open_notes: string | null } | undefined;
    try {
      const kept: unknown = JSON.parse(row?.open_notes ?? '[]');
      return Array.isArray(kept) ? (kept as OpenNote[]) : [];
    } catch {
      return [];
    }
  }

  #keepNotes(threadId: string, notes: readonly OpenNote[]): void {
    this.#o.db
      .prepare(
        `INSERT INTO ship_threads (thread_id, updated_at, open_notes) VALUES (?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET open_notes = excluded.open_notes`,
      )
      .run(
        threadId,
        this.#now(),
        notes.length === 0 ? null : JSON.stringify(notes.slice(-OPEN_NOTES_KEPT)),
      );
  }

  /** What a notice says still stood, and no longer does: it says so, in its own place. */
  #ended(notice: WatchNotice, kind: OpenNote['kind']): void {
    const notes = this.#openNotes(notice.threadId);
    const ours = (note: OpenNote): boolean => note.kind === kind && note.pull === pullId(notice);
    if (!notes.some(ours)) return;
    const s = shipStrings[this.#o.settings.language()];
    const text =
      kind === 'conflicts'
        ? s.conflictsGone(notice.number, notice.pullRequest.baseBranch)
        : s.checksPassNow(notice.number);
    const code = kind === 'conflicts' ? 'pullRequest.conflictsGone' : 'pullRequest.checksPassNow';
    for (const note of notes.filter(ours)) {
      this.#note(notice.threadId, 'info', code, text, notice, note.item);
    }
    this.#keepNotes(
      notice.threadId,
      notes.filter((note) => !ours(note)),
    );
  }

  #notify(
    notice: WatchNotice,
    kind: WatchAction['kind'],
    level: Notice['level'],
    text: string,
    held = false,
  ): void {
    const item = this.#note(notice.threadId, level, `pullRequest.${kind}`, text, notice);
    if (item !== null && (kind === 'checksFailed' || kind === 'conflicts')) {
      const open: OpenNote = { item, pull: pullId(notice), kind };
      this.#keepNotes(notice.threadId, [...this.#openNotes(notice.threadId), open]);
    }
    void this.#o.sessions
      .updateThread({
        id: notice.threadId,
        title: null,
        controls: null,
        cwd: null,
        archived: null,
        unread: true,
      })
      .catch((error: unknown) => {
        if (!this.#stopped) this.#o.log.debug('unread not set', { error: message(error) });
      });
    this.#o.emit('acted', {
      threadId: notice.threadId,
      repo: notice.repo,
      number: notice.number,
      kind,
      did: 'notified',
      held: held ? 'limit' : null,
      at: this.#now(),
    });
  }

  /** What a wake says: the same message as a press on the pull request's card. */
  #ask(notice: WatchNotice, what: Partial<Pick<PullAsk, 'checks' | 'reviews'>>): string {
    return writePullAsk(
      {
        number: notice.number,
        url: notice.pullRequest.url,
        conflicts: null,
        checks: [],
        reviews: [],
        threads: [],
        comments: [],
        ...what,
      },
      appMessageStrings[this.#o.settings.language()],
    );
  }

  /** Sends the details to the coding tool, once the person has stopped writing there. */
  #wake(notice: WatchNotice, text: string): void {
    const queue = this.#pending.get(notice.threadId) ?? [];
    queue.push({ notice, text });
    this.#pending.set(notice.threadId, queue);
    this.#flush(notice.threadId);
  }

  #flush(threadId: string): void {
    if (this.#stopped) return;
    const queue = this.#pending.get(threadId);
    if (queue === undefined || queue.length === 0) return;
    const quietAt = (this.#typing.get(threadId) ?? Number.NEGATIVE_INFINITY) + this.#quietMs;
    const wait = quietAt - this.#now();
    if (wait > 0) {
      if (this.#timers.has(threadId)) return;
      const timer = setTimeout(() => {
        this.#timers.delete(threadId);
        this.#flush(threadId);
      }, wait + 20);
      timer.unref?.();
      this.#timers.set(threadId, timer);
      return;
    }
    this.#pending.delete(threadId);
    for (const pending of queue) void this.#deliver(pending);
  }

  async #deliver({ notice, text }: PendingWake): Promise<void> {
    const threadId = notice.threadId;
    const kind = notice.event.kind === 'changesRequested' ? 'changesRequested' : 'checksFailed';
    const watch = this.state(threadId);
    const thread = this.#o.sessions.thread({ id: threadId });
    if (thread === null) return;
    const s = shipStrings[this.#o.settings.language()];
    const fallback = (held: boolean): void => {
      const names =
        notice.event.kind === 'checksFailed'
          ? notice.event.failed.map((check) => check.name).join(', ')
          : '';
      const reviewer =
        notice.event.kind === 'changesRequested' ? (notice.event.reviewer ?? s.someone) : s.someone;
      const words =
        kind === 'checksFailed'
          ? held
            ? s.checksFailedHeld(notice.number, names, watch.limit)
            : s.checksFailed(notice.number, names)
          : held
            ? s.changesRequestedHeld(notice.number, reviewer, watch.limit)
            : s.changesRequested(notice.number, reviewer);
      this.#notify(notice, kind, 'warn', words, held);
    };
    // The settings may have changed while the message waited.
    if (watch.effective !== 'wake' || thread.archivedAt !== null) {
      if (watch.effective !== 'off') fallback(false);
      return;
    }
    // It waits for the person since the app was closed: only they start its next turn.
    if (thread.lapsed != null) {
      fallback(false);
      return;
    }
    if (watch.wakes >= watch.limit) {
      fallback(true);
      return;
    }
    const own = this.#ownMessages.get(threadId) ?? [];
    own.push(text);
    this.#ownMessages.set(threadId, own);
    this.#setWakes(threadId, watch.wakes + 1);
    try {
      await this.#o.sessions.send({ threadId, text, attachments: [], whenBusy: 'queue' });
      if (this.#stopped) return;
      this.#noteWake(threadId, {
        at: this.#now(),
        kind,
        what:
          notice.event.kind === 'checksFailed'
            ? notice.event.failed.map((check) => check.name).join(', ')
            : notice.event.kind === 'changesRequested'
              ? (notice.event.reviewer ?? '')
              : '',
        headSha: notice.pullRequest.headSha,
      });
      this.#o.emit('acted', {
        threadId,
        repo: notice.repo,
        number: notice.number,
        kind,
        did: 'woke',
        held: null,
        at: this.#now(),
      });
    } catch (error) {
      if (this.#stopped) return;
      // The tool could not take it (signed out, not installed): the person is told instead.
      const mine = this.#ownMessages.get(threadId);
      if (mine) mine.splice(mine.indexOf(text), 1);
      this.#setWakes(threadId, watch.wakes);
      this.#o.log.info('the coding tool could not be woken', { error: message(error) });
      fallback(false);
    }
  }

  async #afterMerge(notice: WatchNotice, thread: Thread, mode: WatchMode): Promise<void> {
    const s = shipStrings[this.#o.settings.language()];
    let removed = false;
    try {
      removed = await this.#o.leaveWorktree(notice.threadId, notice.pullRequest.headSha);
    } catch (error) {
      if (!this.#stopped) this.#o.log.info('worktree kept after merge', { error: message(error) });
    }
    if (this.#stopped) return;
    if (mode !== 'off') {
      this.#note(
        notice.threadId,
        'info',
        'pullRequest.merged',
        removed ? s.worktreeRemoved(notice.number) : s.merged(notice.number),
        notice,
      );
    }
    this.#o.emit('acted', {
      threadId: notice.threadId,
      repo: notice.repo,
      number: notice.number,
      kind: 'merged',
      did: 'notified',
      held: null,
      at: this.#now(),
    });
    if (this.#o.settings.archiveOnMerge() && thread.archivedAt === null) {
      await this.#o.sessions
        .updateThread({
          id: notice.threadId,
          title: null,
          controls: null,
          cwd: null,
          archived: true,
          unread: null,
        })
        .catch((error: unknown) => {
          if (!this.#stopped) this.#o.log.info('thread not archived', { error: message(error) });
        });
    }
  }

  // ------------------------------------------------------ from the sessions

  onSessions(event: SessionsEvent): void {
    if (this.#stopped) return;
    if (event.type === 'threadRemoved') {
      this.forget(event.threadId);
      try {
        this.#o.hosting.unlink(event.threadId);
      } catch (error) {
        this.#o.log.debug('unlink failed', { error: message(error) });
      }
      return;
    }
    if (event.type !== 'itemsChanged') return;
    for (const op of event.ops) {
      if (op.op === 'append') continue;
      const item = op.item;
      if (item.kind === 'user' && op.op === 'add') this.#onUserMessage(event.threadId, item);
      else if (item.kind === 'tool') this.#scanOutput(event.threadId, item);
    }
  }

  /** A message from the person resets the count; the app's own messages do not. */
  #onUserMessage(threadId: string, item: Extract<Item, { kind: 'user' }>): void {
    const own = this.#ownMessages.get(threadId);
    const at = own?.indexOf(item.text) ?? -1;
    if (own !== undefined && at >= 0) {
      own.splice(at, 1);
      if (own.length === 0) this.#ownMessages.delete(threadId);
      return;
    }
    if (item.origin !== undefined && item.origin !== null) return;
    this.#typing.delete(threadId);
    this.#setWakes(threadId, 0);
  }

  #scanOutput(threadId: string, item: Extract<Item, { kind: 'tool' }>): void {
    const { tool } = item;
    if (tool.status === 'running' || tool.detail?.type !== 'command') return;
    const output = tool.detail.output;
    if (!output.includes('/pull/') || this.#scanned.has(item.id)) return;
    this.#scanned.add(item.id);
    if (this.#scanned.size > SCANNED_KEPT) {
      const oldest = this.#scanned.values().next().value;
      if (oldest !== undefined) this.#scanned.delete(oldest);
    }
    void this.#linkFrom(threadId, output);
  }

  async #repoOf(folder: string): Promise<RepoRef | null> {
    const key = folder.toLowerCase();
    const cached = this.#repos.get(key);
    if (cached && this.#now() - cached.at < REPO_TTL_MS) return cached.repo;
    const git = this.#o.git();
    if (git === null) return null;
    const repo = git.inspect(folder).then(
      (info) => info.repo,
      () => null,
    );
    if (this.#repos.size > 100) this.#repos.clear();
    this.#repos.set(key, { at: this.#now(), repo });
    return repo;
  }

  async #linkFrom(threadId: string, output: string): Promise<void> {
    const thread = this.#o.sessions.thread({ id: threadId });
    if (thread === null) return;
    const repo = await this.#repoOf(thread.cwd);
    if (repo === null || this.#stopped) return;
    const numbers = pullRequestNumbers(output, repo);
    if (numbers.length === 0) return;
    const linked = this.#o.hosting.links(threadId);
    for (const number of numbers) {
      const known = linked.some(
        (link) =>
          link.number === number &&
          link.repo.owner.toLowerCase() === repo.owner.toLowerCase() &&
          link.repo.name.toLowerCase() === repo.name.toLowerCase(),
      );
      if (known) continue;
      try {
        this.#o.hosting.link(threadId, repo, number);
        this.#o.emit('linked', { threadId, repo, number });
        this.#o.log.info('pull request linked from output', { threadId, number });
      } catch (error) {
        this.#o.log.warn('pull request not linked', { error: message(error) });
      }
    }
  }
}

/** `acme/widgets#7`, as a notice's subject names it. */
function pullId({ repo, number }: Pick<WatchNotice, 'repo' | 'number'>): string {
  return `${repo.owner}/${repo.name}#${number}`;
}

function readWake(text: string | null): LastWake | null {
  if (text === null) return null;
  try {
    const wake = JSON.parse(text) as Partial<LastWake>;
    return typeof wake.at === 'number' &&
      (wake.kind === 'checksFailed' || wake.kind === 'changesRequested') &&
      typeof wake.what === 'string' &&
      typeof wake.headSha === 'string'
      ? { at: wake.at, kind: wake.kind, what: wake.what, headSha: wake.headSha }
      : null;
  } catch {
    return null;
  }
}

function isMode(value: unknown): value is WatchMode {
  return typeof value === 'string' && (WATCH_MODES as readonly string[]).includes(value);
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
