import type { Delegation } from '../../../../shared/agents';
import type { Goal, TaskOwner } from '../../../../shared/goals';

/** One task of the day: what it was, who had it, how it ended, and where it is read. */
export interface DayTask {
  readonly key: string;
  readonly title: string;
  readonly owner: TaskOwner;
  readonly state: 'done' | 'failed';
  readonly at: number;
  /** The chief's conversation and the card there that holds the result. */
  readonly agentId: string;
  readonly threadId: string | null;
  readonly itemId: string | null;
}

const firstLine = (task: string): string =>
  (task.split(/\r?\n/).find((line) => line.trim() !== '') ?? '').trim();

/**
 * What the chief saw through since a moment, the latest first: tasks it handed out one by one
 * (a follow-up is its task's), and those of its plans once they were checked.
 */
export function dayOf(
  delegations: Readonly<Record<string, Delegation>>,
  goals: Readonly<Record<string, Goal>>,
  since: number,
): readonly DayTask[] {
  const all = Object.values(delegations);
  const single = all
    .filter((task) => task.plan !== true && (task.parentId ?? null) === null)
    .flatMap((root): DayTask[] => {
      const last = all
        .filter((task) => task.parentId === root.id)
        .sort((a, b) => a.createdAt - b.createdAt)
        .at(-1);
      const { state, endedAt } = last ?? root;
      const ended = state === 'replied' || state === 'done' ? 'done' : state;
      if ((ended !== 'done' && ended !== 'failed') || (endedAt ?? 0) < since) return [];
      return [
        {
          key: root.id,
          title: firstLine(root.task),
          owner: { kind: 'agent', agentId: root.toAgentId, name: root.toName },
          state: ended,
          at: endedAt ?? 0,
          agentId: root.fromAgentId,
          threadId: root.fromThreadId,
          itemId: root.fromItemId,
        },
      ];
    });
  const planned = Object.values(goals).flatMap((goal) =>
    goal.tasks.flatMap((task): DayTask[] =>
      (task.state === 'done' || task.state === 'failed') && (task.endedAt ?? 0) >= since
        ? [
            {
              key: `${goal.id}:${task.number}`,
              title: task.title,
              owner: task.owner,
              state: task.state,
              at: task.endedAt ?? 0,
              agentId: goal.agentId,
              threadId: goal.threadId,
              itemId: goal.itemId,
            },
          ]
        : [],
    ),
  );
  return [...single, ...planned].sort((a, b) => b.at - a.at);
}
