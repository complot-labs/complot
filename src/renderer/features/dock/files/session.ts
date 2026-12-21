import type { DirectoryListing, FilesChanged } from '../../../../shared/files';
import type { FileChange } from '../../../../shared/git';
import { createStore, type Store } from '../../../lib/store';
import {
  affected,
  closed,
  closedAll,
  emptyTree,
  entryOf,
  keyOf,
  type Marks,
  marksOf,
  moved,
  NO_MARKS,
  opened,
  relativeOf,
  rememberedOpen,
  revealStep,
  sameMarks,
  samePath,
  type Tree,
  type Wanted,
  wanted,
  withError,
  withListing,
  withoutListings,
} from './tree';

/**
 * The tree of one Files tab while the app runs: what was listed, what is
 * open, which row is selected, where the list was scrolled to. The tab's body
 * is unmounted whenever another tab is in front, so all of that lives here
 * and the tree is back at once when the tab returns. Nothing here runs by
 * itself: the tab drives it while it is on screen.
 */

/** Where listings and statuses come from: the host in the app, a stand-in in tests. */
export interface FilesSource {
  list(path: string): Promise<DirectoryListing>;
  status(folder: string): Promise<StatusLike>;
}

export interface StatusLike {
  readonly root: string;
  readonly files: readonly FileChange[];
}

export interface FilesView {
  readonly tree: Tree;
  /** The selected row. */
  readonly active: string | null;
  readonly marks: Marks;
  /** A row to bring into view, with a number that changes each time it is asked for. */
  readonly seek: {
    readonly key: string;
    readonly turn: number;
    /** A folder that was opened to show what it holds: room for some of it is brought into view too. */
    readonly opened?: boolean;
  } | null;
}

/** Changed folders are listed again this long after the change, so a burst is one listing. */
const RELOAD_AFTER_MS = 250;
/**
 * Listings asked of the host at once. Each one costs the host a walk of the
 * folder and a question to git, so a tree with many open folders comes back
 * a few at a time instead of all together.
 */
const LISTINGS_AT_ONCE = 3;
/** Git is asked once the changes have been quiet this long… */
const MARKS_QUIET_MS = 500;
/** …and no later than this after the first of them. */
const MARKS_LATEST_MS = 3000;

let source: FilesSource | null = null;

export function setFilesSource(next: FilesSource | null): void {
  source = next;
}

const reason = (error: unknown): string =>
  error instanceof Error && error.message !== '' ? error.message : String(error);

export class FilesSession {
  readonly root: string;
  readonly store: Store<FilesView>;
  /** Where the list was scrolled to when the tab last left the screen. */
  scrollTop = 0;
  /** Whether the folder is inside a git repository: marks exist only then. */
  repository: boolean;
  /** The last request to show something that the tab answered; it hears the same one each time it returns. */
  answered: object | null = null;

  /**
   * The folders being listed: waiting for their turn, under way, or under
   * way and already out of date (the folder changed again meanwhile).
   */
  readonly #loading = new Map<string, 'waiting' | 'listing' | 'stale'>();
  readonly #reloads = new Map<string, string>();
  #listing = 0;
  readonly #queue: (() => void)[] = [];
  #reloadTimer: ReturnType<typeof setTimeout> | undefined;
  #marksTimer: ReturnType<typeof setTimeout> | undefined;
  #marksDue: number | null = null;
  #marksBusy = false;
  #marksAgain = false;
  /** A status arrived by itself since the marks were last due: someone watches the repository. */
  #told = false;
  #reveal: { readonly key: string; readonly open: boolean } | null = null;
  #turn = 0;

  constructor(root: string, repository: boolean, open: Iterable<string> = []) {
    this.root = root;
    this.repository = repository;
    this.store = createStore<FilesView>({
      tree: emptyTree(root, open),
      active: null,
      marks: NO_MARKS,
      seek: null,
    });
  }

  get view(): FilesView {
    return this.store.get();
  }

  // ------------------------------------------------------------ the person

  select(key: string | null): void {
    this.store.set((view) => (view.active === key ? view : { ...view, active: key }));
  }

  /** Selects a row and brings it into view. */
  show(key: string): void {
    this.store.set((view) => ({ ...view, active: key, seek: { key, turn: ++this.#turn } }));
  }

  open(key: string): void {
    this.#change((tree) => opened(tree, key));
  }

  close(key: string): void {
    this.#change((tree) => closed(tree, key));
  }

  toggle(key: string): void {
    this.#change((tree) => (tree.open.has(key) ? closed(tree, key) : opened(tree, key)));
  }

  collapseAll(): void {
    this.#change(closedAll);
  }

  /** Lists folders again, at once: after something the person did to them, or to try once more. */
  reload(keys: readonly string[]): void {
    const tree = this.view.tree;
    for (const key of keys) {
      const folder = tree.folders.get(key);
      const path = folder?.path ?? (key === '' ? this.root : entryOf(tree, key)?.path);
      if (path !== undefined) void this.#load({ key, path }, true);
    }
  }

  /** What was open under a renamed folder stays open under its new name. */
  renamed(from: string, to: string): void {
    this.#change((tree) => moved(tree, from, to));
    this.store.set((view) => (view.active === from ? { ...view, active: to } : view));
  }

  /**
   * Shows a path of the tree: opens the folders above it as their listings
   * arrive, then selects it. It stops at a heavy folder that is closed. With
   * `open`, a path that is a folder is opened as well.
   */
  reveal(relative: string, open = false): void {
    const key = keyOf(relative);
    if (key === '') return;
    this.#reveal = { key, open };
    this.#pump();
  }

  // --------------------------------------------------------------- the disk

  /** The watcher saw changes under the root. */
  changed(change: Pick<FilesChanged, 'paths' | 'overflow'>): void {
    const { reload, forget } = affected(this.view.tree, change);
    if (forget.length > 0) this.#change((tree) => withoutListings(tree, forget));
    for (const item of reload) this.#reloads.set(item.key, item.path);
    if (this.#reloads.size > 0 && this.#reloadTimer === undefined) {
      this.#reloadTimer = setTimeout(() => this.#flushReloads(), RELOAD_AFTER_MS);
    }
    this.#scheduleMarks();
  }

  /**
   * The tab is on screen again (or for the first time): nothing was watched
   * meanwhile, so everything on show is listed again and git is asked anew.
   */
  refresh(): void {
    const { reload, forget } = affected(this.view.tree, { paths: [], overflow: true });
    if (forget.length > 0) this.#change((tree) => withoutListings(tree, forget));
    for (const item of reload) void this.#load(item, true);
    this.#pump();
    void this.refreshMarks();
  }

  /** A status of some repository arrived by itself. Ours when its root holds the tree. */
  heard(status: StatusLike): void {
    if (!this.repository || relativeOf(status.root, this.root) === null) return;
    this.#told = true;
    this.#setMarks(marksOf(this.root, status));
  }

  async refreshMarks(): Promise<void> {
    if (!this.repository || source === null) {
      this.#setMarks(NO_MARKS);
      return;
    }
    if (this.#marksBusy) {
      this.#marksAgain = true;
      return;
    }
    this.#marksBusy = true;
    try {
      const status = await source.status(this.root);
      if (this.repository) this.#setMarks(marksOf(this.root, status));
    } catch {
      // Git could not answer just now (a lock, a repository being rewritten): the marks stay as they were.
    } finally {
      this.#marksBusy = false;
      if (this.#marksAgain) {
        this.#marksAgain = false;
        void this.refreshMarks();
      }
    }
  }

  /** The tab left the screen: nothing of it may run until it is back. */
  rest(): void {
    clearTimeout(this.#reloadTimer);
    clearTimeout(this.#marksTimer);
    this.#reloadTimer = undefined;
    this.#marksTimer = undefined;
    this.#marksDue = null;
    this.#reloads.clear();
  }

  // ---------------------------------------------------------------- inside

  #change(change: (tree: Tree) => Tree): void {
    this.store.set((view) => {
      const tree = change(view.tree);
      return tree === view.tree ? view : { ...view, tree };
    });
    this.#pump();
  }

  /** Moves a reveal forward, then asks for every open folder on show that is not listed yet. */
  #pump(): void {
    if (this.#reveal !== null) {
      const { key, open } = this.#reveal;
      const step = revealStep(this.view.tree, key, open);
      if (step.done) this.#reveal = null;
      this.store.set((view) => {
        const active = step.done && step.select !== null ? step.select : view.active;
        const seek =
          step.done && step.select !== null
            ? { key: step.select, turn: ++this.#turn, opened: open && step.select === key }
            : view.seek;
        return step.tree === view.tree && active === view.active && seek === view.seek
          ? view
          : { ...view, tree: step.tree, active, seek };
      });
    }
    for (const item of wanted(this.view.tree)) void this.#load(item, false);
  }

  /**
   * Lists one folder. `fresh` says the folder may have changed since a
   * listing of it was asked for, so one that is on its way is asked for again
   * when it arrives; a folder that is merely wanted waits for the one on its way.
   */
  async #load(item: Wanted, fresh: boolean): Promise<void> {
    if (source === null) return;
    const state = this.#loading.get(item.key);
    if (state !== undefined) {
      if (fresh && state === 'listing') this.#loading.set(item.key, 'stale');
      return;
    }
    this.#loading.set(item.key, 'waiting');
    let listing: DirectoryListing | null = null;
    let failure = '';
    // A place among the listings under way: taken when one is free, else handed over by the next that ends.
    if (this.#listing < LISTINGS_AT_ONCE) this.#listing++;
    else await new Promise<void>((resolve) => this.#queue.push(resolve));
    this.#loading.set(item.key, 'listing');
    try {
      listing = await source.list(item.path);
    } catch (error) {
      failure = reason(error);
    }
    const next = this.#queue.shift();
    if (next === undefined) this.#listing--;
    else next();
    const again = this.#loading.get(item.key) === 'stale';
    this.#loading.delete(item.key);
    if (again) {
      void this.#load(item, false);
      return;
    }
    this.#change((tree) => {
      // The folder went away while it was being read.
      if (item.key !== '' && entryOf(tree, item.key)?.kind !== 'dir') return tree;
      return listing === null
        ? withError(tree, item.key, item.path, failure)
        : withListing(tree, item.key, listing);
    });
  }

  #flushReloads(): void {
    this.#reloadTimer = undefined;
    const items = [...this.#reloads].map(([key, path]) => ({ key, path }));
    this.#reloads.clear();
    for (const item of items) void this.#load(item, true);
  }

  #scheduleMarks(): void {
    if (!this.repository) return;
    const now = Date.now();
    if (this.#marksDue === null) {
      this.#marksDue = now + MARKS_LATEST_MS;
      this.#told = false;
    }
    clearTimeout(this.#marksTimer);
    const wait = Math.max(0, Math.min(MARKS_QUIET_MS, this.#marksDue - now));
    this.#marksTimer = setTimeout(() => {
      this.#marksTimer = undefined;
      this.#marksDue = null;
      // Whoever watches the repository already told us what changed.
      if (!this.#told) void this.refreshMarks();
    }, wait);
  }

  #setMarks(marks: Marks): void {
    this.store.set((view) => (sameMarks(view.marks, marks) ? view : { ...view, marks }));
  }
}

/** The sessions kept, the most recent last. A thread that is long gone lets go of its tree. */
const KEEP = 8;
const sessions = new Map<string, FilesSession>();

/**
 * The session of a tab (`id` names the thread and the tab). A tab whose
 * folder changed starts over. `remembered` is what the tab kept across a
 * restart: the folders that were open.
 */
export function sessionFor(
  id: string,
  root: string,
  repository: boolean,
  remembered: unknown,
): FilesSession {
  const existing = sessions.get(id);
  sessions.delete(id);
  if (existing !== undefined && samePath(existing.root, root)) {
    existing.repository = repository;
    sessions.set(id, existing);
    return existing;
  }
  existing?.rest();
  const session = new FilesSession(root, repository, rememberedOpen(remembered));
  sessions.set(id, session);
  for (const old of sessions.keys()) {
    if (sessions.size <= KEEP) break;
    sessions.get(old)?.rest();
    sessions.delete(old);
  }
  return session;
}

export function resetSessions(): void {
  for (const session of sessions.values()) session.rest();
  sessions.clear();
}
