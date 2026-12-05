/** One thing with a place to go: an agent's character, a line, and where one click lands. */
import type { ReactNode } from 'react';
import type { Agent } from '../../../../shared/agents';
import { Icon } from '../../../ui/Icon';
import { AgentFace } from '../AgentFace';
import { plainLine } from '../text';

export function JumpRow({
  agent,
  text,
  meta,
  tag,
  done = false,
  kind,
  onOpen,
}: {
  readonly agent: Agent | null;
  readonly text: string;
  /** Under the line, in the quiet gray: what kind of thing, whose, since when. */
  readonly meta?: ReactNode;
  /** The short name a briefing cites it by. */
  readonly tag?: string;
  /** No longer waiting: still a place to go, said quietly. */
  readonly done?: boolean;
  readonly kind?: string;
  readonly onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="ch-jump"
        data-kind={kind}
        data-done={done ? '' : undefined}
        onClick={onOpen}
      >
        {agent !== null && <AgentFace agent={agent} size={20} still hint={false} />}
        <span className="ch-jump-text">
          <span className="ch-jump-line">{plainLine(text)}</span>
          {meta !== undefined && <span className="ch-jump-meta">{meta}</span>}
        </span>
        {tag !== undefined && <span className="ch-jump-tag">{tag}</span>}
        <Icon name={done ? 'check' : 'arrow-up-right'} size={14} className="ch-jump-go" />
      </button>
    </li>
  );
}
