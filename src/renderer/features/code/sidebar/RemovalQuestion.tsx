import { useRef } from 'react';
import { useStrings } from '../../../lib/i18n';
import { createStore, useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { Dialog } from '../../../ui/Dialog';
import { uiStrings } from '../../../ui/strings';

/** What goes with the threads besides their conversations, read from disk. */
export interface Lost {
  /** Worktrees of their own. */
  readonly worktrees: number;
  /** Uncommitted files in those worktrees. */
  readonly files: number;
}

export interface RemovalAsk {
  /** The question, with the thing named. */
  readonly title: string;
  /** What goes, in one line, for a count of worktrees. */
  readonly body: (worktrees: number) => string;
  /** The worktrees the app knows of: the question is whole from its first frame. */
  readonly worktrees: number;
  /**
   * What those worktrees hold, read from disk now. Its line has its place from the first
   * frame and the confirm button waits for it. Null: nothing can be lost but what `body` says.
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
  readonly resolve: (confirmed: boolean) => void;
}

const pending = createStore<Pending | null>(null);
let asked = 0;

/** The words keep the room they first took: whatever the disk says, the box does not move. */
function keepRoom(element: HTMLSpanElement | null): void {
  if (element !== null) element.style.minHeight = `${element.offsetHeight}px`;
}

function close(resolve: (confirmed: boolean) => void, confirmed: boolean): void {
  resolve(confirmed);
  // The words stay while the panel fades out.
  pending.set((now) => (now !== null && now.resolve === resolve ? { ...now, open: false } : now));
}

/**
 * Asks before threads are deleted, at once: the words come from what the app knows, the line
 * about uncommitted files fills in place from what the disk says, and nothing can be confirmed
 * before it has. A count that cannot be read closes the question: nothing is deleted on a guess.
 */
export function askRemoval(ask: RemovalAsk): Promise<boolean> {
  pending.get()?.resolve(false);
  return new Promise((resolve) => {
    pending.set({ ...ask, id: ++asked, open: true, read: null, resolve });
    ask.check?.then(
      (read) => {
        pending.set((now) => (now !== null && now.resolve === resolve ? { ...now, read } : now));
      },
      () => close(resolve, false),
    );
  });
}

/** Mounted once, by the sidebar. */
export function RemovalQuestion() {
  const s = useStrings(uiStrings);
  const current = useStore(pending);
  const cancel = useRef<HTMLButtonElement>(null);
  if (current === null) return null;
  const answer = (confirmed: boolean): void => close(current.resolve, confirmed);
  const waiting = current.check !== null && current.read === null;
  const worktrees = current.read?.worktrees ?? current.worktrees;
  return (
    <Dialog
      open={current.open}
      // It closes only through one of its two buttons or Escape, as every such question does.
      onOpenChange={(open, reason) => {
        if (!open && reason !== 'outside-press') answer(false);
      }}
      title={current.title}
      description={
        <span key={current.id} ref={keepRoom} className="code-removal-words">
          {current.body(worktrees)}
          {current.check !== null && worktrees > 0 && (
            <span
              className="code-removal-lost"
              data-lost={current.read !== null && current.read.files > 0 ? '' : undefined}
            >
              {current.read === null ? current.checking : current.lost(current.read)}
            </span>
          )}
        </span>
      }
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} size={36} onClick={() => answer(false)}>
            {s.cancel}
          </Button>
          <Button size={36} variant="danger" fill loading={waiting} onClick={() => answer(true)}>
            {current.confirmLabel}
          </Button>
        </>
      }
    />
  );
}
