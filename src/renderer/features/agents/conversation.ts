/**
 * The items of one conversation, read from the sessions domain and kept
 * current by its events.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Item } from '../../../shared/sessions';
import { host, useHostStatus } from '../../lib/host';
import { applyOps } from './model';

/** Items read at a time. A conversation shows its end first; earlier pages load on the way up. */
const PAGE = 200;

export interface Conversation {
  readonly phase: 'loading' | 'ready' | 'error';
  /** Why it could not be read, in the host's words. */
  readonly error: string | null;
  readonly items: readonly Item[];
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  readonly loadOlder: () => void;
  readonly retry: () => void;
}

interface Loaded {
  readonly threadId: string | null;
  readonly phase: Conversation['phase'];
  readonly error: string | null;
  readonly items: readonly Item[];
  readonly hasOlder: boolean;
}

const EMPTY: readonly Item[] = [];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function useConversation(threadId: string | null): Conversation {
  const [state, setState] = useState<Loaded>({
    threadId,
    phase: threadId === null ? 'ready' : 'loading',
    error: null,
    items: EMPTY,
    hasOlder: false,
  });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const connected = useHostStatus() === 'connected';
  /** Items that were streaming when the page was read: their next appended text may overlap it. */
  const guarded = useRef(new Set<string>());
  const older = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` reads the page again
  useEffect(() => {
    older.current = false;
    setLoadingOlder(false);
    guarded.current = new Set();
    if (threadId === null) {
      setState({ threadId, phase: 'ready', error: null, items: EMPTY, hasOlder: false });
      return;
    }
    if (!connected) return;
    let live = true;
    let ready = false;
    setState((before) =>
      before.threadId === threadId && before.phase === 'ready'
        ? before
        : { threadId, phase: 'loading', error: null, items: EMPTY, hasOlder: false },
    );
    const off = host.on('sessions.itemsChanged', (change) => {
      // Changes published before the page arrives are already in it.
      if (!live || !ready || change.threadId !== threadId) return;
      setState((before) => {
        const items = applyOps(before.items, change.ops, guarded.current);
        return items === before.items ? before : { ...before, items };
      });
    });
    host.call('sessions.items', { threadId, beforeSeq: null, limit: PAGE }).then(
      (page) => {
        if (!live) return;
        ready = true;
        for (const item of page.items) {
          if ((item.kind === 'text' || item.kind === 'reasoning') && item.streaming) {
            guarded.current.add(item.id);
          }
        }
        setState({
          threadId,
          phase: 'ready',
          error: null,
          items: page.items,
          hasOlder: page.hasMore,
        });
      },
      (error: unknown) => {
        if (!live) return;
        setState({
          threadId,
          phase: 'error',
          error: messageOf(error),
          items: EMPTY,
          hasOlder: false,
        });
      },
    );
    return () => {
      live = false;
      off();
    };
  }, [threadId, connected, attempt]);

  const first = state.items[0]?.seq ?? null;
  const loadOlder = useCallback((): void => {
    if (threadId === null || first === null || older.current) return;
    older.current = true;
    setLoadingOlder(true);
    host
      .call('sessions.items', { threadId, beforeSeq: first, limit: PAGE })
      .then((page) => {
        setState((before) => {
          if (before.threadId !== threadId) return before;
          const known = new Set(before.items.map((item) => item.id));
          const fresh = page.items.filter((item) => !known.has(item.id));
          return { ...before, items: [...fresh, ...before.items], hasOlder: page.hasMore };
        });
      })
      .catch(() => undefined)
      .finally(() => {
        older.current = false;
        setLoadingOlder(false);
      });
  }, [threadId, first]);

  const retry = useCallback((): void => setAttempt((value) => value + 1), []);

  // Another conversation was asked for: what is still in state belongs to the one before.
  const current = state.threadId === threadId;
  return {
    phase: current ? state.phase : 'loading',
    error: current ? state.error : null,
    items: current ? state.items : EMPTY,
    hasOlder: current && state.hasOlder,
    loadingOlder,
    loadOlder,
    retry,
  };
}
