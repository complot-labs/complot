import { useEffect, useRef } from 'react';
import { useStore } from '../../lib/store';
import { type Intent, intentStore, takeIntent } from './store';

/**
 * Runs `handle` once each time the tab is asked for (`ask`) or reached by the
 * keyboard (`focus`), including the one that brought it to the front. A tab
 * that merely came back from storage hears nothing, so it starts nothing.
 */
export function useIntent(threadId: string, tabId: string, handle: (intent: Intent) => void): void {
  const latest = useRef(handle);
  latest.current = handle;
  const pending = useStore(intentStore).get(`${threadId}\n${tabId}`);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `pending` is the signal that a new intent arrived
  useEffect(() => {
    const intent = takeIntent(threadId, tabId);
    if (intent !== null) latest.current(intent);
  }, [pending, threadId, tabId]);
}
