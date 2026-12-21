/**
 * A Code thread changing tool or model, and the explicit hand-off to a new thread.
 *
 * `moveThread`: the thread goes on in place (`limits.moveThread`). Nothing to show here: the
 * thread's own quiet line says on what it goes on ("Now on <tool> · <model>", or "From the next
 * message: …" while a turn finishes), and the composer shows the new tool once it holds it.
 *
 * `handOffThread`: the person's own named act, a new thread on another tool with a brief of this
 * one (`limits.handOff`); it opens, and the old thread keeps a line pointing to it.
 */
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { toast } from '../../ui';
import { openThing } from '../notify/seams';
import { limitStrings } from './strings';

const words = () => currentStrings(limitStrings);

export function failed(error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  toast({ text: `${words().failed}: ${reason}`, tone: 'error' });
}

const chains = new Map<string, Promise<unknown>>();

/**
 * A thread's changes of tool, model and controls reach the host in the order they were made: a
 * model, then the effort that model takes, never the other way round (the effort would be
 * checked against the model before it).
 */
export function inOrder<T>(threadId: string, work: () => Promise<T>): Promise<T> {
  const before = chains.get(threadId) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(work);
  chains.set(threadId, next);
  next
    .finally(() => {
      if (chains.get(threadId) === next) chains.delete(threadId);
    })
    .catch(() => undefined);
  return next;
}

/** Rejects when the host refused; the caller says it. */
export function requestMove(
  threadId: string,
  providerId: string,
  model: string | null = null,
): Promise<unknown> {
  return inOrder(threadId, () => host.call('limits.moveThread', { threadId, providerId, model }));
}

/** False when it failed (said in a toast). */
export async function moveThread(
  threadId: string,
  providerId: string,
  model: string | null = null,
): Promise<boolean> {
  try {
    await requestMove(threadId, providerId, model);
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}

export async function handOffThread(
  threadId: string,
  providerId: string,
  tool: string,
): Promise<void> {
  try {
    const result = await host.call('limits.handOff', { threadId, providerId, reason: 'switch' });
    openThing({ kind: 'thread', threadId: result.threadId });
    toast({
      id: `limits:${threadId}`,
      text: words().handedOff(tool),
      action: {
        label: words().open,
        run: () => openThing({ kind: 'thread', threadId: result.threadId }),
      },
    });
  } catch (error) {
    failed(error);
  }
}
