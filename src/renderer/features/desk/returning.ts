/**
 * The terminals that ran when the app closed come back by themselves as their place is seen: two
 * at a time, the one with the keys first, and never before the window has shown its first picture.
 * One whose page went from the screen while it waited its turn waits for the page again.
 */
import type { DeskTerminal } from '../../../shared/desk';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { afterFirstPicture } from '../shell/first-picture';
import { deskData, putTerminal, showTerminal } from './state';

/** Programs that start at once: a computer has few cores, and each of them reads a lot. */
export const AT_ONCE = 2;
/** One that says nothing for this long lets the next one begin. */
const START_LIMIT_MS = 45_000;

export interface Returning {
  readonly id: string;
  /** Its place stands still: it can be measured. */
  readonly ready: () => boolean;
  readonly size: () => { readonly cols: number; readonly rows: number } | null;
  /** It has the keys. */
  readonly keys: () => boolean;
}

const asked = new Map<string, Returning>();
const under = new Set<string>();

/** Whether its place says that it is on its way, though nothing runs in it yet. */
export const isComing = (terminal: DeskTerminal): boolean =>
  terminal.state === 'asleep' && terminal.returns === 'soon';

/** Its place is on screen: it comes back when its turn does. Returns the way to take it back. */
export function askBack(one: Returning): () => void {
  asked.set(one.id, one);
  const undo = afterFirstPicture(nextBack);
  return () => {
    undo();
    if (asked.get(one.id) === one) asked.delete(one.id);
  };
}

/** Starts the next ones there is a turn for: called again when a place has settled. */
export function nextBack(): void {
  while (under.size < AT_ONCE) {
    const ready = [...asked.values()].filter((one) => !under.has(one.id) && one.ready());
    const next = ready.find((one) => one.keys()) ?? ready[0];
    if (next === undefined) return;
    asked.delete(next.id);
    begin(next);
  }
}

function begin({ id, size }: Returning): void {
  let answered = false;
  under.add(id);
  const over = (): void => {
    off();
    clearTimeout(limit);
    if (under.delete(id)) nextBack();
  };
  const look = (): void => {
    if (answered && deskData.get().terminals.get(id)?.state !== 'starting') over();
  };
  const off = deskData.subscribe(look);
  const limit = setTimeout(over, START_LIMIT_MS);
  host
    .call('desk.comeBack', { id, ...size() })
    .then(putTerminal, (error: unknown) => {
      reportError('error', error);
      // Its place offers the press instead.
      if (deskData.get().terminals.get(id)?.returns !== undefined) {
        showTerminal(id, { returns: 'room' });
      }
    })
    .finally(() => {
      answered = true;
      look();
    });
}

/** Forgets everything (tests). */
export function resetReturning(): void {
  asked.clear();
  under.clear();
}
