/**
 * The items of one conversation, from the store a Code thread draws from too
 * (`thread/items.ts`): read once, kept current by the host's changes, kept in memory while
 * it is on screen and a while after, so coming back draws it in the first frame.
 */
import { useCallback } from 'react';
import type { Item } from '../../../shared/sessions';
import {
  liveTextsOf,
  loadOlder as loadOlderOf,
  readThreadAgain,
  type ThreadItems,
  useThreadItems,
  useWholeThreadItems,
} from '../thread/items';
import type { LiveTexts } from '../thread/live';
import { keepsReading } from './reading/fold';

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

export interface RoomConversation extends Conversation {
  /**
   * The text of the answer being written, beside `items` (`thread/live.ts`): the list stays the
   * same one while an answer grows, and only the row that shows it draws.
   */
  readonly liveTexts: LiveTexts | null;
  /** A message drawn as it was sent is on its way: work is under way. */
  readonly sending: boolean;
  /** How many messages the person sent here (`ThreadItems.sends`). */
  readonly sends: number;
}

function conversationOf(
  threadId: string | null,
  state: ThreadItems,
  loadOlder: () => void,
  retry: () => void,
): Conversation {
  return {
    phase:
      threadId === null
        ? 'ready'
        : state.error !== null
          ? 'error'
          : state.loaded
            ? 'ready'
            : 'loading',
    error: state.error,
    items: state.items,
    hasOlder: state.hasOlder,
    loadingOlder: state.loadingOlder,
    loadOlder,
    retry,
  };
}

function useActions(threadId: string | null): { loadOlder: () => void; retry: () => void } {
  const loadOlder = useCallback(() => {
    if (threadId !== null) loadOlderOf(threadId);
  }, [threadId]);
  const retry = useCallback(() => {
    if (threadId !== null) readThreadAgain(threadId);
  }, [threadId]);
  return { loadOlder, retry };
}

/**
 * The conversation as the room draws it: the list changes when an item comes, ends, or reads
 * as another row (`keepsReading`), never while an answer only grows.
 */
export function useRoomConversation(threadId: string | null): RoomConversation {
  const state = useThreadItems(threadId, keepsReading);
  const { loadOlder, retry } = useActions(threadId);
  return {
    ...conversationOf(threadId, state, loadOlder, retry),
    liveTexts: liveTextsOf(threadId),
    sending: state.sending,
    sends: state.sends,
  };
}

/** The conversation with every text as it stands now, drawn again as an answer grows. */
export function useConversation(threadId: string | null): Conversation {
  const state = useWholeThreadItems(threadId);
  const { loadOlder, retry } = useActions(threadId);
  return conversationOf(threadId, state, loadOlder, retry);
}
