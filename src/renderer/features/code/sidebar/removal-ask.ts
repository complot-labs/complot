/**
 * What is asked before threads are deleted, apart from how it is drawn (`RemovalQuestion`): the
 * words the app knows at once, what the disk says after, and a yes that may come before it.
 */
import { createStore } from '../../../lib/store';

/** What goes with the threads besides their conversations, read from disk. */
export interface Lost {
  /** Worktrees of their own. */
  readonly worktrees: number;
  /** Uncommitted files in those worktrees. */
  readonly files: number;
  /** Worktrees git could not read: what they hold is not known. */
  readonly unknown: number;
}

export interface RemovalAsk {
  /** The question, with the thing named. */
  readonly title: string;
  /** What goes, in one line, for a count of worktrees. */
  readonly body: (worktrees: number) => string;
  /** The worktrees the app knows of: the question is whole from its first frame. */
  readonly worktrees: number;
  /**
   * What those worktrees hold, read from disk now. Its line has its place from the first frame.
   * Null: nothing can be lost but what `body` says.
   */
  readonly check: Promise<Lost> | null;
  /** The line about uncommitted files, for what was read. */
  readonly lost: (lost: Lost) => string;
  /** The same line while the disk is read. */
  readonly checking: string;
  readonly confirmLabel: string;
}

interface Pending extends RemovalAsk {
  /** Which question this is, counted from the first. */
  readonly id: number;
  readonly open: boolean;
  /** Null while the disk is read. */
  readonly read: Lost | null;
  /** The person said yes before the disk answered. */
  readonly early: boolean;
  readonly resolve: (confirmed: boolean) => void;
}

/** The question on screen; `RemovalQuestion` draws it. */
export const pending = createStore<Pending | null>(null);
let asked = 0;

export function close(resolve: (confirmed: boolean) => void, confirmed: boolean): void {
  resolve(confirmed);
  // The words stay while the panel fades out.
  pending.set((now) => (now !== null && now.resolve === resolve ? { ...now, open: false } : now));
}

/** How long a yes waits for the disk before the question says it does not know. */
export const EARLY_WAIT_MS = 2500;

/** What is written when these worktrees could not be read: that any of them may hold files. */
const unread = (worktrees: number): Lost => ({ worktrees, files: 0, unknown: worktrees });

/** Something would be lost, or it is not known. */
export const holds = (read: Lost): boolean => read.files + read.unknown > 0;

/**
 * Asks before threads are deleted, at once: the words come from what the app knows, and the line
 * about uncommitted files fills in place from what the disk says. The button works from the first
 * frame. A yes given before the disk answered is a yes to what was written then: with nothing
 * uncommitted it goes ahead by itself; with files that would be lost, or a disk that does not
 * answer in time, the question stays, says so in the full ink, and the same button asks again.
 * Nothing uncommitted is ever deleted without having been named. A disk that cannot be read at all
 * is the same as one that takes too long: the question never closes under the hand, it says that
 * it does not know.
 */
export function askRemoval(ask: RemovalAsk): Promise<boolean> {
  pending.get()?.resolve(false);
  return new Promise((resolve) => {
    pending.set({ ...ask, id: ++asked, open: true, read: null, early: false, resolve });
    const show = (read: Lost): void => {
      const now = pending.get();
      if (now === null || now.resolve !== resolve) return;
      pending.set({ ...now, read, early: false });
      if (now.early && now.open && !holds(read)) close(resolve, true);
    };
    ask.check?.then(show, () => show(unread(ask.worktrees)));
  });
}

/** The person said yes: at once when the words are whole, else as soon as they are. */
export function agreeToRemoval(): void {
  const now = pending.get();
  if (now === null || !now.open || now.early) return;
  if (now.check === null || now.read !== null) {
    close(now.resolve, true);
    return;
  }
  const { id, worktrees } = now;
  pending.set({ ...now, early: true });
  setTimeout(() => {
    const later = pending.get();
    if (later === null || later.id !== id || !later.early) return;
    // No answer in time: what it holds is not known, and that is what is written.
    pending.set({ ...later, early: false, read: unread(worktrees) });
  }, EARLY_WAIT_MS);
}
