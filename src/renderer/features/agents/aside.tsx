/** The pieces every row of an agent's conversation shares: the marks of its run, and its place beside the character. */
import type { ReactNode } from 'react';
import { AgentFace } from './AgentFace';
import type { RowPlace } from './model';
import { useRoom } from './room-context';

export const runMarks = (place: RowPlace) => ({
  'data-start': place.startsRun ? '' : undefined,
  'data-end': place.endsRun ? '' : undefined,
});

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
  const { agent } = useRoom();
  return (
    <div
      className="ab-row ab-agent ab-aside"
      {...runMarks(place)}
      data-enter={enter ? '' : undefined}
    >
      <span className="ab-gutter">
        {place.startsRun && <AgentFace agent={agent} size={24} still />}
      </span>
      <div className="ab-aside-body">{children}</div>
    </div>
  );
}
