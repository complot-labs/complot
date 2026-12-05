import type { Agent, AgentStatus } from '../../../shared/agents';
import { cx } from '../../ui/cx';
import { Face } from '../motif/face/Face';
import { agentColor } from './colors';
import { faceStateOf } from './model';

export interface AgentFaceProps {
  readonly agent: Pick<Agent, 'faceSeed' | 'color'>;
  readonly status?: AgentStatus | undefined;
  /** 20, 24, 32, 56 or 96. */
  readonly size?: number;
  /** A small lit dot on the face while the agent's browser is in use. Default: shown. */
  readonly light?: boolean;
  readonly label?: string;
  readonly className?: string;
}

/** An agent's face in its color, wearing its state; a lit dot says its browser is open. */
export function AgentFace({
  agent,
  status,
  size = 32,
  light = true,
  label,
  className,
}: AgentFaceProps) {
  const lit = light && status?.browserInUse === true;
  return (
    <span className={cx('ag-face', className)} data-lit={lit ? '' : undefined}>
      <Face
        seed={agent.faceSeed}
        color={agentColor(agent.color)}
        size={size}
        state={faceStateOf(status)}
        {...(label === undefined ? {} : { label })}
      />
      {lit && <span className="ag-face-light" aria-hidden="true" />}
    </span>
  );
}
