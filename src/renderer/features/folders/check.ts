/**
 * Which candidates are folders: asked of the host in batches, never while an
 * answer is being written, and kept.
 *
 * A candidate on screen says so (`want`). Those of one moment are asked
 * together, in one call per folder they were written in, once the text has
 * been still for a moment; while an answer is still arriving nothing is asked
 * at all. What the host answered is kept for that folder for as long as the
 * app runs, so a thread opened again draws its chips at once. A "no" is asked
 * again when the candidate comes back on screen later: the folder may have
 * been made since.
 *
 * Pure: the host, the clock and what "an answer is arriving" means are given.
 */

/** A folder's absolute path, `false` for what is not a folder, `undefined` while nobody knows. */
export type FolderState = string | false | undefined;

export interface FolderChecksOptions {
  /** For each path, the folder it names or null. One call per batch. */
  readonly ask: (base: string, paths: readonly string[]) => Promise<readonly (string | null)[]>;
  /**
   * Whether an answer was being written on screen since this was last asked: nothing is
   * asked of the host meanwhile. It is asked once as a wait starts (what it saw before then
   * does not count) and once each time the wait is due.
   */
  readonly busy: () => boolean;
  readonly now: () => number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
}

/** The text has been still this long: the candidates of the moment are asked together. */
export const SETTLE_MS = 120;
/** An answer is arriving: looked at again this much later. */
export const BUSY_MS = 150;
/** Asked anyway after this long, so a sign of "arriving" that never ends cannot hold the chips back. */
export const BUSY_LIMIT_MS = 30_000;
/** A "no" older than this is asked again when its candidate is back on screen. */
export const RECHECK_MS = 20_000;
/** Most paths in one call (the host's own limit). */
export const BATCH = 200;
/** Folders (threads) whose answers are kept; the one not used for longest goes first. */
const MAX_BASES = 32;
/** Answers kept for one folder. */
const MAX_KNOWN = 4000;

interface Known {
  readonly value: string | false;
  readonly at: number;
}

interface Base {
  /** The folder as first written, for the host. */
  readonly path: string;
  readonly known: Map<string, Known>;
  readonly waiting: Set<string>;
  readonly asking: Set<string>;
  readonly listeners: Map<string, Set<() => void>>;
}

/** Two spellings of one folder share their answers. */
export function baseKey(base: string): string {
  return base.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

export class FolderChecks {
  readonly #options: FolderChecksOptions;
  readonly #bases = new Map<string, Base>();
  #timer: unknown = null;
  #waitingSince: number | null = null;

  constructor(options: FolderChecksOptions) {
    this.#options = options;
  }

  /** What is known of a candidate, without asking. */
  known(base: string, path: string): FolderState {
    return this.#bases.get(baseKey(base))?.known.get(path)?.value;
  }

  /** A candidate is on screen: asked with the others of the moment unless its answer is fresh. */
  want(base: string, path: string): void {
    const entry = this.#base(base);
    const known = entry.known.get(path);
    if (known !== undefined) {
      if (known.value !== false) return;
      if (this.#options.now() - known.at < RECHECK_MS) return;
    }
    if (entry.asking.has(path) || entry.waiting.has(path)) return;
    entry.waiting.add(path);
    this.#arm(SETTLE_MS);
  }

  /** Records an answer that came another way (a press found the folder gone). */
  set(base: string, path: string, value: string | false): void {
    const entry = this.#base(base);
    this.#keep(entry, path, value);
    this.#tell(entry, path);
  }

  /** Tells `listener` when the answer for a candidate changes. Returns the undo. */
  subscribe(base: string, path: string, listener: () => void): () => void {
    const entry = this.#base(base);
    let set = entry.listeners.get(path);
    if (set === undefined) {
      set = new Set();
      entry.listeners.set(path, set);
    }
    set.add(listener);
    return () => {
      const current = entry.listeners.get(path);
      if (current === undefined) return;
      current.delete(listener);
      if (current.size === 0) entry.listeners.delete(path);
    };
  }

  /** Whether anything waits to be asked or is being asked. */
  get pending(): boolean {
    for (const entry of this.#bases.values()) {
      if (entry.waiting.size > 0 || entry.asking.size > 0) return true;
    }
    return false;
  }

  #base(base: string): Base {
    const key = baseKey(base);
    let entry = this.#bases.get(key);
    if (entry !== undefined) {
      // Used again: last to go.
      this.#bases.delete(key);
      this.#bases.set(key, entry);
      return entry;
    }
    entry = {
      path: base,
      known: new Map(),
      waiting: new Set(),
      asking: new Set(),
      listeners: new Map(),
    };
    this.#bases.set(key, entry);
    if (this.#bases.size > MAX_BASES) {
      for (const [oldKey, old] of this.#bases) {
        // One that is on screen or being asked about is never let go.
        if (old.listeners.size > 0 || old.waiting.size > 0 || old.asking.size > 0) continue;
        this.#bases.delete(oldKey);
        if (this.#bases.size <= MAX_BASES) break;
      }
    }
    return entry;
  }

  #keep(entry: Base, path: string, value: string | false): void {
    entry.known.delete(path);
    entry.known.set(path, { value, at: this.#options.now() });
    if (entry.known.size > MAX_KNOWN) {
      let drop = entry.known.size - Math.floor(MAX_KNOWN / 2);
      for (const key of entry.known.keys()) {
        if (drop-- <= 0) break;
        if (!entry.listeners.has(key)) entry.known.delete(key);
      }
    }
  }

  #tell(entry: Base, path: string): void {
    const listeners = entry.listeners.get(path);
    if (listeners === undefined) return;
    for (const listener of [...listeners]) listener();
  }

  #arm(ms: number): void {
    if (this.#timer !== null) return;
    if (this.#waitingSince === null) {
      this.#waitingSince = this.#options.now();
      // A wait starts here: what was being written before it does not hold it back.
      this.#options.busy();
    }
    this.#timer = this.#options.setTimer(() => {
      this.#timer = null;
      this.#due();
    }, ms);
  }

  #due(): void {
    const since = this.#waitingSince ?? this.#options.now();
    if (this.#options.busy() && this.#options.now() - since < BUSY_LIMIT_MS) {
      this.#arm(BUSY_MS);
      return;
    }
    this.#waitingSince = null;
    for (const entry of this.#bases.values()) {
      if (entry.waiting.size === 0) continue;
      const paths = [...entry.waiting];
      entry.waiting.clear();
      for (let from = 0; from < paths.length; from += BATCH) {
        void this.#ask(entry, paths.slice(from, from + BATCH));
      }
    }
  }

  async #ask(entry: Base, paths: readonly string[]): Promise<void> {
    for (const path of paths) entry.asking.add(path);
    let answers: readonly (string | null)[] | null = null;
    try {
      answers = await this.#options.ask(entry.path, paths);
    } catch {
      // The host could not say (it is restarting, the folder is not open to the app):
      // nothing is known, and the candidates ask again when they are next on screen.
    }
    paths.forEach((path, index) => {
      entry.asking.delete(path);
      if (answers === null) return;
      const before = entry.known.get(path)?.value;
      const value = answers[index] ?? false;
      this.#keep(entry, path, value);
      if (before !== value) this.#tell(entry, path);
    });
  }
}
