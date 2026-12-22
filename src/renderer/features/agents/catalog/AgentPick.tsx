/**
 * Which agent: their characters in a row, one chosen. The same row wherever a
 * page of an app needs one (who to ask, on whose computer to sign in).
 */
import { type KeyboardEvent, useRef } from 'react';
import type { Agent } from '../../../../shared/agents';
import { AgentFace } from '../AgentFace';

export function AgentPick({
  agents,
  value,
  onChange,
  label,
}: {
  readonly agents: readonly Agent[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  /** Names the row for assistive technology. */
  readonly label: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent): void => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const at = agents.findIndex((agent) => agent.id === value);
    const next = agents[(at + step + agents.length) % agents.length];
    if (next === undefined) return;
    onChange(next.id);
    row.current?.querySelector<HTMLElement>(`[data-agent="${next.id}"]`)?.focus();
  };
  return (
    <div ref={row} className="ag-pick" role="radiogroup" aria-label={label} onKeyDown={move}>
      {agents.map((agent) => (
        // biome-ignore lint/a11y/useSemanticElements: a chip with a character in it, one of a row
        <button
          key={agent.id}
          type="button"
          role="radio"
          className="ag-pick-one"
          data-agent={agent.id}
          aria-checked={agent.id === value}
          tabIndex={agent.id === value ? 0 : -1}
          onClick={() => onChange(agent.id)}
        >
          <AgentFace agent={agent} size={20} still hint={false} />
          <span className="ag-pick-name">{agent.name}</span>
        </button>
      ))}
    </div>
  );
}
