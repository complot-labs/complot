import type { PreviewState, PreviewTarget } from '../../../../shared/preview';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';

/**
 * What this window knows of each thread's preview: what it shows, whether
 * the person closed it, the turns it was decided for (the footer of those
 * turns offers it), and whether something new waits in its tab unseen.
 */

export interface ThreadPreview {
  readonly target: PreviewTarget | null;
  readonly closed: boolean;
  /** Turns the preview was decided for, the latest last (bounded). */
  readonly turns: readonly string[];
  /** Something new arrived while the person was typing in another tab of the panel. */
  readonly marked: boolean;
}

const TURNS = 50;
const EMPTY: ThreadPreview = { target: null, closed: false, turns: [], marked: false };

const previews = createStore<ReadonlyMap<string, ThreadPreview>>(new Map());
const asking = new Map<string, Promise<ThreadPreview>>();
/** Threads whose preview the host already told this window. */
const loaded = new Set<string>();

export function previewOf(threadId: string): ThreadPreview | undefined {
  return previews.get().get(threadId);
}

export function usePreviewOf(threadId: string | null): ThreadPreview | undefined {
  const map = useStore(previews);
  return threadId === null ? undefined : map.get(threadId);
}

export function changePreview(
  threadId: string,
  change: (current: ThreadPreview) => ThreadPreview,
): void {
  previews.set((map) => {
    const current = map.get(threadId) ?? EMPTY;
    const next = change(current);
    return next === current ? map : new Map(map).set(threadId, next);
  });
}

const withTurn = (turns: readonly string[], turnId: string | null): readonly string[] =>
  turnId === null || turns.at(-1) === turnId
    ? turns
    : [...turns.filter((id) => id !== turnId), turnId].slice(-TURNS);

/** Takes what the host said of a thread. */
export function putState(state: PreviewState): void {
  changePreview(state.threadId, (current) => ({
    ...current,
    target: state.target,
    closed: state.closed,
    turns: withTurn(current.turns, state.turnId),
  }));
}

export function noteTarget(threadId: string, target: PreviewTarget, turnId: string | null): void {
  changePreview(threadId, (current) => ({
    ...current,
    target,
    turns: withTurn(current.turns, turnId),
  }));
}

export function setMarked(threadId: string, marked: boolean): void {
  changePreview(threadId, (current) =>
    current.marked === marked ? current : { ...current, marked },
  );
}

/** The thread's preview from the host, once per window (again with `fresh`). */
export function loadPreview(threadId: string, fresh = false): Promise<ThreadPreview> {
  if (loaded.has(threadId) && !fresh) return Promise.resolve(previewOf(threadId) ?? EMPTY);
  let pending = asking.get(threadId);
  if (pending === undefined) {
    pending = host
      .call('preview.state', { threadId })
      .then((state) => {
        loaded.add(threadId);
        putState(state);
        return previewOf(threadId) ?? EMPTY;
      })
      .catch((error: unknown) => {
        reportError('error', error);
        return previewOf(threadId) ?? EMPTY;
      })
      .finally(() => asking.delete(threadId));
    asking.set(threadId, pending);
  }
  return pending;
}

/** The person closed the preview (it does not come back by itself here) or asked for it again. */
export function setClosed(threadId: string, closed: boolean): void {
  changePreview(threadId, (current) =>
    current.closed === closed && !current.marked ? current : { ...current, closed, marked: false },
  );
  host.call('preview.setClosed', { threadId, closed }).catch((error: unknown) => {
    reportError('error', error);
  });
}

/** Forgets what this window holds (tests). */
export function resetPreviews(): void {
  previews.set(new Map());
  asking.clear();
  loaded.clear();
}
