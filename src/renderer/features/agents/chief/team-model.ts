/**
 * The chief of staff's work as data, for the cards and lines that draw it:
 * a task and its follow-ups, where it stands, what the chief's conversation
 * says itself, whom an agent works for, and a permission that asks nothing.
 * Nothing here touches the window.
 */
import type { Agent, AgentQuestion, AgentStatus, Delegation } from '../../../../shared/agents';
import type { MessageOrigin } from '../../../../shared/sessions';

/** Where a task stands, the last of its rounds deciding. */
export type TaskLife =
  | 'sent'
  | 'working'
  | 'waiting'
  | 'limited'
  | 'answered'
  | 'done'
  | 'failed'
  | 'refused';

/** The task and its follow-ups, oldest first. */
export function chainOf(
  root: Delegation,
  all: Readonly<Record<string, Delegation>>,
): readonly Delegation[] {
  const more = Object.values(all)
    .filter((entry) => entry.parentId === root.id)
    .sort((a, b) => a.createdAt - b.createdAt);
  return [root, ...more];
}

/** The task a follow-up continues (itself, for a task of its own). */
export function rootOf(
  delegation: Delegation,
  all: Readonly<Record<string, Delegation>>,
): Delegation {
  const parent = delegation.parentId ?? null;
  return parent === null ? delegation : (all[parent] ?? delegation);
}

export function lifeOf(chain: readonly Delegation[], status: AgentStatus | undefined): TaskLife {
  const last = chain.at(-1);
  switch (last?.state) {
    case 'sent':
      return 'sent';
    case 'working':
      // Its task's conversation waits on the person (a question asked during the task).
      if (status?.state === 'waiting' && status.threadId === last.toThreadId) return 'waiting';
      if (status?.state === 'limited') return 'limited';
      return 'working';
    case 'replied':
      return 'answered';
    case 'done':
      return 'done';
    case 'failed':
      return 'failed';
    default:
      return 'refused';
  }
}

/**
 * The answer the card holds: the latest round's, once the task is answered or done. While a
 * follow-up is handed out or at work, none: an earlier answer under "Writing" would read as the
 * new one. A round that failed or was refused says why instead.
 */
export function answerShown(chain: readonly Delegation[], life: TaskLife): string | null {
  if (life !== 'answered' && life !== 'done') return null;
  const answered = [...chain].reverse().find((round) => (round.reply ?? '').trim() !== '');
  return answered?.reply ?? null;
}

/**
 * How the chief's part draws another agent's message in this conversation: `news`, a line of
 * what woke it; `card`, nothing (the task's card says it); `null`, the conversation's own way.
 * What woke the chief about its own task is said by that task's card, with the action on it:
 * the line is drawn only for a task the team no longer holds.
 */
export function chiefDraws(
  origin: MessageOrigin | null,
  delegation: Delegation | null,
  room: Pick<Agent, 'id' | 'primary'>,
): 'news' | 'card' | null {
  if (origin?.kind !== 'agent') return null;
  const about = origin.about ?? null;
  if (about?.kind !== 'delegation') return null;
  if (about.direction === 'news') {
    return room.primary && delegation?.fromAgentId === room.id ? 'card' : 'news';
  }
  // The cards are the chief's: another agent's tasks keep their line and bubbles.
  const ended = about.direction === 'answer' || about.direction === 'failure';
  if (!ended || !room.primary || delegation?.fromAgentId !== room.id) return null;
  return 'card';
}

/** A message that carries an answer the chief of staff gave for the person. */
export function answeredByChief(
  origin: MessageOrigin | null,
  questions: Readonly<Record<string, AgentQuestion>>,
): boolean {
  if (origin?.kind !== 'answer') return false;
  return (questions[origin.questionId]?.answeredBy ?? null) !== null;
}

/** The chief this agent works for now, while it works on a task the chief handed it. */
export function workingFor(
  agentId: string,
  status: AgentStatus | undefined,
  delegations: Readonly<Record<string, Delegation>>,
  agents: readonly Agent[],
): Agent | null {
  if (status?.state !== 'working') return null;
  const task = Object.values(delegations).find(
    (entry) =>
      entry.toAgentId === agentId &&
      entry.state === 'working' &&
      (status.threadId === null || entry.toThreadId === status.threadId),
  );
  if (task === undefined) return null;
  const chief = agents.find((agent) => agent.id === task.fromAgentId) ?? null;
  return chief?.primary === true ? chief : null;
}
