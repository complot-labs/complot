import type { Agent, AgentStatus } from '../../../shared/agents';
import { useLanguage, useStrings } from '../../lib/i18n';
import { cx } from '../../ui/cx';
import { Tooltip } from '../../ui/Tooltip';
import { Face } from '../motif/face/Face';
import { type FaceHint, hintWords, useStepNow } from './activity';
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
  /** In the roster: a ring round it while it waits for the person (`Face`). */
  readonly ringed?: boolean;
  /**
   * One line on hover: what the agent is doing, what it waits for, or its role at rest.
   * Default: shown. A hint never repeats what stands beside the character: `'state'` speaks
   * only when there is a state to say (the role is written next to it, as in a header), and
   * a roster row, which writes both, passes `false`.
   */
  readonly hint?: FaceHint;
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
  ringed = false,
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
        ringed={ringed}
        {...(label === undefined ? {} : { label })}
      />
    </span>
  );
  const step = useStepNow(status?.agentId ?? null);
  const line = still ? '' : hintWords(agent, status, s, language, hint, who, step);
  if (line === '') return face;
  return (
    <Tooltip label={line} side="bottom" align="start">
      {face}
    </Tooltip>
  );
}
