import { useEffect, useState } from 'react';
import type { FolderHead } from '../../../shared/git';
import { host } from '../../lib/host';

interface Reading {
  readonly folder: string;
  readonly head: FolderHead | null;
}

/**
 * What a project folder shows now: the branch checked out there and its
 * commit. A new thread's copy starts from it, so the base control names it and
 * the copy made ahead follows it. Read when the screen shows the folder and
 * again each time the window comes back to the front: the person changes
 * branch and commits outside the app. Null until read, or outside a repository.
 */
export function useFolderHead(folder: string | null, on: boolean): FolderHead | null {
  const [reading, setReading] = useState<Reading | null>(null);
  useEffect(() => {
    if (folder === null || !on) return;
    let live = true;
    const read = (): void => {
      host.call('git.head', { folder }).then(
        (head) => {
          if (!live) return;
          setReading((before) =>
            before !== null &&
            before.folder === folder &&
            before.head?.head === head?.head &&
            before.head?.branch === head?.branch
              ? before
              : { folder, head },
          );
        },
        () => undefined,
      );
    };
    read();
    window.addEventListener('focus', read);
    return () => {
      live = false;
      window.removeEventListener('focus', read);
    };
  }, [folder, on]);
  return reading !== null && reading.folder === folder ? reading.head : null;
}

/** How the base control names what the folder shows: its branch, or its commit when detached. */
export function headName(head: FolderHead | null): string | null {
  if (head === null) return null;
  return head.branch ?? head.head.slice(0, 7);
}
