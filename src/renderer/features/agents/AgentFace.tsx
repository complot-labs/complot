import type { Agent, AgentStatus } from '../../../shared/agents';
import { useLanguage, useStrings } from '../../lib/i18n';
import { cx } from '../../ui/cx';
import { Tooltip } from '../../ui/Tooltip';
import { Face } from '../motif/face/Face';
import { faceLine, isResting } from './activity';
import { agentColor } from './colors';
import { faceStateOf } from './model';
import { agentsStrings } from './strings';

export interface AgentFaceProps {
  readonly agent: Pick<Agent, 'faceSeed' | 'color' | 'role'>;
  /** The agent's state; without it the character rests. */
  readonly status?: AgentStatus | undefined;
  /** 16, 20, 24, 32, 56 or 96. */
  readonly size?: number;
  /** A portrait: it never moves and says nothing on hover (the start of a past message). */
  readonly still?: boolean;
  /**
   * One line on hover: what the agent is doing, what it waits for, or its role at rest.
   * Default: shown. A hint never repeats what stands beside the character: `'role'` speaks
   * only at rest (the state is written next to it, as in a roster row), `'state'` only when
   * there is a state to say (the role is written next to it, as in a header).
   */
  readonly hint?: boolean | 'role' | 'state';
  /** Whose character it is, where no name stands beside it (a room's members): the hint leads with it. */
  readonly who?: string;
  readonly label?: string;
  readonly className?: string;
}

/**
 * An agent's character in its color, showing its state. Hovering it says in
 * one line what the agent is doing, what it waits for, or its role at rest.
 */
export function AgentFace({
  agent,
  status,
  size = 32,
  still = false,
  hint = true,
  who,
  label,
  className,
}: AgentFaceProps) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const face = (
    <span className={cx('ag-face', className)}>
      <Face
        seed={agent.faceSeed}
        color={agentColor(agent.color)}
        size={size}
        state={faceStateOf(status)}
        still={still}
        {...(label === undefined ? {} : { label })}
      />
    </span>
  );
  const resting = isResting(status);
  const says =
    still || hint === false || (hint === 'role' && !resting) || (hint === 'state' && resting)
      ? ''
      : faceLine(agent, status, s, language);
  // With a name to lead with, a resting character says only whose it is.
  const line = who === undefined ? says : resting || says === '' ? who : `${who} · ${says}`;
  if (line === '') return face;
  return (
    <Tooltip label={line} side="bottom" align="start">
      {face}
    </Tooltip>
  );
}
