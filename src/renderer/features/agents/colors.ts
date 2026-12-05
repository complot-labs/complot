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
