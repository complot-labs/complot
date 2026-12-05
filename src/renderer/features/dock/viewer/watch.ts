import type { FilesChanged } from '../../../../shared/files';
import { host } from '../../../lib/host';
import { documents } from './documents';
import { isInside, normalizePath, pathKey } from './paths';

/**
 * Follows the disk while a viewer is on screen: a lease on the folder (the
 * thread's, or the file's own when it lives elsewhere), renewed before it
 * runs out and given back when the last viewer of that folder goes away.
 * With no viewer mounted nothing is watched and no timer runs.
 */

interface Lease {
  readonly folder: string;
  viewers: number;
  /** The host's id for the lease; null until it answered. */
  id: string | null;
  timer: ReturnType<typeof setInterval> | undefined;
  released: boolean;
}

const leases = new Map<string, Lease>();
const listeners = new Map<string, Set<() => void>>();
let offChanged: (() => void) | null = null;

function onChanged(change: FilesChanged): void {
  const changed = new Set(change.paths.map((path) => pathKey(`${change.root}\\${path}`)));
  const touched = (path: string): boolean =>
    change.overflow ? isInside(change.root, path) : changed.has(pathKey(path));
  for (const path of documents.paths()) {
    if (touched(path)) void documents.check(path);
  }
  for (const [key, set] of listeners) {
    if (!touched(key)) continue;
    for (const listener of [...set]) listener();
  }
}

function renew(lease: Lease): void {
  if (lease.released || lease.id === null) return;
  host.call('files.watch', { path: lease.folder, id: lease.id }).catch(() => undefined);
}

/** Watches a folder for as long as the returned function was not called. */
export function watchFolder(folder: string): () => void {
  const key = pathKey(folder);
  let lease = leases.get(key);
  if (lease === undefined) {
    const created: Lease = {
      folder: normalizePath(folder),
      viewers: 0,
      id: null,
      timer: undefined,
      released: false,
    };
    lease = created;
    leases.set(key, created);
    offChanged ??= host.on('files.changed', onChanged);
    host
      .call('files.watch', { path: created.folder })
      .then(({ id, ttlMs }) => {
        if (created.released) {
          host.call('files.unwatch', { id }).catch(() => undefined);
          return;
        }
        created.id = id;
        created.timer = setInterval(() => renew(created), Math.max(5_000, Math.floor(ttlMs / 2)));
      })
      // A folder the app was not given cannot be watched: the viewer still looks when it comes back.
      .catch(() => undefined);
  }
  lease.viewers++;
  const held = lease;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    held.viewers--;
    if (held.viewers > 0) return;
    held.released = true;
    clearInterval(held.timer);
    if (leases.get(key) === held) leases.delete(key);
    if (held.id !== null) host.call('files.unwatch', { id: held.id }).catch(() => undefined);
    if (leases.size === 0) {
      offChanged?.();
      offChanged = null;
    }
  };
}

/** Tells when a file that is not a document (a picture) changed on disk. Returns the undo. */
export function onFileChanged(path: string, listener: () => void): () => void {
  const key = pathKey(path);
  let set = listeners.get(key);
  if (set === undefined) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    const current = listeners.get(key);
    if (current === undefined) return;
    current.delete(listener);
    if (current.size === 0) listeners.delete(key);
  };
}
