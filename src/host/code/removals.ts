import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import type { Logger } from '../../node/log';
import type { RemovalFailure, WorkspaceKind } from '../../shared/code';
import { RpcError } from '../../shared/rpc/errors';
import type { Database } from '../kernel/database';
import type { HostServices } from '../services';

/**
 * What a thread leaves to do on disk once it is out of every list. The screen
 * never waits for any of it: each thing is written down first (`code_removals`),
 * then worked through behind, one at a time, and whatever a quit cut short is
 * finished at the next start. A folder that could not be deleted is tried again
 * for a while (a tool that is leaving still holds it), then told once.
 */

/** `delete`: the person confirmed it. `tidy`: archived, the worktree goes only when nothing would be lost. */
export type RemovalMode = 'delete' | 'tidy';

export interface RemovalEntry {
  readonly threadId: string;
  readonly mode: RemovalMode;
  /** Null: the thread has no workspace, so nothing on disk. */
  readonly kind: WorkspaceKind | null;
  readonly folder: string | null;
  readonly repository: boolean;
  /** The folder goes with the thread: it is the thread's own and no other thread works in it. */
  readonly dropFolder: boolean;
}

export interface Removal extends RemovalEntry {
  readonly id: number;
  /** Where the folder was moved out of the way before it is deleted; null while it was not. */
  readonly aside: string | null;
  readonly state: 'waiting' | 'failed';
  readonly error: string | null;
  /** The person was told that the folder stayed. */
  readonly told: boolean;
}

interface Row {
  id: number;
  thread_id: string;
  mode: string;
  kind: string | null;
  folder: string | null;
  repository: number;
  drop_folder: number;
  aside: string | null;
  state: string;
  error: string | null;
  told: number;
}

const COLUMNS =
  'id, thread_id, mode, kind, folder, repository, drop_folder, aside, state, error, told';

function toRemoval(row: Row): Removal {
  return {
    id: row.id,
    threadId: row.thread_id,
    mode: row.mode === 'tidy' ? 'tidy' : 'delete',
    kind: row.kind as WorkspaceKind | null,
    folder: row.folder,
    repository: row.repository === 1,
    dropFolder: row.drop_folder === 1,
    aside: row.aside,
    state: row.state === 'failed' ? 'failed' : 'waiting',
    error: row.error,
    told: row.told === 1,
  };
}

/** Where what is left of a folder stands now: out of the way when it was moved, else in its place. */
function leftAt(folder: string, aside: string | null): string {
  return aside !== null && existsSync(aside) ? aside : folder;
}

/** The `code_removals` table. */
export class RemovalStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  add(entry: RemovalEntry, now: number): void {
    this.#db
      .prepare(
        `INSERT INTO code_removals (thread_id, mode, kind, folder, repository, drop_folder, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.threadId,
        entry.mode,
        entry.kind,
        entry.folder,
        entry.repository ? 1 : 0,
        entry.dropFolder ? 1 : 0,
        now,
      );
  }

  /** What is still to do, oldest first. */
  waiting(): Removal[] {
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM code_removals WHERE state = 'waiting' ORDER BY id ASC`)
      .all() as unknown as Row[];
    return rows.map(toRemoval);
  }

  find(id: number): Removal | null {
    const row = this.#db.prepare(`SELECT ${COLUMNS} FROM code_removals WHERE id = ?`).get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toRemoval(row);
  }

  all(): Removal[] {
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM code_removals ORDER BY id ASC`)
      .all() as unknown as Row[];
    return rows.map(toRemoval);
  }

  setAside(id: number, aside: string | null): void {
    this.#db.prepare('UPDATE code_removals SET aside = ? WHERE id = ?').run(aside, id);
  }

  fail(id: number, error: string): void {
    this.#db
      .prepare("UPDATE code_removals SET state = 'failed', error = ? WHERE id = ?")
      .run(error.slice(0, 2000), id);
  }

  done(id: number): void {
    this.#db.prepare('DELETE FROM code_removals WHERE id = ?').run(id);
  }

  /** A new start tries again what an earlier run could not delete. Who was told stays told. */
  retryFailed(): void {
    this.#db.prepare("UPDATE code_removals SET state = 'waiting' WHERE state = 'failed'").run();
  }

  /** What was written down for these threads and not begun is taken back: they are not deleted after all. */
  dropDeletes(threadIds: readonly string[]): void {
    const drop = this.#db.prepare(
      "DELETE FROM code_removals WHERE thread_id = ? AND mode = 'delete' AND state = 'waiting'",
    );
    for (const threadId of threadIds) drop.run(threadId);
  }

  /** The archived thread came back before its worktree was looked at: it keeps it. */
  dropTidy(threadId: string): void {
    this.#db
      .prepare("DELETE FROM code_removals WHERE thread_id = ? AND mode = 'tidy'")
      .run(threadId);
  }

  /** The folders that stayed and were not told yet; they are told from now on. */
  takeUntold(): RemovalFailure[] {
    const rows = this.#db
      .prepare(
        `SELECT id, folder, aside FROM code_removals
         WHERE state = 'failed' AND told = 0 AND folder IS NOT NULL ORDER BY id ASC`,
      )
      .all() as unknown as { id: number; folder: string; aside: string | null }[];
    const mark = this.#db.prepare('UPDATE code_removals SET told = 1 WHERE id = ?');
    for (const row of rows) mark.run(row.id);
    return rows.map((row) => ({ folder: leftAt(row.folder, row.aside) }));
  }
}

export interface RemovalsOptions {
  readonly dataDir: string;
  readonly store: RemovalStore;
  readonly log: Logger;
  readonly git: () => HostServices['git'];
  /** Takes the thread out of every list, when an earlier run stopped before it did. */
  readonly dropThread: (threadId: string) => Promise<void>;
  /** Resolves once the thread's last snapshot is taken. */
  readonly settled: (threadId: string) => Promise<void>;
  /** Whether a thread that is not archived works in the folder now. */
  readonly inUse: (folder: string) => boolean;
  /** Repeats `work` while another action of the app holds the repository. */
  readonly whenFree: <T>(work: () => Promise<T>) => Promise<T>;
  /**
   * Applies the cleanup policy to an archived thread's worktree. Resolves `later` while the
   * thread still works there (its turn is being stopped): it is looked at again.
   */
  readonly tidy: (threadId: string) => Promise<'done' | 'later'>;
  /** A folder stayed after every try: the window is told. */
  readonly failed: (failure: RemovalFailure) => void;
  readonly now?: () => number;
  /** The waits between tries of one folder, in milliseconds. After the last one it is told. */
  readonly waits?: readonly number[];
}

/** A tool that is leaving lets go of its folder within seconds; one still held after these is told. */
const WAITS = [1000, 2500, 5000, 10_000] as const;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

class Held extends Error {}

/** Works through `code_removals`. */
export class Removals {
  readonly #o: RemovalsOptions;
  readonly #now: () => number;
  readonly #waits: readonly number[];
  /** Tries made in this run, by row. */
  readonly #tries = new Map<number, number>();
  /** When a row that failed may be tried again, by row. */
  readonly #due = new Map<number, number>();
  #running: Promise<void> | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(options: RemovalsOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#waits = options.waits ?? WAITS;
  }

  /** Finishes what an earlier run left, off the start-up path. */
  start(afterMs: number): void {
    this.#timer = setTimeout(() => {
      this.#o.store.retryFailed();
      this.run();
    }, afterMs);
  }

  /** After this nothing is deleted, written or told; what is left waits for the next start. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  /** Writes down what a thread leaves to do. Nothing is touched yet. */
  note(entry: RemovalEntry): void {
    this.#o.store.add(entry, this.#now());
  }

  /** Takes back what `note` wrote for these threads: they stay after all. */
  forget(threadIds: readonly string[]): void {
    this.#o.store.dropDeletes(threadIds);
  }

  /** An archived thread came back: its worktree is not looked at any more. */
  keep(threadId: string): void {
    this.#o.store.dropTidy(threadId);
  }

  /** The folders that stayed, each told once. */
  takeFailures(): RemovalFailure[] {
    return this.#o.store.takeUntold();
  }

  /** Starts working through what is written down, unless that is already going on. */
  run(): void {
    if (this.#stopped || this.#running !== null) return;
    clearTimeout(this.#timer);
    this.#running = this.#drain()
      .catch((error: unknown) => {
        if (!this.#stopped) this.#o.log.warn('removals stopped', { error: errorText(error) });
      })
      .finally(() => {
        this.#running = null;
      });
  }

  /** Resolves once nothing is being worked on (rows waiting for another try are not waited for). */
  async idle(): Promise<void> {
    while (this.#running !== null) await this.#running;
  }

  async #drain(): Promise<void> {
    while (!this.#stopped) {
      const now = this.#now();
      const rows = this.#o.store.waiting();
      const next = rows.find((row) => (this.#due.get(row.id) ?? 0) <= now);
      if (next === undefined) {
        const soonest = Math.min(...rows.map((row) => this.#due.get(row.id) ?? Infinity));
        if (Number.isFinite(soonest)) {
          this.#timer = setTimeout(() => this.run(), Math.max(0, soonest - now));
        }
        return;
      }
      await this.#attempt(next);
    }
  }

  async #attempt(row: Removal): Promise<void> {
    const began = performance.now();
    try {
      const outcome = await this.#work(row);
      if (this.#stopped) return;
      if (outcome === 'later') throw new Held('The thread still works in its folder');
      this.#o.store.done(row.id);
      this.#tries.delete(row.id);
      this.#due.delete(row.id);
      if (row.mode === 'delete' && row.dropFolder && row.folder !== null) {
        this.#o.log.info('a thread folder deleted', {
          kind: row.kind,
          ms: Math.round(performance.now() - began),
        });
      }
    } catch (error) {
      if (this.#stopped) return;
      const tries = (this.#tries.get(row.id) ?? 0) + 1;
      const wait = this.#waits[tries - 1];
      if (wait !== undefined) {
        this.#tries.set(row.id, tries);
        this.#due.set(row.id, this.#now() + wait);
        return;
      }
      this.#tries.delete(row.id);
      this.#due.delete(row.id);
      if (row.mode === 'tidy') {
        // The policy only ever takes what is safe to take: an archived thread keeps the rest.
        this.#o.store.done(row.id);
        this.#o.log.info('worktree cleanup skipped', { error: errorText(error) });
        return;
      }
      this.#o.store.fail(row.id, errorText(error));
      const now = this.#o.store.find(row.id) ?? row;
      const left = now.folder === null ? null : leftAt(now.folder, now.aside);
      this.#o.log.warn('a deleted thread left its folder behind', {
        folder: left,
        error: errorText(error),
      });
      if (!now.told && left !== null) this.#o.failed({ folder: left });
    }
  }

  async #work(row: Removal): Promise<'done' | 'later'> {
    if (row.mode === 'tidy') return this.#o.tidy(row.threadId);
    // A quit between the note and the thread's own end: the thread goes now.
    await this.#o.dropThread(row.threadId);
    await this.#o.settled(row.threadId);
    const { folder } = row;
    if (folder === null || row.kind === null) return 'done';
    const git = this.#o.git();
    if (row.repository && existsSync(folder)) {
      await git.pruneSnapshots(folder, [row.threadId]).catch(() => undefined);
    }
    if (!row.dropFolder || this.#o.inUse(folder)) return 'done';
    if (row.kind === 'scratch') {
      // A thread with no project works in a folder the app made for it, and only that goes.
      if (!this.#inside('scratch', folder)) return 'done';
      await rm(folder, { recursive: true, force: true, maxRetries: 3 });
      if (existsSync(folder)) throw new Held('The folder is still in use');
      return 'done';
    }
    if (row.kind !== 'worktree') return 'done';
    // Out of the repository's way at once, so git only has to forget it; the files go after,
    // with the repository free for the next thread. A folder something still holds cannot be
    // moved: git removes that one where it stands, as it always did.
    const aside = row.aside ?? this.#setAside(row.id, folder);
    try {
      await this.#o.whenFree(() => git.removeWorktree(folder, true, 'ifMerged'));
    } catch (error) {
      // The repository does not know it (an earlier try got that far, or its making was
      // undone half way): only files are left, and only the app's own are deleted by hand.
      const unknown = error instanceof RpcError && error.code === 'git.not_repository';
      if (!unknown) throw error;
      if (existsSync(folder)) {
        if (!this.#ownFolder(folder)) throw error;
        await rm(folder, { recursive: true, force: true, maxRetries: 3 });
      }
    }
    if (aside !== null) await rm(aside, { recursive: true, force: true, maxRetries: 3 });
    if (existsSync(folder) || (aside !== null && existsSync(aside))) {
      throw new Held('The folder is still in use');
    }
    return 'done';
  }

  /** Whether the folder is one the app made for a thread: inside its own worktrees folder. */
  #ownFolder(folder: string): boolean {
    return this.#inside('worktrees', folder);
  }

  /** Whether `folder` lies inside the named folder of the app's data. */
  #inside(name: string, folder: string): boolean {
    const inside = relative(join(this.#o.dataDir, name), folder);
    return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside);
  }

  /** Moves a folder out of the worktrees' way, at once; null when it cannot be moved now. */
  #setAside(id: number, folder: string): string | null {
    if (!existsSync(folder) || !this.#ownFolder(folder)) return null;
    const aside = join(
      this.#o.dataDir,
      'worktrees',
      '.removed',
      `${basename(folder)}-${randomUUID().slice(0, 8)}`,
    );
    // Written down before the move: a quit right after it still finds the folder.
    this.#o.store.setAside(id, aside);
    try {
      mkdirSync(dirname(aside), { recursive: true });
      renameSync(folder, aside);
      return aside;
    } catch {
      this.#o.store.setAside(id, null);
      return null;
    }
  }
}
