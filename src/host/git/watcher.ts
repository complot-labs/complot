import { type FSWatcher, watch } from 'node:fs';
import { join } from 'node:path';
import type { RepoPaths } from './repo';
import type { GitRunner } from './runner';
import { samePath } from './validate';

/**
 * One recursive file-system watcher per working tree. Changes inside ignored
 * folders, `node_modules` and git's object store are dropped; the rest are
 * debounced into one "something changed" call per burst.
 */

const QUIET_MS = 300;
const MAX_WAIT_MS = 2000;
const GIT_STATE =
  /^(HEAD|ORIG_HEAD|index|packed-refs|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|BISECT_LOG|config|refs([\\/].*)?|rebase-merge([\\/].*)?|rebase-apply([\\/].*)?)$/;

/** The index changes with every `git add`; what branches, remotes and commits are does not. */
const INDEX_ONLY = /^index$/;

interface Entry {
  readonly paths: RepoPaths;
  readonly watchers: FSWatcher[];
  ignored: string[];
  refs: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  firstAt: number;
  /** Something of git's own changed in this burst: a branch, a commit, the settings. */
  gitMoved: boolean;
}

export class TreeWatcher {
  readonly #entries = new Map<string, Entry>();
  readonly #git: GitRunner;
  readonly #onChange: (root: string, gitMoved: boolean) => void;
  readonly #onError: (root: string, error: unknown) => void;

  constructor(
    git: GitRunner,
    /** `gitMoved`: not only files changed, but what git itself holds (a commit, a fetch). */
    onChange: (root: string, gitMoved: boolean) => void,
    onError: (root: string, error: unknown) => void,
  ) {
    this.#git = git;
    this.#onChange = onChange;
    this.#onError = onError;
  }

  get roots(): string[] {
    return [...this.#entries.values()].map((entry) => entry.paths.root);
  }

  /** Starts watching (or adds a reference); the returned function releases it. */
  watch(paths: RepoPaths): () => void {
    const key = paths.root.toLowerCase();
    let entry = this.#entries.get(key);
    if (entry === undefined) {
      entry = {
        paths,
        watchers: [],
        ignored: [],
        refs: 0,
        timer: undefined,
        firstAt: 0,
        gitMoved: false,
      };
      this.#entries.set(key, entry);
      this.#start(entry);
    }
    entry.refs++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.#entries.get(key);
      if (current === undefined) return;
      current.refs--;
      if (current.refs <= 0) this.#stop(key, current);
    };
  }

  stopAll(): void {
    for (const [key, entry] of this.#entries) this.#stop(key, entry);
  }

  #start(entry: Entry): void {
    const { root, gitDir, commonDir } = entry.paths;
    const add = (path: string, recursive: boolean, relativeTo: 'tree' | 'git'): void => {
      try {
        const watcher = watch(path, { recursive, persistent: false }, (_event, filename) => {
          this.#event(entry, relativeTo, filename === null ? null : String(filename));
        });
        watcher.on('error', (error) => this.#onError(root, error));
        entry.watchers.push(watcher);
      } catch (error) {
        this.#onError(root, error);
      }
    };
    add(root, true, 'tree');
    // A linked worktree keeps its git state outside the tree: watch it too.
    if (!samePath(join(root, '.git'), gitDir)) {
      add(gitDir, false, 'git');
      add(commonDir, false, 'git');
      add(join(commonDir, 'refs'), true, 'git');
    }
    void this.#loadIgnored(entry);
  }

  async #loadIgnored(entry: Entry): Promise<void> {
    try {
      const fields = await this.#git.nulFields(
        entry.paths.root,
        ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
        { noOptionalLocks: true, timeoutMs: 30_000 },
      );
      entry.ignored = fields
        .filter((field) => field.endsWith('/'))
        .map((field) => field.toLowerCase());
    } catch {
      entry.ignored = [];
    }
  }

  #event(entry: Entry, relativeTo: 'tree' | 'git', filename: string | null): void {
    if (filename !== null) {
      const path = filename.replaceAll('\\', '/');
      if (relativeTo === 'tree') {
        if (path === '.git' || path.startsWith('.git/')) {
          if (!GIT_STATE.test(path.slice(5))) return;
          if (!INDEX_ONLY.test(path.slice(5))) entry.gitMoved = true;
        } else {
          const lower = path.toLowerCase();
          if (lower.split('/').includes('node_modules')) return;
          if (entry.ignored.some((folder) => lower.startsWith(folder))) return;
          if (lower.endsWith('.gitignore')) void this.#loadIgnored(entry);
        }
      } else if (path.endsWith('.lock') || path.startsWith('objects') || path.startsWith('logs')) {
        return;
      } else if (!INDEX_ONLY.test(path)) entry.gitMoved = true;
    } else entry.gitMoved = true;
    const now = Date.now();
    if (entry.timer === undefined) entry.firstAt = now;
    clearTimeout(entry.timer);
    const wait = Math.max(0, Math.min(QUIET_MS, entry.firstAt + MAX_WAIT_MS - now));
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      const { gitMoved } = entry;
      entry.gitMoved = false;
      this.#onChange(entry.paths.root, gitMoved);
    }, wait);
  }

  #stop(key: string, entry: Entry): void {
    clearTimeout(entry.timer);
    for (const watcher of entry.watchers) watcher.close();
    this.#entries.delete(key);
  }
}
