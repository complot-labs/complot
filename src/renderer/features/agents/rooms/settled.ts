/**
 * Which of a room's notices about a member's request still ask for the
 * person. A notice points to a request in the member's own conversation; it
 * asks while that request waits in the attention list and settles once the
 * list no longer holds it (answered, denied, or let go with its turn).
 */
import type { AttentionItem, RoomMessage } from '../../../../shared/agents';

const isRequest = (message: RoomMessage): boolean =>
  message.kind === 'notice' && message.code === 'request';

/** The first of `notices` posted at or after `since` that `fits`. */
function firstAfter(
  notices: readonly RoomMessage[],
  since: number,
  fits: (notice: RoomMessage) => boolean,
): RoomMessage | undefined {
  let found: RoomMessage | undefined;
  for (const notice of notices) {
    if (notice.at < since || !fits(notice)) continue;
    if (found === undefined || notice.at < found.at) found = notice;
  }
  return found;
}

/** The ids of the request notices among `messages` whose request still waits. */
export function waitingNotices(
  messages: readonly RoomMessage[],
  attention: readonly AttentionItem[],
): ReadonlySet<string> {
  const notices = messages.filter(isRequest);
  const out = new Set<string>();
  if (notices.length === 0) return out;
  for (const item of attention) {
    if (item.kind === 'takeOver') {
      // A page asked for in the member's browser: the notice posted when it was asked.
      const asked = firstAfter(
        notices,
        item.since,
        (notice) => notice.itemId === null && notice.agentId === item.agentId,
      );
      if (asked !== undefined) out.add(asked.id);
      continue;
    }
    if (item.kind !== 'approval' && item.kind !== 'question') continue;
    if (item.threadId === null) continue;
    const same = notices.find(
      (notice) =>
        notice.itemId !== null &&
        notice.threadId === item.threadId &&
        notice.itemId === item.itemId,
    );
    if (same !== undefined) {
      out.add(same.id);
      continue;
    }
    // A question that outlived its call waits as a notice of its own in the member's
    // conversation: the room's notice is the first one posted there after it was asked.
    if (item.kind !== 'question') continue;
    const asked = firstAfter(
      notices,
      item.since,
      (notice) => notice.itemId !== null && notice.threadId === item.threadId,
    );
    if (asked !== undefined) out.add(asked.id);
  }
  return out;
}
