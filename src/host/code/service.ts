import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type {
  CodeDomain,
  PendingMessage,
  RemovalFailure,
  RemovalPreview,
  StartedThread,
  StartThreadParams,
  Suggestion,
  ThreadWorkspace,
  TurnChanges,
  TurnRecord,
  UndoResult,
  WaitingMessage,
  WorkspaceFailure,
  WorkspaceStep,
} from '../../shared/code';
import { isBeingMade } from '../../shared/code';
import type {
  DiscardPreview,
  RunGroup,
  RunResult,
  StartGroupParams,
} from '../../shared/code-groups';
import type {
  CreateWorktreeResult,
  DiffFile,
  FolderHead,
  RestoreResult,
  Snapshot,
} from '../../shared/git';
import type { Language } from '../../shared/i18n';
import { mediaKindOf } from '../../shared/media';
import { subjectOf } from '../../shared/own-words';
import { RpcError } from '../../shared/rpc/errors';
import type { MessageOrigin, Thread } from '../../shared/sessions';
import { parsePorcelainV2 } from '../git/parse';
import type { RestoreStep } from '../git/snapshots';
import { isWorktree, type SpareWorktree } from '../git/worktrees';
import type { HostServices } from '../services';
import type { CarryContext, MessageBefore, SessionsEvent } from '../sessions/engine/service';
import { carryOf } from './carry';
import { type GroupStore, Groups } from './groups';
import { type RemovalEntry, type RemovalStore, Removals } from './removals';
import { repoKeyOf, Spares } from './spares';
import type { CodeStore } from './store';
import { codeHostStrings } from './strings';
import { holds, type UndoStore, undoNote, undoneTurns } from './undos';

type Events = CodeDomain['events'];

/**
 * What other host domains hear of a thread's turns (the `code` service): a turn whose closing
 * snapshot is measured, and turns put back by an undo.
 */
export type CodeTurnEvent =
  | {
      readonly type: 'closed';
      readonly threadId: string;
      readonly turnId: string;
      readonly projectId: string | null;
      readonly folder: string;
      /** The folder's content when the turn ended (its snapshot's tree). */
      readonly tree: string;
      /** Files the turn changed; null when they could not be measured. */
      readonly files: number | null;
    }
  | {
      readonly type: 'undone';
      readonly threadId: string;
      readonly turnId: string;
      /** The turns after it were put back too. */
      readonly since: boolean;
    };

/** What a start by another domain says besides what the window's says (never from a renderer). */
export interface StartedBy {
  /** The thread's name; `null`: it is named from its first message. */
  readonly title: string | null;
  /** The agent that wrote the first message: the thread is marked with it. */
  readonly origin: MessageOrigin;
}

/** The code domain as other host domains use it (`ctx.service('code')`). */
export interface CodeTurns {
  onTurn(listener: (event: CodeTurnEvent) => void): () => void;
  workspace(threadId: string): ThreadWorkspace | null;
  /** An ordinary thread, as the window starts one; `origin` when an agent asked for it. */
  startThread(params: StartThreadParams & Partial<StartedBy>): Promise<StartedThread>;
  /** Where a thread's work stands: its branch and every file it changed so far. */
  carry(thread: Thread): Promise<CarryContext | null>;
  turns(threadId: string): readonly TurnRecord[];
  /** The thread's folder changed outside a turn: its count is read again. */
  recountChanges(threadId: string): Promise<void>;
  /**
   * The thread's pull request was merged at `mergedHead`: its worktree goes when nothing would be
   * lost with it, and is made again when the thread is written in. Whether it went.
   */
  leaveWorktree(threadId: string, mergedHead: string): Promise<boolean>;
  /**
   * A copy of the project for something that is no thread (a terminal of the desk), made as a new
   * thread's is: the spare when there is one, a branch named from `name`, the person's uncommitted
   * work, the files the project copies, its setup script (waited for).
   */
  makeCopy(params: {
    readonly projectId: string;
    readonly ownerId: string;
    readonly name: string;
    readonly signal: AbortSignal;
  }): Promise<ProjectCopy>;
  /** The same copy made again where it was, on its branch, after it was removed. */
  remakeCopy(
    params: ProjectCopy & {
      readonly projectId: string;
      readonly ownerId: string;
      readonly name: string;
    },
  ): Promise<ProjectCopy>;
  /** Removes a copy when nothing in it would be lost, as an archived thread's: the folder that stayed. */
  dropCopy(folder: string): Promise<string | null>;
  /**
   * A thread that goes on with a conversation of its tool, from its first message on, in the folder
   * it ran in: the project's, or a copy that becomes the thread's own.
   */
  adopt(params: {
    readonly projectId: string;
    readonly providerId: string;
    readonly conversation: string;
    readonly title: string | null;
    readonly copy: ProjectCopy | null;
  }): Promise<StartedThread>;
}

/** A worktree of a project, made by the app. */
export interface ProjectCopy {
  readonly folder: string;
  readonly branch: string | null;
  readonly baseRef: string | null;
}

export interface CodeServiceOptions {
  readonly dataDir: string;
  readonly store: CodeStore;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly language: () => Language;
  /** Lazy handles: each is read when it is used, never at construction. */
  readonly sessions: () => HostServices['sessions'];
  readonly git: () => HostServices['git'];
  readonly projects: () => HostServices['projects'];
  /** Absent in tests that make no thread with another account. */
  readonly accounts?: () => HostServices['accounts'];
  /** Where requests sent to several tools are kept. Absent in tests that start none. */
  readonly groups?: GroupStore;
  /** What deleted and archived threads leave to do on disk, kept across starts. */
  readonly removals: RemovalStore;
  /** The undos of the turns' file changes. */
  readonly undos: UndoStore;
  /** How long after the start what an earlier run left to delete is finished. */
  readonly finishRemovalsAfterMs?: number;
  /** Holds what an earlier run left to clear until the window shows; at once without it. */
  readonly afterLaunch?: (task: () => void) => void;
  /** The waits between tries of a folder that could not be deleted. */
  readonly removalWaits?: readonly number[];
  /** Null when the hosting domain is not there (tests). */
  readonly hosting: () => Pick<HostServices['hosting'], 'links' | 'summary'> | null;
  /** Times and waits, replaceable in tests. */
  readonly now?: () => number;
  /** How long after the start the spare worktrees an earlier run left are removed. */
  readonly recoverSparesAfterMs?: number;
}

interface Preparation {
  readonly controller: AbortController;
  readonly operationId: string;
  /** Ends the wait for the setup script without stopping it. */
  startNow: (() => void) | null;
  /**
   * The tool has the first message and only git is still at work on the branch: what is written
   * now goes to the tool, and Stop stops its turn, never the copy it works in.
   */
  handed: boolean;
}

/** One picture, in bytes: the composer's own limit. */
const IMAGE_LIMIT = 5 * 1024 * 1024;
const DRAFT_LIMIT = 512 * 1024;
/** A snapshot this recent is the state the next turn starts from (a queued message). */
const SNAPSHOT_FRESH_MS = 2000;
/** How long another action of the app may hold the repository before a preparation gives up. */
const BUSY_RETRIES = 40;
const BUSY_WAIT_MS = 250;
const REFRESH_EVERY_MS = 10_000;
/** How many worktrees are read at once for the question before a deletion. */
const PREVIEW_AT_ONCE = 6;
/**
 * How long the name a model writes keeps the repository's turn for the branch's
 * rename, ahead of the next spare; one that comes later waits its turn in line.
 */
const NAME_TURN_MS = 5000;
/** How many messages may wait behind the first one while a copy is being made. */
const MAX_WAITING = 20;
/** The waits between tries of a merged thread's worktree something still works in. */
const LEAVING_WAITS = [1000, 2500, 5000] as const;

/** Whether a message says or carries anything: a thread can be made without one. */
const hasWords = (message: PendingMessage): boolean =>
  message.text.trim() !== '' || message.attachments.length > 0;

/** Runs `work` after everything queued under the same key, whatever became of it. */
function inTurn<T>(
  queues: Map<string, Promise<unknown>>,
  key: string,
  work: () => Promise<T>,
): Promise<T> {
  const before = queues.get(key) ?? Promise.resolve();
  const run = before.then(work, work);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return run;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

class Cancelled extends Error {}

function imageExtension(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'webp';
  return null;
}

/** A file name that is safe to show and to put in a path. */
function cleanName(name: string): string {
  const base = name
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base === '' ? 'image' : base.slice(0, 120);
}

/**
 * Ties each Code thread to its folder: prepares worktrees, sends the first
 * message once the folder is ready, snapshots the folder around every turn,
 * and cleans up when a thread is archived or deleted.
 */
export class CodeService {
  readonly #o: CodeServiceOptions;
  readonly #store: CodeStore;
  readonly #now: () => number;
  /** The worktrees just made for a first message, while git makes their branch. */
  readonly #made = new Map<string, 'clean' | 'carrying'>();
  readonly #preparing = new Map<string, Preparation>();
  /** Threads whose first message is on its way to the tool: the window hears of them after (`#give`). */
  readonly #giving = new Set<string>();
  /** Per project, the threads between Send and their tool having the message. */
  readonly #starting = new Map<string, Set<Promise<void>>>();
  /** Work per repository, one at a time, so two threads never race for its lock. */
  readonly #repoQueues = new Map<string, Promise<unknown>>();
  /**
   * What the app itself does to a thread's folder (removing it, undoing changes), by folder and
   * one at a time: a message waits for it before its tool starts there.
   */
  readonly #folderWork = new Map<string, Promise<unknown>>();
  /** The threads whose worktree is being made again. */
  readonly #making = new Map<string, Promise<boolean>>();
  /** What a thread's tool hears next about a folder that was made again. */
  readonly #news = new Map<string, string>();
  /** Snapshots per thread, one at a time and in order. */
  readonly #chains = new Map<string, Promise<void>>();
  readonly #holds = new Map<string, () => void>();
  readonly #lastSnapshot = new Map<string, { readonly snapshot: Snapshot; readonly at: number }>();
  readonly #spares: Spares;
  /** Requests sent to several tools at once; null where no store for them was given (tests). */
  readonly #groups: Groups | null;
  /** What deleted and archived threads leave to do on disk, worked through behind the screen. */
  readonly #removals: Removals;
  #unsubscribe: (() => void) | null = null;
  #offProjects: (() => void) | null = null;
  #stopped = false;
  #refreshedAt = 0;

  constructor(options: CodeServiceOptions) {
    this.#o = options;
    this.#store = options.store;
    this.#now = options.now ?? Date.now;
    this.#spares = new Spares({
      git: options.git,
      log: options.log,
      inRepo: (key, work) => this.#inRepo(key, work),
      whenFree: (signal, work) => this.#whenFree(signal, work),
      recoverAfterMs: options.recoverSparesAfterMs,
    });
    this.#removals = new Removals({
      dataDir: options.dataDir,
      store: options.removals,
      log: options.log,
      git: options.git,
      now: this.#now,
      waits: options.removalWaits,
      dropThread: (threadId) => this.#dropThread(threadId),
      settled: async (threadId) => {
        await this.#chains.get(threadId);
      },
      inUse: (folder) => this.#inUse(folder),
      whenFree: (work) => this.#whenFree(null, work),
      tidy: (threadId) => this.#tidy(threadId),
      failed: (failure) => {
        if (!this.#stopped) this.#o.emit('removalFailed', failure);
      },
    });
    this.#groups =
      options.groups === undefined
        ? null
        : new Groups({
            store: options.groups,
            log: options.log,
            emit: (group) => {
              if (!this.#stopped) this.#o.emit('groupChanged', group);
            },
            now: this.#now,
            sessions: options.sessions,
            git: options.git,
            projects: options.projects,
            startThread: (params) => this.startThread(params),
            workspace: (threadId) => this.#store.workspace(threadId),
            discard: (threadId) => this.#discardRun(threadId),
            whenFree: (work) => this.#whenFree(null, work),
          });
  }

  // ------------------------------------------------------------ lifecycle

  /** Recovers what a previous run left half done and starts following the engine. */
  start(): void {
    for (const workspace of this.#store.workspaces()) {
      const { failure } = workspace;
      if (workspace.kind === 'worktree' && failure?.code === 'code.folder_missing') {
        // Earlier versions stopped a thread whose worktree was cleaned up: it goes on now.
        this.#rest(workspace);
        continue;
      }
      if (workspace.state === 'ready' && workspace.step !== null) {
        this.#save({ ...workspace, step: null });
        continue;
      }
      if (workspace.state !== 'preparing') continue;
      if (!isBeingMade(workspace)) {
        // Its tool had the message and git was still at the branch: the thread goes on in its
        // folder, on whatever git has there.
        this.#save({ ...workspace, state: 'ready', branch: null });
        continue;
      }
      this.#save({
        ...workspace,
        state: 'failed',
        step: null,
        failure: { code: 'code.interrupted', message: 'The app stopped while preparing' },
      });
    }
    this.#unsubscribe = this.#o.sessions().subscribe((event) => this.#onSessions(event));
    this.#offProjects = this.#o.projects().onRemoved((projectId) => {
      this.#spares.release(projectId);
    });
    this.#groups?.start();
    (this.#o.afterLaunch ?? ((task) => task()))(() => {
      this.#spares.start();
      this.#removals.start(this.#o.finishRemovalsAfterMs ?? 4000);
    });
    // Turns a previous run left open get their closing snapshot now.
    for (const turn of this.#store.openTurns()) this.#closeTurn(turn.threadId, turn.turnId);
  }

  /** After this nothing is written, published or logged. */
  stop(): void {
    this.#stopped = true;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#offProjects?.();
    this.#offProjects = null;
    this.#spares.stop();
    this.#groups?.stop();
    this.#removals.stop();
    for (const release of this.#holds.values()) release();
    this.#holds.clear();
    for (const preparation of this.#preparing.values()) preparation.controller.abort();
  }

  #save(workspace: ThreadWorkspace): ThreadWorkspace {
    if (this.#stopped) return workspace;
    this.#store.save(workspace);
    if (workspace.state !== 'preparing') this.#made.delete(workspace.threadId);
    this.#announce(workspace);
    return workspace;
  }

  /** Says a workspace as it stands now, unless its thread's first message is on its way. */
  #announce(workspace: ThreadWorkspace): void {
    if (this.#giving.has(workspace.threadId)) return;
    this.#o.emit('workspaceChanged', this.#withMade(workspace));
  }

  #withMade(workspace: ThreadWorkspace): ThreadWorkspace {
    const made = this.#made.get(workspace.threadId);
    return made === undefined ? workspace : { ...workspace, made };
  }

  /**
   * Gives the tool what waited for the thread's folder. First it is written that nothing waits any
   * more, so an app that stops in between never sends it twice. The window hears that last, when
   * the engine has said the rest: the message, the thread's name, that it works. Heard before,
   * the thread stood there for a moment without its words and without its sign.
   *
   * What does not go waits again. `refused`: what the thread is then; one whose copy is still to
   * be taken away stays `preparing` until that is done, and says its failure itself.
   */
  async #give(
    workspace: ThreadWorkspace,
    message: PendingMessage | null,
    refused: 'failed' | 'preparing' = 'failed',
  ): Promise<ThreadWorkspace> {
    const { threadId } = workspace;
    let left = message;
    this.#giving.add(threadId);
    try {
      this.#save({ ...workspace, pending: null });
      if (message !== null) {
        await this.#sendFirst(threadId, message, (rest) => {
          left = rest;
        });
      }
    } catch (error) {
      const now = this.#stopped ? null : this.#store.workspace(threadId);
      if (now !== null) {
        const failure: WorkspaceFailure | null =
          refused === 'preparing' ? null : { code: 'code.not_sent', message: errorText(error) };
        this.#save({ ...now, state: refused, step: null, failure, pending: left });
      }
      throw error;
    } finally {
      this.#giving.delete(threadId);
      const now = this.#stopped ? null : this.#store.workspace(threadId);
      if (now !== null) this.#announce(now);
    }
    return (this.#stopped ? null : this.#store.workspace(threadId)) ?? workspace;
  }

  #require(threadId: string): ThreadWorkspace {
    const workspace = this.#store.workspace(threadId);
    if (workspace === null) {
      throw new RpcError('code.not_found', 'This thread has no workspace', { threadId });
    }
    return workspace;
  }

  // --------------------------------------------------------------- reading

  workspaces(): readonly ThreadWorkspace[] {
    return this.#store.workspaces().map((workspace) => this.#withMade(workspace));
  }

  workspace(threadId: string): ThreadWorkspace | null {
    return this.#store.workspace(threadId);
  }

  readonly #turnListeners = new Set<(event: CodeTurnEvent) => void>();

  /** Hears each turn once its closing snapshot is measured, and each undo. Returns the undo. */
  onTurn(listener: (event: CodeTurnEvent) => void): () => void {
    this.#turnListeners.add(listener);
    return () => this.#turnListeners.delete(listener);
  }

  #tell(event: CodeTurnEvent): void {
    for (const listener of this.#turnListeners) {
      try {
        listener(event);
      } catch (error) {
        this.#o.log.warn('a turn listener failed', { error: errorText(error) });
      }
    }
  }

  turns(threadId: string): readonly TurnRecord[] {
    const undone = undoneTurns(this.#o.undos.ofThread(threadId));
    return this.#store
      .turns(threadId)
      .map((turn) => ({ ...turn, undone: undone.get(turn.turnId) ?? null }));
  }

  // -------------------------------------------------------------- starting

  async startThread(params: StartThreadParams, by?: StartedBy): Promise<StartedThread> {
    const sessions = this.#o.sessions();
    const projects = this.#o.projects();
    // A project added a moment ago may still be read: its facts decide the folder.
    if (params.projectId !== null) await projects.whenDetected(params.projectId);
    const project = params.projectId === null ? null : await projects.get(params.projectId);
    if (project !== null && !project.exists) {
      throw new RpcError('code.folder_missing', 'The project folder no longer exists', {
        path: project.path,
      });
    }
    const resume = params.resume ?? null;
    if (resume !== null && project === null) {
      throw new RpcError('invalid_params', 'An earlier session continues in its project');
    }
    // An earlier session continues in the folder it ran in: a new worktree would not hold its work.
    const choice =
      resume !== null
        ? 'root'
        : params.workspace === 'default'
          ? project?.git.isRepository === true
            ? project.settings.defaultWorkspace
            : 'root'
          : params.workspace;
    const worktree = project !== null && choice === 'worktree';
    if (worktree && !project.git.isRepository) {
      throw new RpcError('code.not_repository', 'This project has no git repository');
    }
    let cwd: string;
    if (project === null) {
      cwd = join(this.#o.dataDir, 'scratch', randomUUID());
      await mkdir(cwd, { recursive: true });
    } else {
      cwd = project.path;
    }
    const first: PendingMessage = {
      text: params.firstMessage,
      attachments: params.attachments,
      ...(params.drawn === undefined ? {} : { drawn: params.drawn }),
      ...(by === undefined ? {} : { origin: by.origin }),
    };
    const home = params.accountHome;
    if (home !== undefined) this.#o.accounts?.().check(params.providerId, home);
    const thread = await sessions.createThread({
      scope: project === null ? { kind: 'scratch' } : { kind: 'project', projectId: project.id },
      cwd,
      providerId: params.providerId,
      controls: params.controls,
      title: resume?.title ?? by?.title ?? null,
      instructions: null,
      // In the lists it stands with its words and at work from the first picture on: it is said
      // below, once where it works and what waits for it are known.
      first,
      quiet: true,
      ...(resume === null ? {} : { providerSessionId: resume.sessionId }),
    });
    // Before anything can start the tool: the thread begins in the account that was picked.
    if (home !== undefined) this.#o.accounts?.().choose(thread.id, home);
    const workspace: ThreadWorkspace = {
      threadId: thread.id,
      projectId: project?.id ?? null,
      kind: project === null ? 'scratch' : worktree ? 'worktree' : 'root',
      folder: worktree ? null : cwd,
      repository: project?.git.isRepository ?? false,
      branch: null,
      baseRef: null,
      state: worktree ? 'preparing' : 'ready',
      step: worktree ? 'worktree' : null,
      failure: null,
      pending: worktree ? first : null,
      pinned: false,
      changes: null,
      activeAt: this.#now(),
    };
    this.#store.insert(workspace, params.baseRef, this.#now());
    if (project !== null)
      void this.#o
        .projects()
        .touch(project.id)
        .catch(() => undefined);
    if (worktree) {
      this.#o.emit('workspaceChanged', workspace);
      sessions.announce(thread.id);
      void this.#prepare(thread.id);
    } else {
      try {
        await this.#give(workspace, first);
      } catch (error) {
        // Nobody has seen it and its words are back in the box: no empty thread stays behind.
        if (!this.#stopped) await this.remove([thread.id]);
        throw error;
      }
      if (!hasWords(first)) sessions.announce(thread.id);
    }
    return { thread: sessions.thread({ id: thread.id }) ?? thread, workspace };
  }

  /**
   * The first message, then the ones written while the copy was made, in their order. `went` is
   * told what is left after each: null once nothing is.
   *
   * One refused after another went does not undo it: a turn works in that folder already, and a
   * failure here would take the folder away. Its words stay in the thread, under what was sent.
   */
  async #sendFirst(
    threadId: string,
    message: PendingMessage,
    went: (left: PendingMessage | null) => void,
  ): Promise<void> {
    const sessions = this.#o.sessions();
    const next = message.next ?? [];
    const after = (sent: number): void =>
      went(sent < next.length ? { text: '', attachments: [], next: next.slice(sent) } : null);
    let working = hasWords(message);
    if (working) {
      await sessions.send({
        threadId,
        text: message.text,
        attachments: message.attachments,
        whenBusy: 'auto',
        ...(message.drawn === undefined ? {} : { drawn: message.drawn }),
        ...(message.origin === undefined ? {} : { origin: message.origin }),
      });
    }
    after(0);
    for (const [at, waiting] of next.entries()) {
      // Behind the turn that just began: they wait their turn as queued messages do, under the
      // same id, so one being edited meanwhile is still the one its edit rewrites. With no turn
      // before it (a thread that comes back) it starts one, and is the same item there.
      try {
        await sessions.send({
          id: waiting.id,
          drawn: { itemId: waiting.id, turnId: randomUUID() },
          threadId,
          text: waiting.text,
          attachments: waiting.attachments,
          whenBusy: 'queue',
        });
        working = true;
      } catch (error) {
        if (!working || this.#stopped) throw error;
        this.#o.log.warn('a message that waited was not sent', { error: errorText(error) });
        sessions.note(threadId, {
          level: 'warn',
          code: 'notSent',
          text: codeHostStrings[this.#o.language()].notSent(waiting.text),
          resetsAt: null,
        });
      }
      after(at + 1);
    }
  }

  /**
   * A message written while the thread's copy is being made: kept with the first
   * one, sent after it. A thread that became ready meanwhile gets it as any message.
   */
  async sendLater(threadId: string, message: PendingMessage): Promise<ThreadWorkspace> {
    const workspace = this.#require(threadId);
    if (workspace.state === 'failed') {
      throw new RpcError('code.not_ready', 'The thread has no folder to work in yet', {
        state: workspace.state,
      });
    }
    if (workspace.state === 'ready' || this.#preparing.get(threadId)?.handed === true) {
      await this.#o.sessions().send({
        threadId,
        text: message.text,
        attachments: message.attachments,
        whenBusy: 'queue',
      });
      return this.#require(threadId);
    }
    // A thread that comes back to its worktree has no first message to go before this one.
    const pending = workspace.pending ?? { text: '', attachments: [] };
    const next = pending.next ?? [];
    if (next.length >= MAX_WAITING) {
      throw new RpcError('code.not_ready', 'Too many messages are waiting already', {
        state: workspace.state,
      });
    }
    const waiting: WaitingMessage = {
      id: randomUUID(),
      text: message.text,
      attachments: message.attachments,
    };
    return this.#save({ ...workspace, pending: { ...pending, next: [...next, waiting] } });
  }

  /**
   * Rewrites a message that waits for the copy (`attachments` left out: those it had), or takes
   * it out (`text: null`). Rewriting one that no longer waits is refused: the words would be lost.
   */
  editLater(
    threadId: string,
    id: string,
    text: string | null,
    attachments?: PendingMessage['attachments'],
  ): ThreadWorkspace {
    const workspace = this.#require(threadId);
    const pending = workspace.pending;
    if (text !== null && pending?.next?.some((waiting) => waiting.id === id) !== true) {
      throw new RpcError('code.not_found', 'That message no longer waits');
    }
    if (pending === null || pending.next === undefined) return workspace;
    const next =
      text === null
        ? pending.next.filter((waiting) => waiting.id !== id)
        : pending.next.map((waiting) =>
            waiting.id === id
              ? { ...waiting, text, attachments: attachments ?? waiting.attachments }
              : waiting,
          );
    return this.#save({ ...workspace, pending: { ...pending, next } });
  }

  /** Runs `work` after everything queued for the same repository. */
  #inRepo<T>(key: string, work: () => Promise<T>): Promise<T> {
    return inTurn(this.#repoQueues, key, work);
  }

  /** Runs `work` on a folder with no tool of a thread starting there meanwhile. */
  #alone<T>(folder: string, work: () => Promise<T>): Promise<T> {
    return inTurn(this.#folderWork, folder.toLowerCase(), work);
  }

  /** Repeats `work` while another action of the app holds the repository. */
  async #whenFree<T>(signal: AbortSignal | null, work: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted === true) throw new Cancelled();
      try {
        return await work();
      } catch (error) {
        const busy = error instanceof RpcError && error.code === 'git.busy';
        if (!busy || attempt >= BUSY_RETRIES || this.#stopped) throw error;
        await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
      }
    }
  }

  /**
   * The worktree of a thread: the project's spare (made ahead, or now when
   * there is none), given a branch named from the first message, the
   * project's setup script, and the first message. The name a model writes
   * is asked for at the same time and renames the branch when it arrives,
   * without holding the message back.
   *
   * Ready means the branch is there: the tool gets the message as soon as the
   * folder is, and the workspace is ready once git made the branch. The model's
   * name comes after that, some ten calls of git that nobody waits for: the
   * workspace takes it when git has it.
   */
  async #prepare(threadId: string): Promise<void> {
    const preparation: Preparation = {
      controller: new AbortController(),
      operationId: randomUUID(),
      startNow: null,
      handed: false,
    };
    this.#preparing.set(threadId, preparation);
    // Until its tool has the message, what this thread asks of the folder goes first: the
    // copy made ahead for the next thread waits (see `prepareSpare`).
    const startingIn = this.#store.workspace(threadId)?.projectId ?? null;
    const handover = Promise.withResolvers<void>();
    if (startingIn !== null) {
      const starting = this.#starting.get(startingIn) ?? new Set();
      starting.add(handover.promise);
      this.#starting.set(startingIn, starting);
    }
    const handed = (): void => {
      handover.resolve();
      if (startingIn === null) return;
      const starting = this.#starting.get(startingIn);
      starting?.delete(handover.promise);
      if (starting?.size === 0) this.#starting.delete(startingIn);
    };
    const { signal } = preparation.controller;
    const git = this.#o.git();
    const sessions = this.#o.sessions();
    let spare: SpareWorktree | null = null;
    let created: CreateWorktreeResult | null = null;
    const began = performance.now();
    const since = (): number => Math.round(performance.now() - began);
    const timings: Record<string, number | boolean> = {};
    // The copy was made and the tool did not take the message: that is what failed.
    let refused = false;
    // The repository's turn held for the branch's later name, until that takes it over.
    let nameTurn: (() => void) | null = null;
    try {
      const workspace = this.#require(threadId);
      if (workspace.projectId === null) throw new RpcError('code.not_found', 'No project');
      const project = await this.#o.projects().get(workspace.projectId);
      const pending = workspace.pending;
      // What the person wrote names the branch, never the files they attached to it.
      const asked =
        pending === null
          ? ''
          : subjectOf(pending.text, pending.attachments, this.#o.language()).trim();
      const title = sessions.thread({ id: threadId })?.title ?? '';
      // An agent gives its thread a name, and its message opens with whatever its owner has to
      // know: the branch is the work's name, never those words.
      const byName = pending?.origin !== undefined && title.trim() !== '';
      const subject = asked === '' || byName ? title : asked;
      const naming = sessions
        .generate({ purpose: 'branchName', input: subject.slice(0, 4000), cwd: project.path })
        .then(
          (result) => result.title,
          () => '',
        )
        .finally(() => {
          timings.namingMs = since();
        });
      // A name that is already there when the thread takes its worktree is the branch's
      // first name: nothing to rename later.
      let named = '';
      void naming.then((name) => {
        named = name.trim();
      });
      let firstName = subject;
      const repoKey = repoKeyOf(project);
      const baseRef = this.#store.wantedBase(threadId);
      // With no base chosen the copy is of what the project folder shows, its work in progress too.
      const followsFolder = baseRef === null && project.settings.baseBranch === null;
      const onStep = (step: WorkspaceStep): void => {
        const current = this.#store.workspace(threadId);
        if (current === null || current.state !== 'preparing' || current.step === step) return;
        timings[`${step}At`] = since();
        this.#save({ ...current, step });
      };
      // With no setup script to wait for, the thread takes its worktree before git makes
      // its branch: the tool starts at once, and the thread is ready when the branch is made.
      const early = !project.settings.setupScript?.trim();
      let branching: SpareWorktree | null = null;
      let folderNow: Awaited<ReturnType<typeof git.folderChanges>> = null;
      for (let attempt = 0; created === null; attempt++) {
        // Read now, not when the screen opened: the person may have committed since. One
        // call of git says what the folder is on and what is not committed there.
        folderNow = followsFolder
          ? await git.folderChanges(project.path, signal).catch(() => null)
          : null;
        const head: FolderHead | null =
          folderNow === null || folderNow.head === null
            ? null
            : { head: folderNow.head, branch: folderNow.branch };
        timings.folderMs = since();
        const taken = await this.#spares.take(project, baseRef, signal, onStep, head);
        // The branch's later name has the repository's next turn, ahead of the next spare:
        // the branch settles within seconds, before anyone acts on it.
        if (nameTurn === null) {
          const turn = Promise.withResolvers<void>();
          nameTurn = turn.resolve;
          void this.#inRepo(repoKey, () => turn.promise);
        }
        spare = taken.spare;
        timings.spareReady = taken.ready;
        timings.spareMs = since();
        try {
          const claimed = spare;
          firstName = named === '' ? subject : named;
          const claim = {
            spare: claimed,
            operationId: preparation.operationId,
            text: firstName,
            threadId,
          };
          const now = early ? git.takeSpare(claim) : null;
          if (now !== null) branching = claimed;
          // Not queued behind the app's work ahead of time: that steps aside for a thread.
          created = now ?? (await this.#whenFree(signal, () => git.claimSpare(claim)));
          this.#spares.taken(spare);
        } catch (error) {
          if (signal.aborted || error instanceof Cancelled) throw error;
          // A spare that cannot be used goes; one more is made for this thread, once.
          // The turn held for the name is let go first: that one is made in line.
          nameTurn?.();
          nameTurn = null;
          this.#spares.drop(spare, repoKey);
          spare = null;
          if (attempt > 0) throw error;
          this.#o.log.warn('a spare worktree could not be used', {
            code: error instanceof RpcError ? error.code : 'unknown',
          });
        }
      }
      timings.worktreeMs = since();
      if (signal.aborted) throw new Cancelled();
      const path = created.worktree.path;
      await sessions.updateThread({
        id: threadId,
        cwd: path,
        title: null,
        controls: null,
        archived: null,
        unread: null,
      });
      // Known without git: the branch is new, and a copy nothing is brought to is clean.
      this.#made.set(
        threadId,
        followsFolder && (folderNow === null || folderNow.paths.length > 0) ? 'carrying' : 'clean',
      );
      this.#save({
        ...this.#require(threadId),
        folder: path,
        repository: true,
        branch: created.branch,
        baseRef: created.baseRef,
      });
      const branch =
        branching === null
          ? created.branch
          : this.#branchLater(threadId, branching, firstName, created.branch);
      // The first turn's snapshot is of the folder once its branch stands (a base that
      // moved brings files along): it waits for the branch, the tool does not.
      if (typeof branch !== 'string') this.#chain(threadId, () => branch.then(() => undefined));
      this.#renameLater(threadId, repoKey, path, branch, naming, nameTurn ?? (() => undefined));
      nameTurn = null;
      // What is not committed in the folder comes along before the tool reads a file,
      // while git makes the branch: files copied by path, no call of git.
      let left = 0;
      if (spare !== null && folderNow !== null && folderNow.paths.length > 0) {
        const bringing = performance.now();
        try {
          const brought = await git.bringChanges(
            project.path,
            path,
            spare.head,
            signal,
            () => onStep('changes'),
            folderNow,
          );
          left = brought.left;
        } catch (error) {
          if (signal.aborted) throw new Cancelled();
          this.#o.log.warn('uncommitted work not brought', { error: errorText(error) });
        }
        timings.bringMs = Math.round(performance.now() - bringing);
      }
      if (signal.aborted) throw new Cancelled();
      if (created.setup === 'running') onStep('setup');
      if (created.setup === 'running') {
        // A setup script can run for minutes: the next copy is not held for it.
        handed();
        const waiting = performance.now();
        const started = Promise.withResolvers<'now'>();
        preparation.startNow = () => started.resolve('now');
        const aborted = new Promise<'aborted'>((resolve) => {
          signal.addEventListener('abort', () => resolve('aborted'), { once: true });
        });
        const exit = await Promise.race([git.setupEnd(path), started.promise, aborted]);
        timings.setupMs = Math.round(performance.now() - waiting);
        preparation.startNow = null;
        if (exit === 'aborted' || signal.aborted) throw new Cancelled();
        if (this.#stopped) return;
        if (exit !== 'now' && exit !== undefined && exit !== 0) {
          const strings = codeHostStrings[this.#o.language()];
          sessions.note(threadId, {
            level: 'warn',
            code: 'setupFailed',
            text: strings.setupFailed(exit),
            resetsAt: null,
          });
        }
      }
      if (this.#stopped) return;
      // Read again: messages written meanwhile wait behind the first one.
      const first = this.#require(threadId).pending ?? pending;
      preparation.handed = true;
      const given = { ...this.#require(threadId), step: null, failure: null };
      const ready = Promise.resolve(branch).then(() => {
        if (this.#stopped) return;
        const now = this.#store.workspace(threadId);
        // The thread may be gone by now, or its message may not have reached the tool.
        if (now?.state !== 'preparing' || now.pending !== null) return;
        this.#save({ ...now, state: 'ready' });
        this.#o.log.info('worktree ready', { threadId, ms: since() });
      });
      this.#o.log.info('worktree prepared', { ...timings, handoverMs: since() });
      if (left > 0) {
        sessions.note(threadId, {
          level: 'info',
          code: 'changesLeft',
          text: codeHostStrings[this.#o.language()].changesLeft(left),
          resetsAt: null,
        });
      }
      await this.#give(given, first, 'preparing').catch((error: unknown) => {
        refused = true;
        throw error;
      });
      handed();
      await ready;
    } catch (error) {
      if (this.#stopped) return;
      const cancelled = error instanceof Cancelled || signal.aborted;
      // A worktree that was made and then given up is brand new: nothing of the person's is in it.
      if (created !== null) await this.#discardWorktree(threadId, created.worktree.path);
      if (this.#stopped) return;
      const code = error instanceof RpcError ? error.code : 'code.failed';
      const failure: WorkspaceFailure = cancelled
        ? { code: 'code.cancelled', message: 'Stopped' }
        : { code: refused ? 'code.not_sent' : code, message: errorText(error) };
      // The screen says it in words; git's own text (paths and all) is kept here.
      if (!cancelled) {
        this.#o.log.warn('worktree not prepared', {
          threadId,
          code: failure.code,
          detail: failure.message.slice(0, 2000),
        });
      }
      const workspace = this.#store.workspace(threadId);
      if (workspace !== null) {
        this.#save({ ...workspace, state: 'failed', step: null, failure });
      }
    } finally {
      nameTurn?.();
      this.#preparing.delete(threadId);
      handed();
    }
  }

  /**
   * Makes the branch of a worktree a thread took before git made it. Resolves
   * with the branch's name (another when that one was taken meanwhile), or null
   * when it could not be made: the thread goes on, on the commit it started at.
   */
  #branchLater(
    threadId: string,
    spare: SpareWorktree,
    text: string,
    given: string,
  ): Promise<string | null> {
    const git = this.#o.git();
    return this.#whenFree(null, () =>
      git.branchSpare({ spare, operationId: null, text, threadId }),
    ).then(
      (branch) => {
        const current = this.#store.workspace(threadId);
        if (branch !== given && current !== null && current.folder === spare.path) {
          this.#save({ ...current, branch });
        }
        return branch;
      },
      (error: unknown) => {
        if (this.#stopped) return null;
        this.#o.log.warn('the branch of a worktree made ahead was not made', {
          threadId,
          error: errorText(error),
        });
        const current = this.#store.workspace(threadId);
        if (current !== null && current.folder === spare.path && current.branch === given) {
          this.#save({ ...current, branch: null });
        }
        return null;
      },
    );
  }

  /**
   * When the name a model wrote arrives, the thread's branch takes it, unless
   * it is the same, the branch went to the remote meanwhile, or the thread
   * moved on. Never fails the thread: the branch keeps the first name.
   */
  #renameLater(
    threadId: string,
    repoKey: string,
    path: string,
    made: string | Promise<string | null>,
    naming: Promise<string>,
    turn: () => void,
  ): void {
    const settled = Promise.all([naming, made]);
    const late = new Promise<null>((resolve) => {
      setTimeout(resolve, NAME_TURN_MS, null).unref();
    });
    void Promise.race([settled, late]).then(async (intime) => {
      try {
        // Inside the turn held for it: straight to git.
        if (intime !== null) await this.#rename(threadId, path, intime);
      } finally {
        turn();
      }
      if (intime !== null) return;
      void settled.then((now) => this.#inRepo(repoKey, () => this.#rename(threadId, path, now)));
    });
  }

  async #rename(
    threadId: string,
    path: string,
    [name, branch]: readonly [string, string | null],
  ): Promise<void> {
    if (this.#stopped || name.trim() === '' || branch === null) return;
    try {
      const git = this.#o.git();
      const renamed = await this.#whenFree(null, () =>
        git.renameWorktreeBranch(path, branch, name),
      );
      if (renamed === branch || this.#stopped) return;
      const current = this.#store.workspace(threadId);
      if (current === null || current.folder !== path || current.branch !== branch) return;
      this.#save({ ...current, branch: renamed });
      this.#o.log.info('branch renamed', { threadId });
    } catch (error) {
      if (!this.#stopped) this.#o.log.warn('branch not renamed', { error: errorText(error) });
    }
  }

  async #discardWorktree(threadId: string, path: string): Promise<void> {
    const git = this.#o.git();
    try {
      // The script's process holds the folder until it is gone.
      git.stopSetup(path);
      await git.setupEnd(path);
      await this.#whenFree(null, () => git.removeWorktree(path, true, 'always'));
    } catch (error) {
      if (!this.#stopped) {
        this.#o.log.warn('a discarded worktree was not removed', { error: errorText(error) });
      }
    }
    const workspace = this.#stopped ? null : this.#store.workspace(threadId);
    if (workspace === null) return;
    const project =
      workspace.projectId === null
        ? null
        : await this.#o
            .projects()
            .get(workspace.projectId)
            .catch(() => null);
    if (project !== null) {
      await this.#o
        .sessions()
        .updateThread({
          id: threadId,
          cwd: project.path,
          title: null,
          controls: null,
          archived: null,
          unread: null,
        })
        .catch(() => undefined);
    }
    if (this.#stopped) return;
    this.#store.save({ ...workspace, folder: null, branch: null, baseRef: null });
  }

  async resolveWorkspace(threadId: string, choice: 'root' | 'worktree'): Promise<ThreadWorkspace> {
    const workspace = this.#require(threadId);
    if (workspace.state !== 'failed') {
      throw new RpcError('code.not_ready', 'The workspace is not waiting for a decision', {
        state: workspace.state,
      });
    }
    if (workspace.projectId === null) throw new RpcError('code.not_found', 'No project');
    const project = await this.#o.projects().get(workspace.projectId);
    if (choice === 'worktree') {
      if (!project.git.isRepository) {
        throw new RpcError('code.not_repository', 'This project has no git repository');
      }
      const said = this.#o.sessions().items({ threadId, beforeSeq: null, limit: 1 });
      if (workspace.kind === 'worktree' && said.items.length > 0) {
        // It worked in a worktree already: that one is made again, on its own branch.
        void this.#comeBack(threadId);
        return this.#require(threadId);
      }
      const next = this.#save({
        ...workspace,
        kind: 'worktree',
        folder: null,
        branch: null,
        baseRef: null,
        state: 'preparing',
        step: 'worktree',
        failure: null,
      });
      void this.#prepare(threadId);
      return next;
    }
    await this.#o.sessions().updateThread({
      id: threadId,
      cwd: project.path,
      title: null,
      controls: null,
      archived: null,
      unread: null,
    });
    const inFolder: ThreadWorkspace = {
      ...workspace,
      kind: 'root',
      folder: project.path,
      repository: project.git.isRepository,
      branch: null,
      baseRef: null,
      state: 'ready',
      step: null,
      failure: null,
      changes: null,
    };
    return this.#give(inFolder, workspace.pending);
  }

  // ------------------------------------------- a folder that is made again

  /**
   * The thread's worktree is not there any more, and that stops nothing: the thread rests with no
   * folder until its next message, which makes it again (`#folderReady`) on `branch`; null: its
   * branch went with it after a merge, so the next one starts from the project's base.
   */
  #rest(workspace: ThreadWorkspace, branch: string | null = workspace.branch): ThreadWorkspace {
    this.#lastSnapshot.delete(workspace.threadId);
    return this.#save({
      ...workspace,
      folder: null,
      branch,
      state: 'ready',
      step: null,
      failure: null,
      changes: null,
    });
  }

  /** Whether the thread's own worktree is gone: removed by the app, or from outside it. */
  #gone(workspace: ThreadWorkspace): boolean {
    if (workspace.kind !== 'worktree' || workspace.state !== 'ready') return false;
    return workspace.folder === null || !isWorktree(workspace.folder);
  }

  /**
   * The thread's folder, there to work in: waits for what the app is doing to it (removing it,
   * undoing changes) and makes its worktree again when it is gone. True when it was made now;
   * whoever asks meanwhile gets the same answer. Rejects when it could not be made.
   */
  #folderReady(threadId: string): Promise<boolean> {
    const making = this.#making.get(threadId);
    if (making !== undefined) return making;
    const workspace = this.#store.workspace(threadId);
    if (workspace === null) return Promise.resolve(false);
    const work =
      workspace.folder === null ? undefined : this.#folderWork.get(workspace.folder.toLowerCase());
    if (work === undefined && !this.#gone(workspace)) return Promise.resolve(false);
    return this.#whileMaking(threadId, async () => {
      await work;
      const now = this.#store.workspace(threadId);
      if (this.#stopped || now === null || !this.#gone(now)) return false;
      await this.#makeFolder(now, null);
      return true;
    });
  }

  #whileMaking(threadId: string, work: () => Promise<boolean>): Promise<boolean> {
    const made = work().finally(() => {
      if (this.#making.get(threadId) === made) this.#making.delete(threadId);
    });
    this.#making.set(threadId, made);
    return made;
  }

  /**
   * Makes a thread's worktree again (`GitService.remakeWorktree`: on its own branch while that
   * exists, else on a new one from the project's base) and ties the thread to it. Never the
   * project's own folder: when it cannot be made the thread says so and the person chooses.
   * `preparation`: asked for by a press, outside a turn, and shown as a copy being made.
   */
  async #makeFolder(workspace: ThreadWorkspace, preparation: Preparation | null): Promise<void> {
    const { threadId } = workspace;
    const git = this.#o.git();
    const sessions = this.#o.sessions();
    const onStep = (step: WorkspaceStep): void => {
      const current = this.#store.workspace(threadId);
      if (current !== null && current.step !== step) this.#save({ ...current, step });
    };
    this.#save({
      ...workspace,
      folder: null,
      state: preparation === null ? 'ready' : 'preparing',
      step: 'worktree',
      failure: null,
      changes: null,
    });
    try {
      const thread = sessions.thread({ id: threadId });
      if (thread === null || workspace.projectId === null) {
        throw new RpcError('code.not_found', 'No project');
      }
      const project = await this.#o.projects().get(workspace.projectId);
      if (!project.exists) {
        throw new RpcError('code.not_found', 'The project folder no longer exists', {
          path: project.path,
        });
      }
      const base = this.#store.wantedBase(threadId);
      const made = await this.#inRepo(repoKeyOf(project), () =>
        this.#whenFree(preparation?.controller.signal ?? null, () =>
          git.remakeWorktree({
            folder: project.path,
            operationId: preparation?.operationId ?? null,
            path: workspace.folder ?? thread.cwd,
            branch: workspace.branch,
            baseRef: workspace.baseRef,
            // A commit several tools were cut at is where they began, not where the project is.
            newBase: base !== null && /^[0-9a-f]{40,64}$/i.test(base) ? null : base,
            text: thread.title,
            threadId,
            onStep,
          }),
        ),
      );
      if (this.#stopped) return;
      if (this.#store.workspace(threadId) === null) {
        // The thread was deleted meanwhile: the worktree just made for it, which nobody has
        // worked in, goes. One that was there already is another thread's.
        if (made.made && !this.#inUse(made.path)) {
          const branch = made.own ? 'never' : 'ifMerged';
          await this.#whenFree(null, () => git.removeWorktree(made.path, true, branch));
        }
        return;
      }
      if (made.path !== thread.cwd) {
        await sessions.updateThread({
          id: threadId,
          cwd: made.path,
          title: null,
          controls: null,
          archived: null,
          unread: null,
        });
      }
      this.#lastSnapshot.delete(threadId);
      this.#save({
        ...this.#require(threadId),
        folder: made.path,
        repository: true,
        branch: made.branch,
        baseRef: made.baseRef,
        step: made.setup === 'running' ? 'setup' : null,
      });
      if (!made.own && made.branch !== null) {
        this.#news.set(
          threadId,
          `(From the app: the folder of this conversation was removed and is made again, on a new branch ${made.branch}${made.baseRef === null ? '' : ` from ${made.baseRef}`}. Earlier changes are in it only where they were merged there.)`,
        );
      }
      this.#o.log.info('worktree made again', { threadId, own: made.own, made: made.made });
      if (sessions.thread({ id: threadId })?.archivedAt != null) this.#noteTidy(threadId);
    } catch (error) {
      if (this.#stopped) throw error;
      const cancelled = preparation?.controller.signal.aborted === true;
      this.#o.log.warn('worktree not made again', { threadId, error: errorText(error) });
      const current = this.#store.workspace(threadId);
      if (current !== null) {
        this.#save({
          ...current,
          state: 'failed',
          step: null,
          failure: cancelled
            ? { code: 'code.cancelled', message: 'Stopped' }
            : {
                code: error instanceof RpcError ? error.code : 'code.failed',
                message: errorText(error),
              },
        });
      }
      throw error;
    }
  }

  /** The person asked for the thread's worktree again: made now, and what they wrote meanwhile goes. */
  async #comeBack(threadId: string): Promise<void> {
    const preparation: Preparation = {
      controller: new AbortController(),
      operationId: randomUUID(),
      startNow: null,
      handed: false,
    };
    this.#preparing.set(threadId, preparation);
    const { signal } = preparation.controller;
    try {
      const made = this.#whileMaking(threadId, async () => {
        await this.#makeFolder(this.#require(threadId), preparation);
        return true;
      });
      await made;
      const folder = this.#store.workspace(threadId)?.folder ?? null;
      if (folder !== null) {
        const started = Promise.withResolvers<'now'>();
        preparation.startNow = () => started.resolve('now');
        signal.addEventListener('abort', () => {
          this.#o.git().stopSetup(folder);
          started.resolve('now');
        });
        const exit = await Promise.race([this.#o.git().setupEnd(folder), started.promise]);
        if (exit !== 'now') this.#setupEnded(threadId, exit);
      }
      const current = this.#store.workspace(threadId);
      if (this.#stopped || current === null) return;
      await this.#give({ ...current, state: 'ready', step: null }, current.pending);
    } catch (error) {
      // Making it says its own failure in the thread; this is a message that did not go.
      if (!this.#stopped) {
        this.#o.log.warn('a thread did not come back', { threadId, error: errorText(error) });
      }
    } finally {
      this.#preparing.delete(threadId);
    }
  }

  /** A setup script that failed leaves a line in the thread. `undefined`: none was running. */
  #setupEnded(threadId: string, exit: number | null | undefined): void {
    if (this.#stopped || exit === undefined || exit === 0) return;
    this.#o.sessions().note(threadId, {
      level: 'warn',
      code: 'setupFailed',
      text: codeHostStrings[this.#o.language()].setupFailed(exit),
      resetsAt: null,
    });
  }

  /**
   * Before a message reaches the thread's tool, whoever sent it: the folder it works in is there
   * (made again when it is gone), and the tool hears which files the person put back since its
   * last message.
   */
  async beforeMessage(thread: Thread): Promise<MessageBefore | null> {
    const threadId = thread.id;
    const workspace = this.#store.workspace(threadId);
    if (workspace === null) return null;
    const refused = new Error(codeHostStrings[this.#o.language()].folderNotMade);
    // Its worktree could not be made and the person has not chosen yet: nothing starts elsewhere.
    if (workspace.kind === 'worktree' && workspace.state === 'failed') throw refused;
    const made = await this.#folderReady(threadId).catch(() => {
      throw refused;
    });
    const folder = this.#store.workspace(threadId)?.folder ?? null;
    if (made && folder !== null) {
      const exit = await this.#o.git().setupEnd(folder);
      const current = this.#store.workspace(threadId);
      if (current !== null && current.step !== null) this.#save({ ...current, step: null });
      this.#setupEnded(threadId, exit);
    }
    const untold = this.#o.undos.untold(threadId);
    const news = this.#news.get(threadId) ?? null;
    const undone = untold.length === 0 ? null : undoNote(untold, this.#o.undos.ofThread(threadId));
    const notes = [news, undone].filter((note) => note !== null);
    if (!made && untold.length === 0 && notes.length === 0) return null;
    return {
      note: notes.length === 0 ? null : notes.join('\n\n'),
      folderMade: made,
      taken: () => {
        if (this.#stopped) return;
        this.#o.undos.told(untold.map((record) => record.id));
        if (this.#news.get(threadId) === news) this.#news.delete(threadId);
      },
    };
  }

  /**
   * Removes a thread's own worktree as the cleanup policy says, which takes it only when nothing
   * would be lost: no uncommitted file, no commit held nowhere else (`GitService.cleanupWorktree`).
   * `stay`: whether the thread keeps it after all, asked again right before git is. `inUse`:
   * something still works there, and nothing was touched.
   */
  async #letGo(
    threadId: string,
    mergedHead: string | null,
    stay: () => boolean,
  ): Promise<'gone' | 'kept' | 'inUse'> {
    const folder = this.#store.workspace(threadId)?.folder ?? null;
    if (folder === null) return 'kept';
    await this.#chains.get(threadId);
    if (this.#stopped || stay()) return 'kept';
    return this.#alone(folder, async () => {
      if (this.#stopped || stay()) return 'kept';
      // An idle tool stands in the folder, and the system removes no folder a process stands in:
      // it leaves first. The thread's next message opens it again.
      for (const other of this.#store.workspaces()) {
        if (other.folder?.toLowerCase() !== folder.toLowerCase()) continue;
        this.#o.sessions().restartSession(other.threadId);
      }
      const result = await this.#whenFree(null, () =>
        this.#o.git().cleanupWorktree(folder, mergedHead),
      );
      if (result.reason === 'inUse') return 'inUse';
      if (this.#stopped || (!result.removed && result.reason !== 'missing')) return 'kept';
      const current = this.#store.workspace(threadId);
      if (current !== null) {
        const merged = mergedHead !== null && result.branchDeleted;
        // The tool may have moved to a branch of its own there: that one is the thread's.
        this.#rest(current, merged ? null : (result.branch ?? current.branch));
      }
      return result.removed ? 'gone' : 'kept';
    });
  }

  /** See `CodeTurns.leaveWorktree`. A thread at work, or one that shares its folder, keeps it. */
  async leaveWorktree(threadId: string, mergedHead: string): Promise<boolean> {
    const stay = (): boolean => {
      const workspace = this.#store.workspace(threadId);
      if (workspace === null || workspace.kind !== 'worktree' || workspace.state !== 'ready') {
        return true;
      }
      const state = this.#o.sessions().thread({ id: threadId })?.state;
      return (
        state === 'running' || state === 'waiting' || this.#sharers(workspace, new Set()).length > 0
      );
    };
    for (const wait of [...(this.#o.removalWaits ?? LEAVING_WAITS), null]) {
      const done = await this.#letGo(threadId, mergedHead, stay);
      if (done !== 'inUse') return done === 'gone';
      if (wait === null) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return false;
  }

  // ------------------------------------------------- copies that are no thread's

  /** See `CodeTurns.makeCopy`. The steps of `#prepare`, with nobody's message to hand over. */
  async makeCopy(params: {
    readonly projectId: string;
    readonly ownerId: string;
    readonly name: string;
    readonly signal: AbortSignal;
  }): Promise<ProjectCopy> {
    const { signal } = params;
    const projects = this.#o.projects();
    await projects.whenDetected(params.projectId);
    const project = await projects.get(params.projectId);
    if (!project.exists) {
      throw new RpcError('code.folder_missing', 'The project folder no longer exists', {
        path: project.path,
      });
    }
    if (!project.git.isRepository) {
      throw new RpcError('code.not_repository', 'This project has no git repository');
    }
    const git = this.#o.git();
    for (let attempt = 0; ; attempt++) {
      // Read now: with no base chosen the copy is of what the project folder shows.
      const now =
        project.settings.baseBranch === null
          ? await git.folderChanges(project.path, signal).catch(() => null)
          : null;
      const head =
        now === null || now.head === null ? null : { head: now.head, branch: now.branch };
      const { spare } = await this.#spares.take(project, null, signal, () => undefined, head);
      let made: CreateWorktreeResult;
      try {
        made = await this.#whenFree(signal, () =>
          git.claimSpare({
            spare,
            operationId: null,
            text: params.name,
            threadId: params.ownerId,
          }),
        );
        this.#spares.taken(spare);
      } catch (error) {
        // One that cannot be used goes; one more is made, once.
        this.#spares.drop(spare, repoKeyOf(project));
        if (signal.aborted || attempt > 0) throw error;
        continue;
      }
      const folder = made.worktree.path;
      if (now !== null && now.paths.length > 0) {
        await git
          .bringChanges(project.path, folder, spare.head, signal, undefined, now)
          .catch((error: unknown) => {
            this.#o.log.warn('uncommitted work not brought', { error: errorText(error) });
          });
      }
      if (made.setup === 'running') await this.#setupIn(folder, signal);
      if (signal.aborted) {
        // Brand new, and nobody has worked in it.
        git.stopSetup(folder);
        await git.setupEnd(folder);
        await this.#whenFree(null, () => git.removeWorktree(folder, true, 'always')).catch(
          (error: unknown) => {
            this.#o.log.warn('a discarded worktree was not removed', { error: errorText(error) });
          },
        );
        throw new RpcError('code.cancelled', 'Stopped');
      }
      return { folder, branch: made.branch, baseRef: made.baseRef };
    }
  }

  /** Waits for the setup script in a folder, or until it is no longer wanted. */
  async #setupIn(folder: string, signal: AbortSignal | null): Promise<void> {
    const ended = this.#o.git().setupEnd(folder);
    if (signal === null) {
      await ended;
      return;
    }
    await Promise.race([
      ended,
      new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      }),
    ]);
  }

  /** See `CodeTurns.remakeCopy`. */
  async remakeCopy(
    params: ProjectCopy & {
      readonly projectId: string;
      readonly ownerId: string;
      readonly name: string;
    },
  ): Promise<ProjectCopy> {
    const project = await this.#o.projects().get(params.projectId);
    if (!project.exists) {
      throw new RpcError('code.folder_missing', 'The project folder no longer exists', {
        path: project.path,
      });
    }
    const made = await this.#inRepo(repoKeyOf(project), () =>
      this.#whenFree(null, () =>
        this.#o.git().remakeWorktree({
          folder: project.path,
          operationId: null,
          path: params.folder,
          branch: params.branch,
          baseRef: params.baseRef,
          newBase: null,
          text: params.name,
          threadId: params.ownerId,
        }),
      ),
    );
    if (made.setup === 'running') await this.#setupIn(made.path, null);
    return { folder: made.path, branch: made.branch, baseRef: made.baseRef };
  }

  /** See `CodeTurns.dropCopy`. */
  async dropCopy(folder: string): Promise<string | null> {
    if (this.#inUse(folder)) return folder;
    for (const wait of [...(this.#o.removalWaits ?? LEAVING_WAITS), null]) {
      const result = await this.#alone(folder, () =>
        this.#whenFree(null, () => this.#o.git().cleanupWorktree(folder, null, true)),
      );
      if (result.removed || result.reason === 'missing') return null;
      // What just left the folder still holds it for a moment.
      if (result.reason !== 'inUse' || wait === null) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return folder;
  }

  /** See `CodeTurns.adopt`. */
  async adopt(params: {
    readonly projectId: string;
    readonly providerId: string;
    readonly conversation: string;
    readonly title: string | null;
    readonly copy: ProjectCopy | null;
  }): Promise<StartedThread> {
    const sessions = this.#o.sessions();
    const project = await this.#o.projects().get(params.projectId);
    const { copy } = params;
    const cwd = copy?.folder ?? project.path;
    if (!existsSync(cwd)) {
      throw new RpcError('code.folder_missing', 'The folder no longer exists', { path: cwd });
    }
    const thread = await sessions.createThread({
      scope: { kind: 'project', projectId: project.id },
      cwd,
      providerId: params.providerId,
      controls: {},
      title: params.title,
      instructions: null,
      quiet: true,
      providerSessionId: params.conversation,
    });
    const workspace: ThreadWorkspace = {
      threadId: thread.id,
      projectId: project.id,
      kind: copy === null ? 'root' : 'worktree',
      folder: cwd,
      repository: project.git.isRepository,
      branch: copy?.branch ?? null,
      baseRef: copy?.baseRef ?? null,
      state: 'ready',
      step: null,
      failure: null,
      pending: null,
      pinned: false,
      changes: null,
      activeAt: this.#now(),
    };
    this.#store.insert(workspace, null, this.#now());
    this.#o.emit('workspaceChanged', workspace);
    sessions.announce(thread.id);
    if (copy !== null) void this.#readChanges(thread.id).catch(() => undefined);
    return { thread: sessions.thread({ id: thread.id }) ?? thread, workspace };
  }

  // ------------------------------------------------------- spare worktrees

  /**
   * The window shows a new thread of this project set to start in a new
   * worktree from `baseRef`: one is made ahead, so the first message does not
   * wait for it. Nothing when the project has no repository.
   */
  async prepareSpare(projectId: string, baseRef: string | null): Promise<void> {
    const projects = this.#o.projects();
    await projects.whenDetected(projectId);
    // A thread of the project is between Send and its tool: it reads the folder first,
    // alone, and this copy is for the thread after it.
    await Promise.all([...(this.#starting.get(projectId) ?? [])]);
    if (this.#stopped) return;
    const project = await projects.get(projectId);
    const head =
      baseRef === null && project.settings.baseBranch === null && project.git.isRepository
        ? await this.#o
            .git()
            .folderHead(project.path)
            .catch(() => null)
        : null;
    if (this.#stopped) return;
    this.#spares.prepare(project, baseRef, head);
  }

  /** The project's next thread will not start in a new worktree: its spare goes. */
  releaseSpare(projectId: string): void {
    this.#spares.release(projectId);
  }

  stopPreparation(threadId: string, startNow: boolean): void {
    const preparation = this.#preparing.get(threadId);
    if (preparation === undefined) return;
    if (startNow) {
      preparation.startNow?.();
      return;
    }
    if (preparation.handed) {
      void this.#o
        .sessions()
        .interrupt({ threadId })
        .catch(() => undefined);
      return;
    }
    preparation.controller.abort();
    this.#o.git().cancel(preparation.operationId);
  }

  pin(threadId: string, pinned: boolean): ThreadWorkspace {
    return this.#save({ ...this.#require(threadId), pinned });
  }

  async forkThread(threadId: string): Promise<StartedThread> {
    const source = this.#require(threadId);
    if (source.state !== 'ready') {
      throw new RpcError('code.not_ready', 'The thread has not started yet', {
        state: source.state,
      });
    }
    const thread = await this.#o.sessions().forkThread({ id: threadId });
    const workspace: ThreadWorkspace = {
      ...source,
      threadId: thread.id,
      pending: null,
      pinned: false,
      // The folder is now shared: its changes belong to neither thread alone.
      changes: null,
      activeAt: this.#now(),
    };
    this.#store.insert(workspace, this.#store.wantedBase(threadId), this.#now());
    this.#o.emit('workspaceChanged', workspace);
    if (source.changes !== null) this.#save({ ...source, changes: null });
    return { thread, workspace };
  }

  // ---------------------------------------------------- archive and delete

  /** Other threads that are not archived and work in the same folder. */
  #sharers(workspace: ThreadWorkspace, except: ReadonlySet<string>): ThreadWorkspace[] {
    const folder = workspace.folder;
    if (folder === null) return [];
    const sessions = this.#o.sessions();
    return this.#store.workspaces().filter((other) => {
      if (other.threadId === workspace.threadId || except.has(other.threadId)) return false;
      if (other.folder === null || other.folder.toLowerCase() !== folder.toLowerCase()) {
        return false;
      }
      const thread = sessions.thread({ id: other.threadId });
      return thread !== null && thread.archivedAt === null;
    });
  }

  /**
   * Archives or restores threads. Every one of them is archived before anything else is
   * done, so the list answers at once; stopping a turn and the worktree's cleanup follow
   * behind (`removals.ts`).
   */
  async archive(threadIds: readonly string[], archived: boolean): Promise<void> {
    const sessions = this.#o.sessions();
    let tidying = false;
    for (const threadId of threadIds) {
      const thread = sessions.thread({ id: threadId });
      if (thread === null) continue;
      const busy = thread.state !== 'idle' && thread.state !== 'failed';
      if (archived) this.stopPreparation(threadId, false);
      await sessions.updateThread({
        id: threadId,
        archived,
        title: null,
        controls: null,
        cwd: null,
        unread: archived ? false : null,
      });
      if (archived && busy) void sessions.interrupt({ threadId }).catch(() => undefined);
      const workspace = this.#store.workspace(threadId);
      if (workspace === null) continue;
      if (archived) {
        if (this.#noteTidy(threadId, false)) tidying = true;
      } else {
        // Back before its worktree was looked at: it keeps it.
        this.#removals.keep(threadId);
        if (this.#gone(workspace)) this.#rest(workspace);
        else if (workspace.folder !== null && !existsSync(workspace.folder)) {
          this.#missing(workspace);
        }
      }
    }
    if (tidying) this.#removals.run();
  }

  /** Writes down that an archived thread's worktree is to be looked at. False: it has none. */
  #noteTidy(threadId: string, run = true): boolean {
    const workspace = this.#store.workspace(threadId);
    if (workspace === null || workspace.kind !== 'worktree' || workspace.folder === null) {
      return false;
    }
    this.#removals.note({
      threadId,
      mode: 'tidy',
      kind: workspace.kind,
      folder: workspace.folder,
      repository: workspace.repository,
      dropFolder: true,
    });
    if (run) this.#removals.run();
    return true;
  }

  /** A turn that ended because its thread was archived marks nothing unread. */
  #quiet(threadId: string): void {
    queueMicrotask(() => {
      if (this.#stopped) return;
      const sessions = this.#o.sessions();
      const thread = sessions.thread({ id: threadId });
      if (thread === null || thread.archivedAt === null || !thread.unread) return;
      void sessions
        .updateThread({
          id: threadId,
          archived: null,
          title: null,
          controls: null,
          cwd: null,
          unread: false,
        })
        .catch(() => undefined);
    });
  }

  /** The folder of a thread that works in no worktree of its own is gone: the person chooses. */
  #missing(workspace: ThreadWorkspace): void {
    if (workspace.folder === null) return;
    this.#save({
      ...workspace,
      state: 'failed',
      step: null,
      changes: null,
      failure: { code: 'code.folder_missing', message: workspace.folder },
    });
  }

  /**
   * The cleanup policy of the git domain for an archived thread: its worktree goes only when
   * nothing would be lost. `later`: its turn is still being stopped.
   */
  async #tidy(threadId: string): Promise<'done' | 'later'> {
    const sessions = this.#o.sessions();
    const archived = (): boolean => sessions.thread({ id: threadId })?.archivedAt != null;
    const workspace = this.#store.workspace(threadId);
    if (workspace === null || !archived()) return 'done';
    if (workspace.kind !== 'worktree' || workspace.folder === null) return 'done';
    if (this.#sharers(workspace, new Set()).length > 0) return 'done';
    const state = sessions.thread({ id: threadId })?.state;
    if (state === 'running' || state === 'waiting') return 'later';
    const done = await this.#letGo(threadId, null, () => {
      const now = this.#store.workspace(threadId);
      return now === null || !archived() || this.#sharers(now, new Set()).length > 0;
    });
    return done === 'inUse' ? 'later' : 'done';
  }

  /** Whether a thread that is not archived works in the folder now. */
  #inUse(folder: string): boolean {
    const sessions = this.#o.sessions();
    return this.#store.workspaces().some((other) => {
      if (other.folder === null || other.folder.toLowerCase() !== folder.toLowerCase()) {
        return false;
      }
      const thread = sessions.thread({ id: other.threadId });
      return thread !== null && thread.archivedAt === null;
    });
  }

  /**
   * How many files of a worktree are not committed. One git command: the whole status (its
   * line counts, the branch, the stash) is three, and the question waits for this.
   */
  async #uncommitted(folder: string): Promise<number> {
    const git = await this.#o.git().git();
    const text = await git.text(
      folder,
      ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--find-renames'],
      { noOptionalLocks: true },
    );
    return parsePorcelainV2(text).entries.filter((entry) => entry.kind !== 'ignored').length;
  }

  /** What deleting these threads would lose besides the conversations. Changes nothing. */
  async removalPreview(threadIds: readonly string[]): Promise<RemovalPreview[]> {
    const leaving = new Set(threadIds);
    const seen = new Set<string>();
    // Which worktrees go is settled in order; what each holds is then read side by side.
    const previews = threadIds.map((threadId) => {
      const workspace = this.#store.workspace(threadId);
      const folder = workspace?.folder ?? null;
      const own =
        workspace !== null &&
        workspace.kind === 'worktree' &&
        folder !== null &&
        !seen.has(folder.toLowerCase()) &&
        existsSync(folder) &&
        this.#sharers(workspace, leaving).length === 0;
      if (!own || folder === null) return { threadId, worktree: null };
      seen.add(folder.toLowerCase());
      return { threadId, worktree: { path: folder, branch: workspace.branch, uncommitted: 0 } };
    });
    const counted = new Array<RemovalPreview>(previews.length);
    let next = 0;
    const count = async (): Promise<void> => {
      for (let at = next++; at < previews.length; at = next++) {
        const preview = previews[at];
        if (preview === undefined) continue;
        const worktree = preview.worktree;
        if (worktree === null) {
          counted[at] = preview;
          continue;
        }
        // A folder git cannot read is not an empty one: the question says it does not know.
        const uncommitted = await this.#uncommitted(worktree.path).catch(() => null);
        counted[at] = { threadId: preview.threadId, worktree: { ...worktree, uncommitted } };
      }
    };
    await Promise.all(Array.from({ length: Math.min(PREVIEW_AT_ONCE, previews.length) }, count));
    return counted;
  }

  /** Writes down what each of these threads leaves to do on disk. Nothing is touched yet. */
  #noteRemovals(threadIds: readonly string[]): void {
    const leaving = new Set(threadIds);
    const seen = new Set<string>();
    for (const threadId of threadIds) {
      const workspace = this.#store.workspace(threadId);
      const folder = workspace?.folder ?? null;
      // The thread's own folder goes with it, once, and only when nobody else works there.
      const own =
        workspace !== null &&
        workspace.kind !== 'root' &&
        folder !== null &&
        !seen.has(folder.toLowerCase()) &&
        this.#sharers(workspace, leaving).length === 0;
      if (own && folder !== null) seen.add(folder.toLowerCase());
      const entry: RemovalEntry = {
        threadId,
        mode: 'delete',
        kind: workspace?.kind ?? null,
        folder,
        repository: workspace?.repository ?? false,
        dropFolder: own,
      };
      this.#removals.note(entry);
    }
  }

  /** Takes a thread out of every list: its session ends, its rows go. Its folder is not touched. */
  async #dropThread(threadId: string): Promise<void> {
    this.stopPreparation(threadId, false);
    await this.#o.sessions().removeThread({ id: threadId });
    this.#release(threadId);
    this.#forget(threadId);
  }

  /**
   * Deletes threads. What they leave on disk is written down, then the threads leave every
   * list, and this answers; the folders are deleted behind (`removals.ts`), and at the next
   * start when the app stops before that.
   */
  async remove(threadIds: readonly string[]): Promise<void> {
    this.#noteRemovals(threadIds);
    for (const threadId of threadIds) await this.#dropThread(threadId);
    this.#removals.run();
  }

  /** Forgets a project and deletes every thread of it. The project's own folder is never touched. */
  async removeProject(projectId: string): Promise<void> {
    const sessions = this.#o.sessions();
    const ids = new Set<string>();
    for (const workspace of this.#store.workspaces()) {
      if (workspace.projectId === projectId) ids.add(workspace.threadId);
    }
    for (const archived of [false, true]) {
      const scope = { kind: 'project', projectId } as const;
      for (const thread of sessions.threads({ scope, archived })) ids.add(thread.id);
    }
    const threadIds = [...ids];
    this.#noteRemovals(threadIds);
    try {
      this.#o.projects().remove(projectId);
    } catch (error) {
      // Gone already: what is left of its threads still goes. Anything else: nothing goes.
      if (!(error instanceof RpcError) || error.code !== 'projects.not_found') {
        this.#removals.forget(threadIds);
        throw error;
      }
    }
    for (const threadId of threadIds) await this.#dropThread(threadId);
    this.#removals.run();
  }

  /** The folders that could not be deleted and were not told yet; each comes back once. */
  removalFailures(): RemovalFailure[] {
    return this.#removals.takeFailures();
  }

  /** For tests: resolves once nothing is being deleted behind. */
  removalsIdle(): Promise<void> {
    return this.#removals.idle();
  }

  #forget(threadId: string): void {
    this.#lastSnapshot.delete(threadId);
    this.#news.delete(threadId);
    this.#made.delete(threadId);
    if (this.#store.workspace(threadId) === null) return;
    this.#store.remove(threadId);
    this.#o.undos.removeThread(threadId);
    this.#o.emit('workspaceRemoved', { threadId });
  }

  // ------------------------------------------------ several tools at once

  #requireGroups(): Groups {
    if (this.#groups === null) throw new RpcError('code.not_found', 'Groups are not kept here');
    return this.#groups;
  }

  startGroup(params: StartGroupParams): Promise<RunGroup> {
    return this.#requireGroups().startGroup(params);
  }

  groups(): readonly RunGroup[] {
    return this.#groups?.list() ?? [];
  }

  groupResults(groupId: string): Promise<RunResult[]> {
    return this.#requireGroups().results(groupId);
  }

  discardPreview(groupId: string, keep: readonly string[]): Promise<DiscardPreview[]> {
    return this.#requireGroups().discardPreview(groupId, keep);
  }

  keepRuns(groupId: string, keep: readonly string[]): Promise<void> {
    return this.#requireGroups().keep(groupId, keep);
  }

  /**
   * A run the person did not keep: stopped, archived, and its worktree and
   * branch deleted whatever they hold (the person was told what is lost). A
   * worktree another thread still works in (a fork) stays.
   */
  async #discardRun(threadId: string): Promise<void> {
    const sessions = this.#o.sessions();
    const thread = sessions.thread({ id: threadId });
    if (thread === null) return;
    this.stopPreparation(threadId, false);
    if (thread.state !== 'idle' && thread.state !== 'failed') {
      await sessions.interrupt({ threadId }).catch(() => undefined);
    }
    if (thread.archivedAt === null) {
      await sessions.updateThread({
        id: threadId,
        archived: true,
        title: null,
        controls: null,
        cwd: null,
        unread: false,
      });
    }
    // Nothing works in the folder any more: its turn's hold goes, its last snapshot settles.
    this.#release(threadId);
    await this.#chains.get(threadId);
    const workspace = this.#store.workspace(threadId);
    if (workspace === null || workspace.kind !== 'worktree' || workspace.folder === null) return;
    if (this.#sharers(workspace, new Set([threadId])).length > 0) return;
    const folder = workspace.folder;
    if (existsSync(folder)) {
      await this.#whenFree(null, () => this.#o.git().removeWorktree(folder, true, 'always'));
    }
    const current = this.#store.workspace(threadId);
    if (current !== null && current.changes !== null) this.#save({ ...current, changes: null });
  }

  // ------------------------------------------------------------ snapshots

  #onSessions(event: SessionsEvent): void {
    if (this.#stopped) return;
    if (event.type === 'itemsChanged') {
      for (const op of event.ops) {
        if (op.op === 'add' && op.item.kind === 'user' && op.item.turnId !== null) {
          this.#touch(event.threadId);
          this.#unarchive(event.threadId);
          this.#openTurn(event.threadId, op.item.turnId);
        }
      }
    } else if (event.type === 'turnEnded') {
      this.#touch(event.outcome.threadId);
      if (event.outcome.turnId !== null) {
        this.#closeTurn(event.outcome.threadId, event.outcome.turnId);
      }
      this.#quiet(event.outcome.threadId);
    } else if (event.type === 'threadRemoved') {
      this.#release(event.threadId);
      this.#forget(event.threadId);
    }
  }

  /** The thread was worked in just now. */
  #touch(threadId: string): void {
    const workspace = this.#store.workspace(threadId);
    if (workspace !== null) this.#save({ ...workspace, activeAt: this.#now() });
  }

  #release(threadId: string): void {
    this.#holds.get(threadId)?.();
    this.#holds.delete(threadId);
  }

  /** Queues `work` after the thread's earlier snapshots. Failures are logged, never thrown. */
  #chain(threadId: string, work: () => Promise<void>): void {
    const before = this.#chains.get(threadId) ?? Promise.resolve();
    const next = before.then(work).catch((error: unknown) => {
      if (!this.#stopped) {
        this.#o.log.warn('turn snapshot failed', { threadId, error: errorText(error) });
      }
    });
    this.#chains.set(threadId, next);
    void next.then(() => {
      if (this.#chains.get(threadId) === next) this.#chains.delete(threadId);
    });
  }

  #snapshotFolder(threadId: string): string | null {
    const workspace = this.#store.workspace(threadId);
    if (workspace === null || !workspace.repository || workspace.folder === null) return null;
    return workspace.folder;
  }

  /** While a thread's turn works, nothing else of the app may switch branches under it. */
  #hold(threadId: string, folder: string): void {
    this.#release(threadId);
    this.#holds.set(threadId, this.#o.git().holdFolder(folder, `thread:${threadId}`));
  }

  /**
   * A message in an archived thread brings it back: it would work out of sight, and its worktree
   * would go as soon as it rested, under whoever went on in it.
   */
  #unarchive(threadId: string): void {
    if (this.#store.workspace(threadId) === null) return;
    const sessions = this.#o.sessions();
    if (sessions.thread({ id: threadId })?.archivedAt == null) return;
    this.#removals.keep(threadId);
    void sessions
      .updateThread({
        id: threadId,
        archived: false,
        title: null,
        controls: null,
        cwd: null,
        unread: null,
      })
      .catch((error: unknown) => {
        this.#o.log.warn('a thread stayed archived', { threadId, error: errorText(error) });
      });
  }

  #openTurn(threadId: string, turnId: string): void {
    const workspace = this.#store.workspace(threadId);
    if (workspace === null || !workspace.repository || this.#store.turn(turnId) !== null) return;
    if (workspace.folder !== null && !this.#holds.has(threadId)) {
      this.#hold(threadId, workspace.folder);
    }
    // The tool waits for the same (`beforeMessage`): the snapshot is of the folder it starts in.
    const ready = this.#folderReady(threadId);
    ready.catch(() => undefined);
    const startedAt = this.#now();
    this.#chain(threadId, async () => {
      const made = await ready;
      const folder = this.#snapshotFolder(threadId);
      if (this.#stopped || folder === null || this.#store.turn(turnId) !== null) return;
      if (made) {
        const state = this.#o.sessions().thread({ id: threadId })?.state;
        if (state === 'running' || state === 'waiting') this.#hold(threadId, folder);
      }
      const recent = this.#lastSnapshot.get(threadId);
      const snapshot =
        recent !== undefined && this.#now() - recent.at < SNAPSHOT_FRESH_MS
          ? recent.snapshot
          : await this.#o.git().snapshot(folder, threadId);
      if (this.#stopped) return;
      this.#store.insertTurn(
        {
          threadId,
          turnId,
          before: snapshot.id,
          after: null,
          startedAt,
          changes: null,
          undone: null,
        },
        snapshot.root,
      );
      this.#o.emit('turnsChanged', { threadId });
    });
  }

  #closeTurn(threadId: string, turnId: string): void {
    this.#release(threadId);
    this.#chain(threadId, async () => {
      if (this.#stopped) return;
      const record = this.#store.turn(turnId);
      const folder = this.#snapshotFolder(threadId);
      if (record === null || record.after !== null || folder === null || !existsSync(folder)) {
        return;
      }
      const snapshot = await this.#o.git().snapshot(folder, threadId);
      if (this.#stopped) return;
      this.#lastSnapshot.set(threadId, { snapshot, at: this.#now() });
      // Measured once, when the turn ends: lists read the totals without another diff.
      const summary = await this.#o
        .git()
        .diff(folder, { kind: 'snapshots', from: record.before, to: snapshot.id })
        .catch(() => null);
      const totals = summary?.totals ?? null;
      if (this.#stopped) return;
      this.#store.endTurn(turnId, snapshot.id, this.#now(), totals);
      // What the turn made that is not text (a chart a script drew) shows under its answer.
      const made = madeFiles(summary?.files ?? []).map((path) => join(folder, path));
      if (made.length > 0) this.#o.sessions().addTurnMedia?.(threadId, turnId, made);
      this.#o.emit('turnsChanged', { threadId });
      this.#tell({
        type: 'closed',
        threadId,
        turnId,
        projectId: this.#store.workspace(threadId)?.projectId ?? null,
        folder,
        tree: snapshot.tree,
        files: totals?.files ?? null,
      });
      await this.#readChanges(threadId);
    });
  }

  /** The uncommitted changes of a thread's own worktree, for its row in the sidebar. */
  async #readChanges(threadId: string): Promise<void> {
    const workspace = this.#store.workspace(threadId);
    if (
      workspace === null ||
      workspace.kind !== 'worktree' ||
      workspace.state === 'failed' ||
      isBeingMade(workspace) ||
      workspace.folder === null ||
      !existsSync(workspace.folder) ||
      this.#sharers(workspace, new Set()).length > 0
    ) {
      return;
    }
    const git = this.#o.git();
    const status = await git.status(workspace.folder);
    const brought = await git.hasOnlyBrought(status);
    if (this.#stopped) return;
    const current = this.#store.workspace(threadId);
    if (current === null) return;
    const { totals } = status;
    const next = totals.files === 0 ? null : brought ? { ...totals, brought } : totals;
    if (JSON.stringify(current.changes) === JSON.stringify(next)) return;
    this.#save({ ...current, changes: next });
  }

  /** One thread's count, now: its folder changed outside a turn. A running thread waits for its turn's end. */
  async recountChanges(threadId: string): Promise<void> {
    const thread = this.#o.sessions().thread({ id: threadId });
    if (thread === null || thread.archivedAt !== null || thread.state === 'running') return;
    await this.#readChanges(threadId).catch(() => undefined);
  }

  /** The change counts of these threads (the rows on screen), read again one after another. */
  async refreshChanges(threadIds: readonly string[]): Promise<void> {
    const now = this.#now();
    if (now - this.#refreshedAt < REFRESH_EVERY_MS) return;
    this.#refreshedAt = now;
    const sessions = this.#o.sessions();
    const shown = new Set(threadIds);
    for (const workspace of this.#store.workspaces()) {
      if (this.#stopped) return;
      if (workspace.kind !== 'worktree' || !shown.has(workspace.threadId)) continue;
      const thread = sessions.thread({ id: workspace.threadId });
      if (thread === null || thread.archivedAt !== null || thread.state === 'running') continue;
      await this.#readChanges(workspace.threadId).catch(() => undefined);
    }
  }

  async turnChanges(threadId: string, turnId: string): Promise<TurnChanges | null> {
    const record = this.#store.turn(turnId);
    const folder = this.#snapshotFolder(threadId);
    if (record === null || record.threadId !== threadId || folder === null) return null;
    const summary = await this.#o
      .git()
      .diff(folder, { kind: 'snapshots', from: record.before, to: record.after });
    return { turnId, files: summary.files, totals: summary.totals };
  }

  /**
   * Puts the files a turn changed back as they were before it; with `since`,
   * the files of that turn and of every later one, each as the oldest of
   * those turns found it. Says what went back, and names the undo so it can be
   * put back itself (`putBack`).
   */
  async undoTurn(threadId: string, turnId: string, since = false): Promise<UndoResult> {
    return this.#alone(this.#undoFolder(threadId), async () => {
      const plan = await this.#undoPlan(threadId, turnId, since);
      const result = await this.#restore(threadId, plan.steps, plan.turns, null);
      if (result.undoId !== null) this.#tell({ type: 'undone', threadId, turnId, since });
      return result;
    });
  }

  /** Brings back what an undo overwrote, of the files it changed. Undone the same way. */
  async putBack(threadId: string, undoId: string): Promise<UndoResult> {
    const records = this.#o.undos.ofThread(threadId);
    const record = records.find((entry) => entry.id === undoId);
    if (record === undefined) {
      throw new RpcError('code.no_snapshot', 'There is no such undo to put back');
    }
    // Put back already (a second press on an older notice): nothing is left to do.
    if (!holds(records, undoId)) return { restored: [], removed: [], undoId: null };
    return this.#alone(this.#undoFolder(threadId), async () => {
      const step = { snapshot: record.kept, paths: record.paths };
      const result = await this.#restore(threadId, [step], record.turns, record.id);
      if (result.undoId === null && holds(this.#o.undos.ofThread(threadId), undoId)) {
        // The person brought every file back by hand: nothing moves, and the undo holds no more.
        this.#o.undos.add({
          id: randomUUID(),
          threadId,
          turns: record.turns,
          kept: record.kept,
          paths: [],
          reverses: record.id,
          at: this.#now(),
        });
        this.#o.emit('turnsChanged', { threadId });
      }
      return result;
    });
  }

  /**
   * The one way files of a thread's folder go back to an earlier state. The folder as it stands
   * is kept first (`GitService.restoreSnapshots` says exactly what is overwritten and removed)
   * and the record of it is written before the first file changes, so whatever happens after
   * can be put back.
   */
  async #restore(
    threadId: string,
    steps: readonly RestoreStep[],
    turns: readonly string[],
    reverses: string | null,
  ): Promise<UndoResult> {
    const id = randomUUID();
    const folder = this.#undoFolder(threadId);
    const result = await this.#whenFree(null, () =>
      this.#o.git().restoreSnapshots(folder, steps, threadId, {
        unstage: reverses === null,
        keeping: (kept, planned) => {
          this.#o.undos.add({
            id,
            threadId,
            turns,
            kept: kept.id,
            paths: [...planned.restored, ...planned.removed],
            reverses,
            at: this.#now(),
          });
        },
      }),
    ).finally(() => {
      this.#lastSnapshot.delete(threadId);
      if (!this.#stopped) this.#o.emit('turnsChanged', { threadId });
    });
    void this.#readChanges(threadId).catch(() => undefined);
    const { restored, removed } = result;
    return { restored, removed, undoId: result.kept === null ? null : id };
  }

  /** The folder an undo changes, when one may be made now: nobody works there. */
  #undoFolder(threadId: string): string {
    const folder = this.#snapshotFolder(threadId);
    const thread = this.#o.sessions().thread({ id: threadId });
    if (folder === null || thread === null || !existsSync(folder)) {
      throw new RpcError('code.no_snapshot', 'This turn has no snapshot to go back to');
    }
    if (thread.state === 'running' || thread.state === 'waiting') {
      throw new RpcError('code.not_ready', 'The turn is still running', { state: 'running' });
    }
    return folder;
  }

  /**
   * What `undoTurn` would put back now, without doing it: a file discarded or
   * put back by hand since the turn is not counted. A read; nothing changes.
   */
  async undoPreview(threadId: string, turnId: string, since = false): Promise<RestoreResult> {
    const plan = await this.#undoPlan(threadId, turnId, since);
    return this.#o.git().previewRestore(plan.folder, plan.steps);
  }

  /** Which files go back to which snapshot: each path once, to the oldest turn that touched it. */
  async #undoPlan(
    threadId: string,
    turnId: string,
    since: boolean,
  ): Promise<{
    readonly folder: string;
    readonly turns: readonly string[];
    readonly steps: readonly RestoreStep[];
  }> {
    const record = this.#store.turn(turnId);
    const folder = this.#undoFolder(threadId);
    if (record === null || record.threadId !== threadId) {
      throw new RpcError('code.no_snapshot', 'This turn has no snapshot to go back to');
    }
    if (record.after === null) {
      throw new RpcError('code.not_ready', 'The turn is still running', { state: 'running' });
    }
    const all = this.#store.turns(threadId);
    const from = all.findIndex((turn) => turn.turnId === turnId);
    const turns = (since ? all.slice(from) : [record]).filter((turn) => turn.after !== null);
    const git = this.#o.git();
    const taken = new Set<string>();
    const steps: RestoreStep[] = [];
    // Oldest first: a path a later turn touched again goes back to how the first one found it.
    for (const turn of turns) {
      // Measured when it ended: a turn that changed no file has none to put back.
      if (turn.changes?.files === 0) continue;
      const summary = await git.diff(folder, {
        kind: 'snapshots',
        from: turn.before,
        to: turn.after,
      });
      const paths: string[] = [];
      for (const file of summary.files) {
        for (const path of file.oldPath === null ? [file.path] : [file.path, file.oldPath]) {
          if (taken.has(path)) continue;
          taken.add(path);
          paths.push(path);
        }
      }
      if (paths.length > 0) steps.push({ snapshot: turn.before, paths });
    }
    return { folder, turns: turns.map((turn) => turn.turnId), steps };
  }

  // ------------------------------------------------- drafts and pictures

  drafts(): Record<string, unknown> {
    return this.#store.drafts();
  }

  setDraft(key: string, draft: unknown): void {
    if (draft === null || draft === undefined) {
      this.#store.setDraft(key, null, this.#now());
      return;
    }
    const json = JSON.stringify(draft);
    if (json.length > DRAFT_LIMIT) {
      throw new RpcError('invalid_params', 'The draft is too large to keep');
    }
    this.#store.setDraft(key, json, this.#now());
  }

  /** Where pasted pictures are kept; the files domain is told about it. */
  get attachmentsDir(): string {
    return join(this.#o.dataDir, 'attachments');
  }

  get scratchDir(): string {
    return join(this.#o.dataDir, 'scratch');
  }

  /**
   * Where the thread's work stands, for a new session that continues its conversation (a move
   * to another tool, a lost session): see `carry.ts`. Waits for its snapshots in flight first.
   */
  async carry(thread: Thread): Promise<CarryContext | null> {
    await this.#chains.get(thread.id);
    if (this.#stopped) return null;
    return carryOf({ store: this.#store, git: this.#o.git() }, thread);
  }

  async storeImage(name: string, data: string): Promise<{ path: string; name: string }> {
    if (data.length > Math.ceil((IMAGE_LIMIT * 4) / 3) + 4) {
      throw new RpcError('code.bad_image', 'The picture is too large', { limit: IMAGE_LIMIT });
    }
    const bytes = Buffer.from(data, 'base64');
    const extension = imageExtension(bytes);
    if (extension === null || bytes.length > IMAGE_LIMIT) {
      throw new RpcError('code.bad_image', 'This is not a picture the app can keep', {
        limit: IMAGE_LIMIT,
      });
    }
    const folder = join(this.attachmentsDir, new Date(this.#now()).toISOString().slice(0, 7));
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.${extension}`);
    await writeFile(path, bytes);
    return { path, name: cleanName(name) };
  }

  // ---------------------------------------------------------- suggestions

  async suggestions(projectId: string): Promise<Suggestion[]> {
    // A project added a moment ago is read first: what is suggested depends on its repository.
    await this.#o.projects().whenDetected(projectId);
    const project = await this.#o.projects().get(projectId);
    const sessions = this.#o.sessions();
    const threads = new Map<string, Thread>();
    for (const thread of sessions.threads({
      scope: { kind: 'project', projectId },
      archived: false,
    })) {
      threads.set(thread.id, thread);
    }
    const workspaces = this.#store
      .workspaces()
      .filter((workspace) => threads.has(workspace.threadId));
    const out: Suggestion[] = [];

    const onBranch = workspaces
      .filter(
        (workspace) =>
          workspace.branch !== null &&
          workspace.state === 'ready' &&
          workspace.folder !== null &&
          existsSync(workspace.folder),
      )
      .sort(
        (a, b) =>
          (threads.get(b.threadId)?.updatedAt ?? 0) - (threads.get(a.threadId)?.updatedAt ?? 0),
      )[0];
    if (onBranch !== undefined && onBranch.branch !== null) {
      out.push({ kind: 'continue', threadId: onBranch.threadId, branch: onBranch.branch });
    }

    const hosting = this.#o.hosting();
    if (hosting !== null) {
      try {
        const links = hosting
          .links(null)
          .filter((link) => link.state === 'watching' && threads.has(link.threadId))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 3);
        for (const link of links) {
          const summary = await hosting.summary(link.repo, link.number);
          if (summary.state === 'open' && summary.checks.state === 'failed') {
            out.push({
              kind: 'checks',
              threadId: link.threadId,
              number: summary.number,
              title: summary.title,
            });
            break;
          }
        }
      } catch {
        // Not connected, offline or rate limited: there is nothing real to suggest.
      }
    }

    if (project.exists && project.git.isRepository) {
      try {
        const status = await this.#o.git().status(project.path, true);
        if (status.totals.files > 0) out.push({ kind: 'review', files: status.totals.files });
      } catch {
        // The folder cannot be read right now.
      }
    }
    return out;
  }
}

/** Files of a turn's changes that are not text: added or changed pictures, clips, sounds, documents. */
export function madeFiles(files: readonly DiffFile[]): string[] {
  return files
    .filter((file) => file.status !== 'deleted' && mediaKindOf(file.path) !== null)
    .map((file) => file.path)
    .slice(0, 24);
}
