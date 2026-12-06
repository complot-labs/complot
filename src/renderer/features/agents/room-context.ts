import { createContext, useContext } from 'react';
import type { Agent } from '../../../shared/agents';
import type { Item } from '../../../shared/sessions';

/** What the rows of a conversation know about the room they are in. */
export interface Room {
  readonly agent: Agent;
  /** Another agent, by id: the face of a message one agent sent another. */
  readonly peer: (agentId: string) => Agent | null;
  /** The files a turn's edits touched, as the tool named them. */
  readonly filesOf: (turnId: string) => readonly string[];
}

export const RoomContext = createContext<Room | null>(null);

/**
 * The tasks whose failure came back to this conversation as a message from the agent that
 * had them. That bubble says why ("Clerk could not finish" and the reason); the event of the
 * task then says only that it failed, so the reason is read once.
 */
export const ReportedContext = createContext<ReadonlySet<string>>(new Set());

export function useReported(delegationId: string): boolean {
  return useContext(ReportedContext).has(delegationId);
}

/** The ids of those tasks, in the order their reports came. */
export function reportedFailures(items: readonly Item[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (item.kind !== 'user' || item.origin?.kind !== 'agent') continue;
    const about = item.origin.about ?? null;
    if (about?.kind !== 'delegation' || about.direction !== 'failure') continue;
    if (!ids.includes(about.id)) ids.push(about.id);
  }
  return ids;
}

export function useRoom(): Room {
  const room = useContext(RoomContext);
  if (room === null) throw new Error('A conversation row was drawn outside its room');
  return room;
}
