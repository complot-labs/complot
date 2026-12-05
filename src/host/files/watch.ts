import { randomUUID } from 'node:crypto';
import { type FSWatcher, watch } from 'node:fs';
import type { Logger } from '../../node/log';
import type { FilesChanged } from '../../shared/files';
import { HEAVY_FOLDERS } from './list';

/**
 * One recursive watcher per root, shared by everyone watching it. A watch is a
 * lease: the renderer renews it before it runs out, and stops renewing (or
 * unwatches) when nobody looks or the window is hidden, so watchers never
 * outlive their audience. Events are coalesced; changes inside heavy folders
 * (`node_modules`, `.git`…) are dropped.
 */

export const LEASE_MS = 90_000;
const COALESCE_MS = 150;
const MAX_PATHS = 500;

interface RootWatch {
  readonly root: string;
  watcher: FSWatcher | null;
  readonly leases: Set<string>;
  readonly paths: Set<string>;
  overflow: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export function isHeavyPath(relative: string): boolean {
  for (const segment of relative.split(/[\\/]/)) {
    if (HEAVY_FOLDERS.has(segment.toLowerCase())) return true;
  }
  return false;
}

export interface WatcherOptions {
  readonly log: Logger;
  readonly emit: (change: FilesChanged) => void;
  /** Called on every change so caches of that root can be dropped. */
  readonly onChange?: (root: string) => void;
}

export class Watchers {
  readonly #options: WatcherOptions;
  readonly #roots = new Map<string, RootWatch>();
  readonly #leases = new Map<string, { key: string; timer: ReturnType<typeof setTimeout> }>();

  constructor(options: WatcherOptions) {
    this.#options = options;
  }

  get activeRoots(): number {
    return [...this.#roots.values()].filter((entry) => entry.watcher !== null).length;
  }

  /** Starts or renews a lease on a root. */
  watch(root: string, id?: string): { id: string; ttlMs: number } {
    const key = root.toLowerCase();
    const existing = id === undefined ? undefined : this.#leases.get(id);
    if (existing !== undefined && existing.key === key) {
      clearTimeout(existing.timer);
      existing.timer = this.#expire(id as string);
      return { id: id as string, ttlMs: LEASE_MS };
    }
    if (existing !== undefined && id !== undefined) this.unwatch(id);
    const leaseId = id ?? randomUUID();
    let entry = this.#roots.get(key);
    if (entry === undefined) {
      entry = {
        root,
        watcher: null,
        leases: new Set(),
        paths: new Set(),
        overflow: false,
        timer: undefined,
      };
      this.#roots.set(key, entry);
    }
    entry.leases.add(leaseId);
    this.#leases.set(leaseId, { key, timer: this.#expire(leaseId) });
    if (entry.watcher === null) this.#start(entry);
    return { id: leaseId, ttlMs: LEASE_MS };
  }

  unwatch(id: string): void {
    const lease = this.#leases.get(id);
    if (lease === undefined) return;
    clearTimeout(lease.timer);
    this.#leases.delete(id);
    const entry = this.#roots.get(lease.key);
    if (entry === undefined) return;
    entry.leases.delete(id);
    if (entry.leases.size === 0) this.#stop(lease.key, entry);
  }

  stopAll(): void {
    for (const id of [...this.#leases.keys()]) this.unwatch(id);
  }

  #expire(id: string): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.unwatch(id), LEASE_MS);
    timer.unref();
    return timer;
  }

  #start(entry: RootWatch): void {
    try {
      entry.watcher = watch(entry.root, { recursive: true }, (_event, filename) => {
        this.#onEvent(entry, filename === null ? null : String(filename));
      });
      entry.watcher.on('error', (error) => {
        this.#options.log.warn('watcher stopped', { error });
        entry.overflow = true;
        this.#schedule(entry);
        entry.watcher?.close();
        entry.watcher = null;
      });
    } catch (error) {
      this.#options.log.warn('could not watch folder', { error });
      entry.watcher = null;
    }
  }

  #stop(key: string, entry: RootWatch): void {
    clearTimeout(entry.timer);
    entry.watcher?.close();
    entry.watcher = null;
    this.#roots.delete(key);
  }

  #onEvent(entry: RootWatch, filename: string | null): void {
    if (filename === null) {
      entry.overflow = true;
    } else {
      if (isHeavyPath(filename)) return;
      if (entry.paths.size >= MAX_PATHS) entry.overflow = true;
      else entry.paths.add(filename.replace(/\\/g, '/'));
    }
    this.#schedule(entry);
  }

  #schedule(entry: RootWatch): void {
    if (entry.timer !== undefined) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      const overflow = entry.overflow;
      const paths = overflow ? [] : [...entry.paths];
      entry.paths.clear();
      entry.overflow = false;
      this.#options.onChange?.(entry.root);
      this.#options.emit({ root: entry.root, paths, overflow });
    }, COALESCE_MS);
  }
}
