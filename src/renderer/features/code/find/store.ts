import type { FoundWords } from '../../../../shared/work';
import { createStore, useStore } from '../../../lib/store';
import { activeThreadId } from '../state';

/** What is looked for in the conversation on screen. */
export interface Finding {
  readonly threadId: string;
  readonly query: string;
  /** The message or answer to stand on first; null: the nearest to what is in view. */
  readonly itemId: string | null;
  /** Counts the times it was asked for: asked again, the field takes the focus again. */
  readonly round: number;
}

const finding = createStore<Finding | null>(null);
let rounds = 0;

export const useFinding = (): Finding | null => useStore(finding);

export function closeFind(): void {
  finding.set(null);
}

/** Opens the find field of the conversation on screen; with words, on where they were found. */
export function openFind(found?: Pick<FoundWords, 'threadId' | 'itemId'>, query?: string): void {
  const threadId = found?.threadId ?? activeThreadId();
  if (threadId === null) return;
  rounds += 1;
  finding.set((now) => ({
    threadId,
    query: query ?? (now?.threadId === threadId ? now.query : ''),
    itemId: found?.itemId ?? null,
    round: rounds,
  }));
}
