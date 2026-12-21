import type { Logger } from '../../node/log';
import type { WorkspaceStep } from '../../shared/code';
import type { FolderHead } from '../../shared/git';
import type { Project } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import type { SpareWorktree } from '../git/worktrees';
import type { HostServices } from '../services';

/**
 * What a spare is made for: the base the thread would use and the files copied
 * in. With no base chosen that is what the project folder shows (`head`: its
 * branch and commit), so a spare is made again when either moves.
 */
function keyOf(project: Project, baseRef: string | null, head: FolderHead | null): string {
  const base = baseRef ?? project.settings.baseBranch;
  return JSON.stringify([
    base ?? (head === null ? null : [head.branch, head.head]),
    project.settings.copyFiles,
  ]);
}

/** Whether a fetch comes before the worktree: only a base on the remote is fetched. */
function fetches(project: Project, baseRef: string | null): boolean {
  if (project.git.remotes.length === 0) return false;
  if (baseRef === null) return project.settings.baseBranch !== null;
  return project.git.remotes.some((remote) => baseRef.startsWith(`${remote.name}/`));
}

/** The key of the code domain's queue for a project's repository. */
export const repoKeyOf = (project: Project): string =>
  (project.git.root ?? project.path).toLowerCase();

export type SpareStep = Extract<WorkspaceStep, 'fetch' | 'worktree' | 'files'>;

/** How often a spare that stepped aside for a thread's own action is made again. */
const STEP_ASIDE_RETRIES = 4;

interface Progress {
  /** The folder, once it is recorded (a failure or a quit leaves something there). */
  path: string | null;
  /** Every step so far, in order: a thread that takes it later hears them all. */
  readonly steps: SpareStep[];
  ready: boolean;
  /** When its base was last fetched (made, or refreshed). */
  fetchedAt: number;
  readonly listeners: Set<(step: SpareStep) => void>;
}

interface Entry {
  readonly projectId: string;
  readonly key: string;
  readonly repoKey: string;
  readonly controller: AbortController;
  readonly progress: Progress;
  /** The spare, or the failure that ended it. */
  readonly done: Promise<SpareWorktree>;
}

export interface SparesOptions {
  readonly git: () => HostServices['git'];
  readonly log: Logger;
  /** Runs work after everything queued for the same repository (the code domain's queue). */
  readonly inRepo: <T>(key: string, work: () => Promise<T>) => Promise<T>;
  /** Repeats work while another action of the app holds the repository. */
  readonly whenFree: <T>(signal: AbortSignal | null, work: () => Promise<T>) => Promise<T>;
  /** Waits this long after the start before removing what an earlier run left. */
  readonly recoverAfterMs?: number;
  readonly now?: () => number;
}

/** A spare asked for again after this long has its base fetched again. */
export const SPARE_REFRESH_MS = 5 * 60_000;

/**
 * Worktrees made ahead of a thread, one per project at most. While a project's
 * new thread is set to start in a new worktree, the window asks for one; the
 * first message takes it, so the thread does not wait for the fetch, the
 * worktree and its checkout. A spare is never a thread and never counts as
 * work in progress; it goes when the choice changes, the project goes or the
 * app quits, and whatever a crash left is removed at the next start.
 */
export class Spares {
  readonly #o: SparesOptions;
  /** The spare each project's next thread would take. */
  readonly #entries = new Map<string, Entry>();
  /** Every spare being made or ready, until a thread has it or it is gone. */
  readonly #live = new Set<Entry>();
  #stopped = false;
  #recovery: ReturnType<typeof setTimeout> | undefined;

  constructor(options: SparesOptions) {
    this.#o = options;
  }

  start(): void {
    this.#recovery = setTimeout(() => void this.#recover(), this.#o.recoverAfterMs ?? 3000);
  }

  /**
   * On the way out: what is being made stops, what is ready is moved aside at
   * once (the next start deletes it). No git runs, nothing is logged.
   */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#recovery);
    const paths: string[] = [];
    for (const entry of this.#live) {
      entry.controller.abort();
      if (entry.progress.ready && entry.progress.path !== null) paths.push(entry.progress.path);
    }
    this.#entries.clear();
    this.#live.clear();
    try {
      this.#o.git().setAsideSpares(paths);
    } catch {
      // The next start finds them.
    }
  }

  /** Whether the project's next thread has a spare ready or being made. */
  has(projectId: string): boolean {
    return this.#entries.has(projectId);
  }

  /**
   * Projects whose spare a thread is taking now, with the spare asked for meanwhile:
   * that one is made once the thread has its worktree, behind what the thread does
   * first in the repository (the name of its branch), not ahead of it.
   */
  readonly #taking = new Map<
    string,
    {
      count: number;
      later: { project: Project; baseRef: string | null; head: FolderHead | null } | null;
    }
  >();

  /** Resolves when the project's spare is ready (true) or could not be made (false). */
  async whenReady(projectId: string): Promise<boolean> {
    const entry = this.#entries.get(projectId);
    if (entry === undefined) return false;
    return entry.done.then(
      () => true,
      () => false,
    );
  }

  /**
   * Makes a spare for the project's next thread, unless one for the same base is
   * there. `head`: what the project folder shows now, the base when none is chosen.
   */
  prepare(project: Project, baseRef: string | null, head: FolderHead | null = null): void {
    if (this.#stopped || !project.exists || !project.git.isRepository) return;
    const taking = this.#taking.get(project.id);
    if (taking !== undefined) {
      taking.later = { project, baseRef, head };
      return;
    }
    const key = keyOf(project, baseRef, head);
    const current = this.#entries.get(project.id);
    if (current !== undefined && current.key === key) {
      this.#refresh(current);
      return;
    }
    if (current !== undefined) this.#discard(current);
    this.#entries.set(project.id, this.#make(project, baseRef, key, head));
  }

  /** The project's next thread will not use its spare (another choice, or the project went). */
  release(projectId: string): void {
    const taking = this.#taking.get(projectId);
    if (taking !== undefined) taking.later = null;
    const entry = this.#entries.get(projectId);
    if (entry === undefined) return;
    this.#entries.delete(projectId);
    this.#discard(entry);
  }

  /**
   * A worktree for a thread now: the project's spare when it was made for the
   * same base (waiting for it while it is still being made), otherwise one
   * made at once. `onStep` hears every step of its making, in order (at once
   * for the ones already done); `signal` stops it (the thread was stopped) and
   * discards it. `ready` says whether the spare was already there. A spare
   * made for another branch or commit than the folder shows now (`head`) is
   * not this thread's: it goes, and one is made. The caller then calls
   * `taken` or `drop`.
   */
  async take(
    project: Project,
    baseRef: string | null,
    signal: AbortSignal,
    onStep: (step: SpareStep) => void,
    head: FolderHead | null = null,
  ): Promise<{ readonly spare: SpareWorktree; readonly ready: boolean }> {
    const taking = this.#taking.get(project.id) ?? { count: 0, later: null };
    taking.count++;
    this.#taking.set(project.id, taking);
    try {
      const key = keyOf(project, baseRef, head);
      let entry = this.#entries.get(project.id);
      this.#entries.delete(project.id);
      if (entry !== undefined && entry.key !== key) {
        this.#discard(entry);
        entry = undefined;
      }
      if (entry !== undefined) {
        const ready = entry.progress.ready;
        try {
          return { spare: await this.#follow(entry, signal, onStep), ready };
        } catch (error) {
          if (signal.aborted || this.#stopped) throw error;
          // It failed while it was made in the background: one more try, for this thread.
        }
      }
      const fresh = this.#make(project, baseRef, key, head);
      return { spare: await this.#follow(fresh, signal, onStep), ready: false };
    } finally {
      taking.count--;
      if (taking.count === 0) {
        this.#taking.delete(project.id);
        const later = taking.later;
        // After the thread's own next step, which follows at once.
        if (later !== null) {
          setTimeout(() => this.prepare(later.project, later.baseRef, later.head), 0);
        }
      }
    }
  }

  /** The thread has its worktree now: it is no longer a spare to remove. */
  taken(spare: SpareWorktree): void {
    for (const entry of this.#live) {
      if (entry.progress.path?.toLowerCase() === spare.path.toLowerCase()) this.#live.delete(entry);
    }
  }

  /** A spare a thread could not use (the switch to its branch failed): it goes. */
  drop(spare: SpareWorktree, repoKey: string): void {
    this.taken(spare);
    if (this.#stopped) return;
    this.#remove(repoKey, spare.path, spare.copied);
  }

  async #follow(
    entry: Entry,
    signal: AbortSignal,
    onStep: (step: SpareStep) => void,
  ): Promise<SpareWorktree> {
    const stop = (): void => this.#discard(entry);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    entry.progress.listeners.add(onStep);
    for (const step of entry.progress.steps) onStep(step);
    try {
      return await entry.done;
    } finally {
      entry.progress.listeners.delete(onStep);
      signal.removeEventListener('abort', stop);
    }
  }

  /**
   * A ready spare that waited long: its base is fetched again, quietly (a
   * thread taking it meanwhile stops that). Offline, it stays as it is.
   */
  #refresh(entry: Entry): void {
    const now = (this.#o.now ?? Date.now)();
    if (!entry.progress.ready || now - entry.progress.fetchedAt < SPARE_REFRESH_MS) return;
    entry.progress.fetchedAt = now;
    void entry.done
      .then((spare) =>
        this.#o.inRepo(entry.repoKey, () =>
          this.#o.whenFree(entry.controller.signal, () =>
            this.#o.git().refreshSpare(spare, entry.controller.signal),
          ),
        ),
      )
      .catch(() => undefined);
  }

  #make(project: Project, baseRef: string | null, key: string, head: FolderHead | null): Entry {
    const controller = new AbortController();
    const repoKey = repoKeyOf(project);
    const progress: Progress = {
      path: null,
      // What it does first, said before git answers: the wait in line is part of it.
      steps: [fetches(project, baseRef) ? 'fetch' : 'worktree'],
      ready: false,
      fetchedAt: (this.#o.now ?? Date.now)(),
      listeners: new Set(),
    };
    const create = (): Promise<SpareWorktree> =>
      this.#o.whenFree(controller.signal, () =>
        this.#o.git().createSpare({
          folder: project.path,
          baseRef,
          // What its key was made of: the spare is of that commit, read once.
          head,
          signal: controller.signal,
          onPath: (path) => {
            progress.path = path;
          },
          onStep: (step) => {
            if (progress.steps.at(-1) === step) return;
            progress.steps.push(step);
            for (const listener of progress.listeners) listener(step);
          },
        }),
      );
    const done = this.#o.inRepo(repoKey, async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await create();
        } catch (error) {
          // Work ahead of time steps aside for a thread's own action (git stops it half
          // way). Nobody stopped this one: it is made again, what it left removed.
          const steppedAside =
            error instanceof RpcError &&
            error.code === 'git.cancelled' &&
            !controller.signal.aborted &&
            !this.#stopped;
          if (!steppedAside || attempt >= STEP_ASIDE_RETRIES) throw error;
          if (progress.path !== null) this.#remove(repoKey, progress.path, []);
          progress.path = null;
        }
      }
    });
    const entry: Entry = {
      projectId: project.id,
      key,
      repoKey,
      controller,
      progress,
      done,
    };
    this.#live.add(entry);
    done.then(
      () => {
        progress.ready = true;
      },
      (error: unknown) => {
        if (this.#stopped) return;
        if (this.#entries.get(entry.projectId) === entry) this.#entries.delete(entry.projectId);
        if (!controller.signal.aborted) this.#warn('a spare worktree was not made', error);
        this.#discard(entry);
      },
    );
    return entry;
  }

  /** Stops a spare that is being made and removes what it left; a ready one is removed. */
  #discard(entry: Entry): void {
    if (this.#stopped || !this.#live.has(entry)) return;
    this.#live.delete(entry);
    entry.controller.abort();
    void entry.done.then(
      (spare) => this.#remove(entry.repoKey, spare.path, spare.copied),
      () => {
        if (entry.progress.path !== null) this.#remove(entry.repoKey, entry.progress.path, []);
      },
    );
  }

  #remove(repoKey: string, path: string, copied: readonly string[]): void {
    if (this.#stopped) return;
    void this.#o
      .inRepo(repoKey, () => this.#o.whenFree(null, () => this.#o.git().discardSpare(path, copied)))
      .catch((error: unknown) => this.#warn('a spare worktree was not removed', error));
  }

  /** Spares an earlier run left: removed one by one, unless they hold something. */
  async #recover(): Promise<void> {
    if (this.#stopped) return;
    const git = this.#o.git();
    const making = new Set(
      [...this.#live].flatMap((entry) =>
        entry.progress.path === null ? [] : [entry.progress.path.toLowerCase()],
      ),
    );
    let leftovers: string[];
    try {
      leftovers = git.leftoverSpares(making);
    } catch (error) {
      this.#warn('the spare worktrees of an earlier run were not looked at', error);
      return;
    }
    for (const path of leftovers) {
      if (this.#stopped) return;
      try {
        await this.#o.whenFree(null, () => git.discardSpare(path));
      } catch (error) {
        this.#warn('a spare worktree of an earlier run was not removed', error);
      }
    }
  }

  #warn(message: string, error: unknown): void {
    if (this.#stopped) return;
    this.#o.log.warn(message, {
      code: error instanceof RpcError ? error.code : 'unknown',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
