import type { AttentionItem } from '../../../../shared/agents';
import type { GoalTask } from '../../../../shared/goals';
import { openThing } from '../../notify/seams';
import { openAt } from '../team';

/** Where a task's work is: its agent's conversation, or its thread of Code. */
export function openTaskWork(task: GoalTask): void {
  if (task.threadId === null) return;
  if (task.owner.kind === 'code') openThing({ kind: 'thread', threadId: task.threadId });
  else openAt(task.owner.agentId, task.threadId, null, task.turnId);
}

/** Where something that waits for the person is answered: a thread of Code, or a conversation. */
export function openWaiting(
  item: Pick<AttentionItem, 'kind' | 'agentId' | 'threadId' | 'itemId'>,
): void {
  if (item.kind === 'ready' && item.threadId !== null) {
    openThing({ kind: 'thread', threadId: item.threadId });
  } else openAt(item.agentId, item.threadId, item.itemId);
}
