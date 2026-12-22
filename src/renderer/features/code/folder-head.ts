import { useEffect, useState } from 'react';
import type { FolderHead } from '../../../shared/git';
import { host } from '../../lib/host';

/** The last reading of each folder: shown at once the next time, while it is read again. */
const known = new Map<string, FolderHead | null>();
/** How many times each folder was seen on another branch or commit than the reading before. */
const moves = new Map<string, number>();
/** What reads each folder again, for the parts that show it. */
const readers = new Map<string, Set<() => void>>();

/** The app itself moved a folder's branch: whoever shows it reads it now. */
export function readFolderHead(folder: string): void {
  for (const read of readers.get(folder) ?? []) read();
}

const same = (a: FolderHead | null | undefined, b: FolderHead | null): boolean =>
  a !== undefined && a?.head === b?.head && a?.branch === b?.branch;

/**
 * What a project folder shows now: the branch checked out there and its
 * commit. A new thread's copy starts from it, so the base control names it and
 * the copy made ahead follows it. Read when the screen shows the folder and
 * again each time the window comes back to the front: the person changes
 * branch and commits outside the app. Undefined until the folder was read
 * once (nothing is said of it before that); null outside a repository or
 * before its first commit.
 */
export function useFolderHead(folder: string | null, on: boolean): FolderHead | null | undefined {
  const [, draw] = useState(0);
  useEffect(() => {
    if (folder === null || !on) return;
    let live = true;
    const read = (): void => {
      host.call('git.head', { folder }).then(
        (head) => {
          if (same(known.get(folder), head)) return;
          if (known.has(folder)) moves.set(folder, (moves.get(folder) ?? 0) + 1);
          known.set(folder, head);
          if (live) draw((count) => count + 1);
        },
        () => undefined,
      );
    };
    read();
    const reading = readers.get(folder) ?? new Set();
    readers.set(folder, reading.add(read));
    window.addEventListener('focus', read);
    return () => {
      live = false;
      reading.delete(read);
      window.removeEventListener('focus', read);
    };
  }, [folder, on]);
  return folder === null ? undefined : known.get(folder);
}

/**
 * Counts the times a folder moved to another branch or commit while the app
 * looked: the copy made ahead is asked for again then. The first reading is
 * not a move (the host reads the folder itself when it makes the copy).
 */
export function folderMoves(folder: string | null): number {
  return folder === null ? 0 : (moves.get(folder) ?? 0);
}

/** How the base control names what the folder shows: its branch, or its commit when detached. */
export function headName(head: FolderHead | null): string | null {
  if (head === null) return null;
  return head.branch ?? head.head.slice(0, 7);
}
