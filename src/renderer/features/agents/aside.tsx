/** The pieces every row of an agent's conversation shares: the marks of its run, and its place beside the character. */
import { type ReactNode, useContext } from 'react';
import { Face } from '../motif/face/Face';
import { agentColor } from './colors';
import type { RowPlace } from './model';
import { FacesContext, useRoom } from './room-context';

export const runMarks = (place: RowPlace) => ({
  'data-start': place.startsRun ? '' : undefined,
  'data-end': place.endsRun ? '' : undefined,
});

/**
 * The face at the start of a run: at rest, as a portrait; beside the turn under way it follows
 * the agent's state; a run of a turn that failed shows the worried face with its mark.
 */
export function RunFace({ turnId }: { readonly turnId: string | null }) {
  const { agent } = useRoom();
  const faces = useContext(FacesContext);
  const live = turnId !== null && turnId === faces.liveTurn;
  const state = live ? faces.live : turnId !== null && faces.failed.has(turnId) ? 'failed' : 'idle';
  return (
    <span className="ag-face" data-face={state}>
      <Face
        seed={agent.faceSeed}
        color={agentColor(agent.color)}
        size={24}
        state={state}
        still={!live}
      />
    </span>
  );
}

/** Something the agent did or offers that is not a message: beside its character, without a bubble. */
export function AgentAside({
  place,
  children,
  enter = false,
}: {
  readonly place: RowPlace;
  readonly children: ReactNode;
  /** It arrived while the room was open: its content rises into place. */
  readonly enter?: boolean;
}) {
  return (
    <div
      className="ab-row ab-agent ab-aside"
      {...runMarks(place)}
      data-enter={enter ? '' : undefined}
    >
      <span className="ab-gutter">{place.startsRun && <RunFace turnId={place.turnId} />}</span>
      <div className="ab-aside-body">{children}</div>
    </div>
  );
}
