/**
 * What the message box holds when the thread it writes to changes.
 *
 * A thread the person goes to shows that thread's own draft. One change is not the person's:
 * a new thread is written in a draft of its own, and a moment after Send the thread that
 * message made takes the draft's place. The keys typed in that moment are already the
 * person's next message to that thread, so the box keeps them, and they become that
 * thread's draft (the draft they were typed in no longer holds them).
 */

export interface ThreadChange {
  /** The thread (or draft) the box wrote to before; null when it wrote to none yet. */
  readonly previous: string | null;
  readonly next: string;
  /** The draft `next` was just made from by this box's own Send, when it was. */
  readonly carriedFrom: string | undefined;
}

/** `keep`: the box keeps what it holds. `load`: it shows `next`'s own draft. */
export function onThreadChange({ previous, next, carriedFrom }: ThreadChange): 'keep' | 'load' {
  return previous !== null && previous !== next && carriedFrom === previous ? 'keep' : 'load';
}
