import { createContext, useContext } from 'react';
import type { Agent } from '../../../shared/agents';

/** What the rows of a conversation know about the room they are in. */
export interface Room {
  readonly agent: Agent;
  /** Another agent, by id: the face of a message one agent sent another. */
  readonly peer: (agentId: string) => Agent | null;
  /** The files a turn's edits touched, as the tool named them. */
  readonly filesOf: (turnId: string) => readonly string[];
}

export const RoomContext = createContext<Room | null>(null);

export function useRoom(): Room {
  const room = useContext(RoomContext);
  if (room === null) throw new Error('A conversation row was drawn outside its room');
  return room;
}
