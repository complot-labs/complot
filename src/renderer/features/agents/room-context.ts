import { createContext, useContext } from 'react';
import type { Agent } from '../../../shared/agents';
import type { Item } from '../../../shared/sessions';
import type { FaceState } from '../motif/face/looks';

/** What the rows of a conversation know about the room they are in. */
export interface Room {
  readonly agent: Agent;
  /** Another agent, by id: the face of a message one agent sent another. */
  readonly peer: (agentId: string) => Agent | null;
  /** The files a turn's edits touched, as the tool named them. */
  readonly filesOf: (turnId: string) => readonly string[];
  /** A site's own icon as the agent's browser has it (an image address), by its host. */
  readonly iconOf?: (site: string) => string | null;
  /** Whether a routine runs once: a reminder. */
  readonly isReminder?: (routineId: string) => boolean;
  /**
   * Items after this `seq` arrived while the room was open: their content rises into place.
   * What was already there when the room opened is just there.
   */
  readonly liveFrom?: number;
}

export const RoomContext = createContext<Room | null>(null);

/**
 * The state the face of a run shows. The face beside the turn under way follows the agent's
 * state (working, thinking, waiting); a turn that failed keeps the worried face with its mark;
 * every other run's face is at rest. Its own context: a change of state draws the faces again,
 * not every row.
 */
export interface FacesNow {
  /** The turn under way, if any. */
  readonly liveTurn: string | null;
  /** What the agent shows while that turn runs. */
  readonly live: FaceState;
  /** Turns that ended failed. */
  readonly failed: ReadonlySet<string>;
}

export const FacesContext = createContext<FacesNow>({
  liveTurn: null,
  live: 'idle',
  failed: new Set(),
});

/** The turns that ended failed, as one key that changes only when one more does. */
export function failedTurns(items: readonly Item[]): string {
  const ids: string[] = [];
  for (const item of items) {
    if (item.kind === 'turnEnd' && item.summary.status === 'failed' && item.turnId !== null) {
      ids.push(item.turnId);
    }
  }
  return ids.join(' ');
}

/**
 * The tasks whose failure came back to this conversation as a message from the agent that
 * had them. That bubble says why ("Clerk could not finish" and the reason); the event of the
 * task then says only that it failed, so the reason is read once. The same for a message
 * whose reply came back as a message: its card then says only that it was answered.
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

/**
 * The messages to another agent whose reply (or why there was none) came back to this
 * conversation as a message: that bubble says it, so the message's card does not say it again.
 */
export function answeredMessages(items: readonly Item[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (item.kind !== 'user' || item.origin?.kind !== 'agent') continue;
    const about = item.origin.about ?? null;
    if (about?.kind !== 'message' || (about.direction !== 'reply' && about.direction !== 'failure'))
      continue;
    if (about.id !== null && !ids.includes(about.id)) ids.push(about.id);
  }
  return ids;
}

export function useRoom(): Room {
  const room = useContext(RoomContext);
  if (room === null) throw new Error('A conversation row was drawn outside its room');
  return room;
}
