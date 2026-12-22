import type { GoalTask } from '../../../../shared/goals';
import { openThing } from '../../notify/seams';
import { openAt } from '../team';

/** Where a task's work is: its agent's conversation, or its thread of Code. */
export function openTaskWork(task: GoalTask): void {
  if (task.threadId === null) return;
  if (task.owner.kind === 'code') openThing({ kind: 'thread', threadId: task.threadId });
  else openAt(task.owner.agentId, task.threadId, null, task.turnId);
}
