/**
 * What the chief of staff's work adds to the roster: an agent working on a
 * task the chief handed it says so in its second line ("Working for Vera"),
 * and an agent the chief just created arrives with its face's entrance, once.
 */
import type { AgentStatus } from '../../../../shared/agents';
import { useStrings } from '../../../lib/i18n';
import { perform } from '../../motif/face/stage';
import { agentsStore, useAgents } from '../store';
import { useTeam } from '../team';
import { chiefStrings } from './strings';
import { workingFor } from './team-model';

/** The roster's second line for an agent working for the chief; `null` otherwise. */
export function useWorkingForLine(agentId: string, status: AgentStatus | undefined): string | null {
  const s = useStrings(chiefStrings);
  const { delegations } = useTeam();
  const { agents } = useAgents();
  const chief = workingFor(agentId, status, delegations, agents);
  return chief === null ? null : s.workingFor(chief.name);
}

/** An agent this new comes in with its entrance; an older one was already there. */
const FRESH_MS = 15_000;
let watching = false;

/** Plays the entrance of each agent the chief creates, once, as its row first appears. */
export function watchEntrances(): void {
  if (watching) return;
  watching = true;
  let known: Set<string> | null = null;
  agentsStore.subscribe(() => {
    const state = agentsStore.get();
    if (state.phase !== 'ready') return;
    const ids = new Set(state.agents.map((agent) => agent.id));
    const before = known;
    known = ids;
    // The first reading is the roster as it was: nobody arrives.
    if (before === null) return;
    const chief = state.agents.find((agent) => agent.primary) ?? null;
    for (const agent of state.agents) {
      if (before.has(agent.id) || chief === null || agent.createdBy !== chief.id) continue;
      if (Date.now() - agent.createdAt > FRESH_MS) continue;
      // Once its row has drawn and its character is on stage.
      setTimeout(() => {
        const face = document.querySelector(`.ag-row[data-agent="${agent.id}"] .chr`);
        if (face !== null) perform(face, 'swell');
      }, 120);
    }
  });
}
