import { useEffect, useSyncExternalStore } from 'react';
import type { GitStatus, ShipOptions, ShipPhase, ShipPlan, ShipResult } from '../../../shared/git';
import type { PullRequestLink, PullRequestSummary } from '../../../shared/hosting';
import type { ThreadState } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { isPassing } from '../../lib/retry';
import { codeData } from '../code/state';
import { activeThread } from '../code/workbench';
import { usePlaceVisible } from '../shell/visible';
import { phasesOf, type RunnableAction } from './labels';

/**
 * What the shipping interface knows about each working folder: its status,
 * the next step, the run in progress and how the last one ended. One copy per
 * folder, shared by the header's git action and the Changes panel, kept fresh
 * by the host's events, so opening a thread shows the last known state at
 * once and corrects it when the answer arrives.
 */

/**
 * Does once more what a hook refused, once what it lacked is there. `only`: the paths it was
 * about, when others changed since (an install that touched its lock file); null: all of them.
 */
export type GoOn = (only: readonly string[] | null) => Promise<unknown>;

/** The project's dependencies being installed so that a refused act can go on (`install.ts`). */
export interface FolderInstall {
  /** `done`: they are there, and the act is about to go on. */
  readonly state: 'installing' | 'done' | 'failed';
  /** Its terminal; null before it began. */
  readonly sessionId: string | null;
}

export interface ShipRun {
  readonly operationId: string;
  readonly action: RunnableAction;
  readonly phases: readonly ShipPhase[];
  /** The phase in progress; null before the first one is announced. */
  readonly phase: ShipPhase | null;
  readonly cancelling: boolean;
  /** Null for a run the window did not start. */
  readonly again: GoOn | null;
}

export interface ShipOutcome {
  readonly result: ShipResult;
  readonly at: number;
  readonly again: GoOn | null;
}

export interface FolderState {
  readonly folder: string;
  readonly status: GitStatus | null;
  readonly plan: ShipPlan | null;
  /**
   * The code of the error that kept the plan from being read (`git.invalid_folder`…). A read that
   * got no answer in time says nothing of the folder: it is not one, and is made again.
   */
  readonly planError: string | null;
  /**
   * A worktree that was new when it was first shown here (`ThreadWorkspace.made`): its branch has
   * nothing of its own yet, known without git, so nothing waits for the plan to be drawn.
   * `untouched`: and nothing has been seen to change in it. `unread`: work in progress may be on
   * its way to it. Null: any other folder.
   */
  readonly made: 'untouched' | 'unread' | 'changed' | null;
  readonly run: ShipRun | null;
  readonly outcome: ShipOutcome | null;
  readonly install: FolderInstall | null;
}

const states = new Map<string, FolderState>();
const listeners = new Map<string, Set<() => void>>();
/** The reads about to be made, by folder: the next step alone, or the status with it. */
const refresher = new Map<string, { whole: boolean }>();
/** When the last whole read of a folder began. */
const readAt = new Map<string, number>();
const inFlight = new Map<string, Promise<void>>();
const queued = new Map<string, Promise<void>>();

export function folderKey(folder: string): string {
  return folder.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function blank(folder: string): FolderState {
  const made = madeNow(folder);
  return {
    folder,
    status: null,
    plan: null,
    planError: null,
    made,
    run: null,
    outcome: null,
    install: null,
  };
}

/** What the thread's own record says of a folder it is being given right now. */
function madeNow(folder: string): FolderState['made'] {
  const key = folderKey(folder);
  for (const workspace of codeData.get().workspaces.values()) {
    if (workspace.made === undefined || workspace.folder === null) continue;
    if (folderKey(workspace.folder) !== key) continue;
    return workspace.made === 'clean' ? 'untouched' : 'unread';
  }
  return null;
}

/** What a read of git adds to that: files, or commits, and it is not untouched any more. */
function madeAfter(state: FolderState): FolderState['made'] {
  const { made, status, plan, planError } = state;
  // The folder went, or cannot be read: made again, it stands on what its thread did before.
  if (made === null || planError !== null) return null;
  if (made === 'changed') return made;
  if ((status?.files.length ?? 0) > 0 || (plan?.facts.aheadOfBase ?? 0) > 0) return 'changed';
  // A status read while files are still being brought finds none: the plan comes after them.
  return made === 'unread' && plan === null ? made : 'untouched';
}

export function folderState(folder: string): FolderState {
  const key = folderKey(folder);
  let state = states.get(key);
  if (state === undefined) {
    state = blank(folder);
    states.set(key, state);
  }
  return state;
}

function patch(folder: string, change: Partial<FolderState>): void {
  const key = folderKey(folder);
  const next = { ...folderState(folder), ...change };
  states.set(key, { ...next, made: madeAfter(next) });
  for (const listener of [...(listeners.get(key) ?? [])]) listener();
}

function subscribe(folder: string, listener: () => void): () => void {
  const key = folderKey(folder);
  let set = listeners.get(key);
  if (set === undefined) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

/** A status read before the one already held: the files may have changed since it began. */
function older(next: GitStatus, held: GitStatus | null): boolean {
  return held !== null && next.updatedAt < held.updatedAt;
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

// ------------------------------------------------- reads with no answer in time

/** Pauses before a read that got no answer is made again; the last one repeats while it is needed. */
export const AGAIN_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000];

interface Again {
  /** How many times in a row it was asked again. */
  tries: number;
  /** The status is missing too, not the next step alone. */
  whole: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}
const again = new Map<string, Again>();

/** An answer came: nothing is owed. */
function settled(key: string): void {
  const owed = again.get(key);
  if (owed === undefined) return;
  if (owed.timer !== null) clearTimeout(owed.timer);
  again.delete(key);
}

/**
 * The host was too slow, or away: what is known of the folder stays on screen, and the read is
 * made again by itself, each time after a longer pause so a busy computer is not asked harder.
 * Only while the folder is on screen; the others are read when they are shown again.
 */
function askAgain(folder: string, whole: boolean): void {
  const key = folderKey(folder);
  if (!watched.has(key)) {
    settled(key);
    return;
  }
  const owed = again.get(key) ?? { tries: 0, whole: false, timer: null };
  again.set(key, owed);
  owed.whole ||= whole;
  if (owed.timer !== null) return;
  const pause = AGAIN_MS[Math.min(owed.tries, AGAIN_MS.length - 1)];
  owed.tries++;
  owed.timer = setTimeout(() => {
    owed.timer = null;
    // Off the screen, or a run is under way, whose end reads the folder anyway.
    if (!watched.has(key) || folderState(folder).run !== null) {
      settled(key);
      return;
    }
    const all = owed.whole;
    owed.whole = false;
    void (all ? refresh(folder) : readPlan(folder));
  }, pause);
}

/** Reads the status alone and draws it, unless a newer one arrived while it was read. */
async function readStatusNow(folder: string): Promise<GitStatus> {
  const status = await host.call('git.status', { folder });
  if (!older(status, folderState(folder).status)) patch(folder, { status });
  return status;
}

/**
 * Reads the next step alone: the status came with the event that asks for it. For a folder that
 * is followed the host answers from what it holds while only files change (`GitService.nextStep`).
 */
async function readPlan(folder: string): Promise<void> {
  try {
    const plan = await host.call('git.nextStep', { folder });
    if (folderState(folder).run === null) patch(folder, { plan, planError: null });
    const key = folderKey(folder);
    if (again.get(key)?.whole !== true) settled(key);
  } catch (error) {
    // The next whole read says what is wrong with the folder; no answer in time is asked again.
    if (isPassing(error)) askAgain(folder, false);
  }
}

/** Reads the status and the next step again, one read at a time for a folder. */
export function refresh(folder: string): Promise<void> {
  const key = folderKey(folder);
  const running = inFlight.get(key);
  if (running !== undefined) {
    // The read under way may predate the reason for this call (a fetch that just
    // ended, a file just saved): one more read follows it, shared by everyone who asks meanwhile.
    let next = queued.get(key);
    if (next === undefined) {
      const follow = (): Promise<void> => {
        queued.delete(key);
        return refresh(folder);
      };
      next = running.then(follow, follow);
      queued.set(key, next);
    }
    return next;
  }
  readAt.set(key, Date.now());
  const work = (async () => {
    // The status is drawn the moment it arrives: the next step takes longer to read.
    const [plan, status] = await Promise.allSettled([
      host.call('git.nextStep', { folder }),
      readStatusNow(folder),
    ]);
    const change: { -readonly [K in keyof FolderState]?: FolderState[K] } = {};
    const planLate = plan.status === 'rejected' && isPassing(plan.reason);
    const statusLate = status.status === 'rejected' && isPassing(status.reason);
    if (plan.status === 'fulfilled') {
      change.plan = plan.value;
      change.planError = null;
    } else if (!planLate) {
      change.planError = errorCode(plan.reason);
      // A folder that is gone (a worktree removed after its merge) has no next step.
      if (change.planError === 'git.invalid_folder' || change.planError === 'git.not_repository') {
        change.plan = null;
      }
    }
    // Neither can be read, and not for want of time: there is nothing true to show.
    if (status.status === 'rejected' && !statusLate && plan.status === 'rejected' && !planLate) {
      change.status = null;
    }
    patch(folder, change);
    if (planLate || statusLate) askAgain(folder, statusLate);
    else settled(key);
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}

/**
 * Soon, once: events arrive in bursts (a save touches many files). Only for a folder on screen:
 * the others are read when they are shown again. `whole` false: the next step alone.
 */
function refreshSoon(folder: string, delay = 120, whole = true): void {
  const key = folderKey(folder);
  if (!watched.has(key)) return;
  const waiting = refresher.get(key);
  if (waiting !== undefined) {
    waiting.whole ||= whole;
    return;
  }
  const next = { whole };
  refresher.set(key, next);
  setTimeout(() => {
    refresher.delete(key);
    if (!watched.has(key)) return;
    void (next.whole ? refresh(folder) : readPlan(folder));
  }, delay);
}

// ------------------------------------------------------------ watched folders

const watched = new Map<string, { folder: string; count: number }>();
/** The folder of the project on screen: its remote is fetched now and then by the host. */
let fetched: string | null = null;
let watchSent = '\n';

function sendWatch(): void {
  const folders = [...watched.values()].map((entry) => entry.folder);
  const fetch = fetched === null ? '' : folderKey(fetched);
  const signature = `${folders.map(folderKey).sort().join('\n')}\n${fetch}`;
  if (signature === watchSent) return;
  watchSent = signature;
  // The host keeps one set per window: this is the whole set the shipping interface looks at.
  void host.call('git.watch', { folders, fetch: fetched }).catch(() => {
    watchSent = '';
  });
}

/**
 * The repository of the project on screen (null: none). While the section shows, its remote is
 * fetched at the period Settings names; hidden, or with another section shown, nothing is.
 */
export function useFetched(folder: string | null): void {
  const visible = usePlaceVisible();
  const wanted = visible ? folder : null;
  useEffect(() => {
    if (wanted === null) return;
    fetched = wanted;
    queueMicrotask(sendWatch);
    return () => {
      if (fetched === wanted) fetched = null;
      queueMicrotask(sendWatch);
    };
  }, [wanted]);
}

/** Keeps a folder's status live while something on screen shows it. Returns the undo. */
export function watchFolder(folder: string): () => void {
  const key = folderKey(folder);
  const entry = watched.get(key) ?? { folder, count: 0 };
  entry.count++;
  watched.set(key, entry);
  sendWatch();
  let undone = false;
  return () => {
    if (undone) return;
    undone = true;
    entry.count--;
    if (entry.count <= 0) watched.delete(key);
    // Leaving and entering in the same tick (a thread switch) sends one set, not two.
    queueMicrotask(sendWatch);
  };
}

// --------------------------------------------------------------------- events

let listening = false;

function sameRepo(plan: ShipPlan | null, pullRequest: PullRequestSummary): boolean {
  const repo = plan?.facts.repo;
  return (
    repo !== null &&
    repo !== undefined &&
    repo.owner.toLowerCase() === pullRequest.repo.owner.toLowerCase() &&
    repo.name.toLowerCase() === pullRequest.repo.name.toLowerCase()
  );
}

// The Code section keeps each thread's uncommitted count for its sidebar and reads it when a
// turn ends. A tree that changes otherwise (a commit, a discard, an undo) is said to it,
// once the changes have settled.
const RECOUNT_AFTER_MS = 300;
let recount: ReturnType<typeof setTimeout> | null = null;

function recountSoon(folder: string): void {
  const thread = activeThread.get();
  if (thread === null || thread.cwd === null) return;
  if (folderKey(thread.cwd) !== folderKey(folder)) return;
  const threadId = thread.threadId;
  if (recount !== null) clearTimeout(recount);
  recount = setTimeout(() => {
    recount = null;
    void host.call('code.recountChanges', { threadId }).catch(() => undefined);
  }, RECOUNT_AFTER_MS);
}

// A turn that ends has just written its last files: its folder's status is read again at once,
// and the whole folder a moment later, so the counts stand within a second of the end whatever
// the watcher saw.
const AFTER_TURN_MS = 800;
const BUSY: readonly ThreadState[] = ['running', 'waiting'];

function followTurnEnds(): void {
  let seen = new Map<string, ThreadState>();
  const look = (): void => {
    const data = codeData.get();
    const next = new Map<string, ThreadState>();
    for (const thread of data.threads.values()) {
      next.set(thread.id, thread.state);
      const was = seen.get(thread.id);
      if (was === undefined || !BUSY.includes(was) || BUSY.includes(thread.state)) continue;
      const folder = data.workspaces.get(thread.id)?.folder ?? thread.cwd;
      // One that is not on screen now is read whole when it is shown again.
      if (!watched.has(folderKey(folder))) continue;
      // The count under the message box is the host's own: it is asked again with it.
      void readStatusNow(folder).then(
        () => recountSoon(folder),
        () => undefined,
      );
      refreshSoon(folder, AFTER_TURN_MS);
    }
    seen = next;
  };
  codeData.subscribe(look);
  look();
}

function ensureEvents(): void {
  if (listening) return;
  listening = true;
  followTurnEnds();
  // A host that started again follows nothing yet: it is told the set, and what is on screen is
  // read once.
  let connected = host.status === 'connected';
  host.onStatus((status) => {
    const now = status === 'connected';
    if (now && !connected) {
      watchSent = '';
      sendWatch();
      for (const { folder } of watched.values()) void refresh(folder);
    }
    connected = now;
  });
  host.on('git.statusChanged', (status) => {
    const root = folderKey(status.root);
    for (const state of states.values()) {
      const mine =
        folderKey(state.folder) === folderKey(status.folder) ||
        (state.status !== null && folderKey(state.status.root) === root) ||
        (state.plan?.facts.root != null && folderKey(state.plan.facts.root) === root);
      if (!mine || (state.status !== null && older(status, state.status))) continue;
      patch(state.folder, { status: { ...status, folder: state.folder } });
      recountSoon(state.folder);
      if (state.run === null) refreshSoon(state.folder, 120, false);
    }
  });
  host.on('git.shipProgress', (progress) => {
    const state = states.get(folderKey(progress.folder));
    if (state === undefined) return;
    const run = state.run;
    if (run !== null && run.operationId !== progress.operationId) return;
    if (progress.state !== 'started') return;
    patch(progress.folder, {
      run:
        run !== null
          ? { ...run, phase: progress.phase }
          : {
              // Started elsewhere (a coding tool opening the pull request): show it all the same.
              operationId: progress.operationId,
              action: 'push',
              phases: [progress.phase],
              phase: progress.phase,
              cancelling: false,
              again: null,
            },
    });
  });
  host.on('git.shipFinished', (result) => {
    const folder = result.next.folder;
    const state = states.get(folderKey(folder));
    if (state === undefined) return;
    if (state.run !== null && state.run.operationId !== result.operationId) return;
    finish(folder, result);
  });
  host.on('git.fetched', ({ root }) => {
    const key = folderKey(root);
    for (const state of states.values()) {
      if (state.plan?.facts.root != null && folderKey(state.plan.facts.root) === key) {
        refreshSoon(state.folder);
      }
    }
  });
  host.on('hosting.pullRequestChanged', ({ pullRequest }) => {
    for (const state of states.values()) {
      if (sameRepo(state.plan, pullRequest) && state.run === null) refreshSoon(state.folder, 0);
    }
  });
  host.on('hosting.connectionChanged', () => {
    for (const state of states.values()) if (state.run === null) refreshSoon(state.folder, 0);
  });
}

function finish(folder: string, result: ShipResult): void {
  const state = folderState(folder);
  if (state.outcome?.result.operationId === result.operationId) return;
  patch(folder, {
    run: null,
    plan: result.next,
    planError: null,
    outcome: { result, at: Date.now(), again: state.run?.again ?? null },
  });
  // A rejected push means the remote moved: fetching tells the plan how, so the
  // next step on the button is the one that fixes it (pull, or the choice when diverged).
  if (!result.ok && result.error?.code === 'git.push_rejected') {
    void host
      .call('git.fetch', { folder }, { timeoutMs: 60_000 })
      .then(() => refresh(folder))
      .catch(() => undefined);
  }
  void refresh(folder);
}

/** Several parts of a screen show one folder: the first asks for the read, the rest share it. */
const SHARED_MS = 1000;

/**
 * The folder's state, live while the component is mounted and the section is on screen. While it
 * is not (the window hidden, another section shown) nothing follows the folder and nothing is
 * read; coming back reads it once.
 */
export function useFolder(folder: string | null): FolderState | null {
  const visible = usePlaceVisible();
  const state = useSyncExternalStore(
    (listener) => (folder === null ? () => undefined : subscribe(folder, listener)),
    () => (folder === null ? null : folderState(folder)),
  );
  useEffect(() => {
    if (folder === null || !visible) return;
    ensureEvents();
    const key = folderKey(folder);
    const followed = watched.has(key);
    const unwatch = watchFolder(folder);
    const recent = Date.now() - (readAt.get(key) ?? 0) < SHARED_MS;
    if (!(followed && (inFlight.has(key) || recent))) void refresh(folder);
    return unwatch;
  }, [folder, visible]);
  return state;
}

// ----------------------------------------------------------------------- runs

let sequence = 0;

export interface RunOptions {
  readonly threadId: string | null;
  readonly newBranch?: boolean | null;
  readonly branchName?: string | null;
  readonly commitMessage?: ShipOptions['commitMessage'];
  readonly paths?: readonly string[] | null;
}

/**
 * Runs a plan. Progress and the end arrive through the folder's state; the
 * promise resolves with the result all the same, for a caller that chains.
 */
export async function runShip(
  folder: string,
  plan: ShipPlan,
  options: RunOptions,
): Promise<ShipResult | null> {
  ensureEvents();
  const state = folderState(folder);
  if (state.run !== null || state.install?.state === 'installing') return null;
  const action = plan.action;
  if (action === 'nothing' || action === 'sync') return null;
  const newBranch = options.newBranch ?? plan.newBranch;
  const operationId = `ship-${Date.now().toString(36)}-${++sequence}`;
  patch(folder, {
    run: {
      operationId,
      action,
      phases: phasesOf(action, newBranch),
      phase: null,
      cancelling: false,
      again: (only) => shipAgain(folder, plan, options, only),
    },
    outcome: null,
    install: null,
  });
  try {
    const result = await host.call(
      'git.ship',
      {
        folder,
        plan,
        options: {
          operationId,
          threadId: options.threadId,
          newBranch: options.newBranch ?? null,
          branchName: options.branchName ?? null,
          commitMessage: options.commitMessage ?? null,
          pullRequest: null,
          draft: null,
          paths: options.paths ?? null,
        },
      },
      // Naming asks a model, pushing runs hooks and the network: this is not a quick call.
      { timeoutMs: 10 * 60_000 },
    );
    finish(folder, result);
    return result;
  } catch (error) {
    // The call itself failed (the host restarted, the plan was refused): say so as a result.
    const next = await host.call('git.nextStep', { folder }).catch(() => plan);
    const message = error instanceof Error ? error.message : String(error);
    const result: ShipResult = {
      operationId,
      action,
      ok: false,
      steps: [],
      branch: plan.facts.branch,
      commit: null,
      pushed: false,
      pullRequest: plan.facts.pullRequest,
      error: {
        code: errorCode(error),
        message,
        data: (error as { data?: unknown } | null)?.data ?? null,
      },
      next,
    };
    finish(folder, result);
    return result;
  } finally {
    // The thread's own count goes with its folder, wherever it was sent from: from a list, or
    // with another thread on screen by now, nothing else would count it again.
    const { threadId } = options;
    if (threadId !== null) {
      void host.call('code.recountChanges', { threadId }).catch(() => undefined);
    }
  }
}

/** The same act on the folder as it stands now: a branch it made before it was refused is there. */
async function shipAgain(
  folder: string,
  plan: ShipPlan,
  options: RunOptions,
  only: readonly string[] | null,
): Promise<ShipResult | null> {
  const now = await host.call('git.nextStep', { folder });
  const newBranch = (options.newBranch ?? plan.newBranch) && now.facts.branch === plan.facts.branch;
  return runShip(
    folder,
    { ...now, action: plan.action, newBranch },
    { ...options, newBranch, paths: options.paths ?? only },
  );
}

/**
 * A commit refused outside a run (a merge into the base on this computer commits first): the
 * folder says it as it says a run's, with what does it again.
 */
export async function noteRefused(
  folder: string,
  error: NonNullable<ShipResult['error']>,
  again: GoOn,
): Promise<void> {
  ensureEvents();
  const plan = await host.call('git.nextStep', { folder }).catch(() => folderState(folder).plan);
  if (plan === null) return;
  const result: ShipResult = {
    operationId: `refused-${Date.now().toString(36)}-${++sequence}`,
    action: 'commit',
    ok: false,
    steps: [],
    branch: plan.facts.branch,
    commit: null,
    pushed: false,
    pullRequest: plan.facts.pullRequest,
    error,
    next: plan,
  };
  const outcome = { result, at: Date.now(), again };
  patch(folder, { plan, outcome, install: workingInstall(folder) });
}

export function setInstall(folder: string, install: FolderInstall | null): void {
  patch(folder, { install });
}

export function cancelRun(folder: string): void {
  const run = folderState(folder).run;
  if (run === null || run.cancelling) return;
  patch(folder, { run: { ...run, cancelling: true } });
  void host.call('git.cancel', { operationId: run.operationId }).catch(() => undefined);
}

export function clearOutcome(folder: string): void {
  if (folderState(folder).outcome !== null) {
    patch(folder, { outcome: null, install: workingInstall(folder) });
  }
}

/** An install that failed is said with the act that waited for it, and goes with it. */
function workingInstall(folder: string): FolderInstall | null {
  const { install } = folderState(folder);
  return install?.state === 'failed' ? null : install;
}

// ------------------------------------------------- a thread's pull request

export interface ThreadPullRequest {
  /** False until the host answered once. */
  readonly known: boolean;
  readonly link: PullRequestLink | null;
  /** The last summary the watch published, when one arrived. */
  readonly summary: PullRequestSummary | null;
}

const UNKNOWN: ThreadPullRequest = { known: false, link: null, summary: null };
const threads = new Map<string, ThreadPullRequest>();
const threadListeners = new Set<() => void>();
const threadLoads = new Set<string>();
let threadEvents = false;

function setThread(threadId: string, next: ThreadPullRequest): void {
  const previous = threads.get(threadId) ?? UNKNOWN;
  if (
    previous.known === next.known &&
    previous.link?.number === next.link?.number &&
    previous.link?.state === next.link?.state &&
    previous.summary === next.summary
  ) {
    return;
  }
  threads.set(threadId, next);
  for (const listener of [...threadListeners]) listener();
}

function pickLink(links: readonly PullRequestLink[]): PullRequestLink | null {
  return links.find((link) => link.state === 'watching') ?? links.at(-1) ?? null;
}

export function loadThreadPullRequest(threadId: string): void {
  ensureThreadEvents();
  if (threadLoads.has(threadId)) return;
  threadLoads.add(threadId);
  void host
    .call('hosting.links', { threadId })
    .then((links) => {
      const link = pickLink(links);
      const previous = threads.get(threadId) ?? UNKNOWN;
      const summary =
        link !== null && previous.summary?.number === link.number ? previous.summary : null;
      setThread(threadId, { known: true, link, summary });
    })
    .catch(() => setThread(threadId, { ...(threads.get(threadId) ?? UNKNOWN), known: true }))
    .finally(() => threadLoads.delete(threadId));
}

function ensureThreadEvents(): void {
  if (threadEvents) return;
  threadEvents = true;
  host.on('hosting.pullRequestChanged', ({ threadId, pullRequest }) => {
    const previous = threads.get(threadId) ?? UNKNOWN;
    setThread(threadId, {
      known: true,
      link: {
        threadId,
        repo: pullRequest.repo,
        number: pullRequest.number,
        createdAt: previous.link?.createdAt ?? Date.now(),
        state: pullRequest.state === 'open' ? 'watching' : 'done',
      },
      summary: pullRequest,
    });
  });
  host.on('ship.linked', ({ threadId }) => loadThreadPullRequest(threadId));
  host.on('git.shipFinished', (result) => {
    const said = result.pullRequest;
    for (const [threadId, known] of threads) {
      const link = known.link;
      if (
        said !== null &&
        link != null &&
        link.number === said.number &&
        link.repo.owner === said.repo.owner &&
        link.repo.name === said.repo.name
      ) {
        // What the run says of the thread's pull request (merged, pushed to) is newer than
        // anything remembered: its tab follows at once instead of at the watch's next look.
        setThreadSummary(threadId, said);
      } else {
        // A run may have opened and linked a pull request for any thread on screen.
        loadThreadPullRequest(threadId);
      }
    }
  });
}

/** What is known now, without waiting. Asks the host when nothing is. */
export function threadPullRequest(threadId: string): ThreadPullRequest {
  const known = threads.get(threadId);
  if (known === undefined) {
    threads.set(threadId, UNKNOWN);
    loadThreadPullRequest(threadId);
    return UNKNOWN;
  }
  return known;
}

export function onThreadPullRequests(listener: () => void): () => void {
  threadListeners.add(listener);
  return () => threadListeners.delete(listener);
}

/** Null: no thread, so none of its own; the branch's is in the folder's plan. */
export function useThreadPullRequest(threadId: string | null): ThreadPullRequest {
  return useSyncExternalStore(onThreadPullRequests, () =>
    threadId === null ? UNKNOWN : threadPullRequest(threadId),
  );
}

/** Links the thread to a pull request the plan found for its branch. */
export function linkThread(threadId: string, pullRequest: PullRequestSummary): void {
  const current = threads.get(threadId);
  if (current?.link?.number === pullRequest.number) return;
  void host
    .call('hosting.link', { threadId, repo: pullRequest.repo, number: pullRequest.number })
    .then((link) => setThread(threadId, { known: true, link, summary: pullRequest }))
    .catch(() => undefined);
}

const summaryAsked = new Set<string>();

/** Reads the thread's pull request once when only its link is known (a merged one is no longer watched). */
export function ensureSummary(threadId: string): void {
  const current = threads.get(threadId);
  if (current?.link == null || current.summary !== null) return;
  const { repo, number } = current.link;
  const key = `${threadId}#${number}`;
  if (summaryAsked.has(key)) return;
  summaryAsked.add(key);
  void host
    .call('hosting.pullRequest', { repo, number })
    .then((detail) => {
      const now = threads.get(threadId);
      if (now?.link?.number === number) setThread(threadId, { ...now, summary: detail });
    })
    .catch(() => undefined);
}

/**
 * A pull request was just read in full (its tab came to the front, or was refreshed):
 * the next step in the header is read again, so both say the same thing.
 */
export function pullRequestRead(pullRequest: PullRequestSummary): void {
  for (const state of states.values()) {
    if (sameRepo(state.plan, pullRequest) && state.run === null) refreshSoon(state.folder, 0);
  }
}

/** What a call that changed the thread's pull request answered (merged, closed, marked ready). */
export function setThreadSummary(threadId: string, summary: PullRequestSummary): void {
  const previous = threads.get(threadId) ?? UNKNOWN;
  setThread(threadId, {
    known: true,
    link: {
      threadId,
      repo: summary.repo,
      number: summary.number,
      createdAt: previous.link?.createdAt ?? Date.now(),
      state: summary.state === 'open' ? 'watching' : 'done',
    },
    summary,
  });
}
