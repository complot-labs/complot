import type { CSSProperties } from 'react';
import type { AgentColor } from '../../../shared/agents';

/** An agent's color name as the token that draws it (styles/tokens.css). */
const TOKENS: Readonly<Record<AgentColor, string>> = {
  slate: 'var(--agent-slate)',
  red: 'var(--agent-red)',
  orange: 'var(--agent-orange)',
  amber: 'var(--agent-amber)',
  green: 'var(--agent-green)',
  teal: 'var(--agent-teal)',
  blue: 'var(--agent-blue)',
  indigo: 'var(--agent-indigo)',
  violet: 'var(--agent-violet)',
  pink: 'var(--agent-pink)',
};

export function agentColor(color: AgentColor): string {
  return TOKENS[color];
}

/** The step of an agent's color that reads as words (styles/tokens.css). */
export function agentText(color: AgentColor): string {
  return `var(--agent-${color}-text)`;
}

/**
 * What a part dressed in an agent's color hands down: `--ag-color` for its
 * body, its disc and its tints, `--ag-text` for anything written in it.
 */
export function agentPaint(color: AgentColor): CSSProperties {
  return { '--ag-color': agentColor(color), '--ag-text': agentText(color) } as CSSProperties;
}
