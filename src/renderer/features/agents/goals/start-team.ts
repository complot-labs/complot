/**
 * Starting a ready team: its agents are made, and the chief of staff when there is none, and the
 * person is left in the chief's conversation with the goal begun in its field.
 */
import type { ReadyTeam } from '../../../../shared/goals';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { getSetting } from '../../../lib/settings';
import { loadControls } from '../controls';
import { beginDraft } from '../drafts';
import { forAgents } from '../model';
import { startTool, startValues } from '../new-agent-start';
import { agentsStore, chooseThread, selectAgent } from '../store';
import { goalStrings } from './strings';

/** The tool and values new agents start on (Settings › Agents), or `null` when none is ready. */
async function startOn(): Promise<{
  readonly providerId: string;
  readonly controls: Readonly<Record<string, string>>;
} | null> {
  const { agents, providers } = agentsStore.get();
  const tool = startTool(forAgents(providers), agents, getSetting('agents.newProvider'));
  if (tool === null || tool.state !== 'ready') return null;
  const kept = getSetting('agents.newControls')[tool.id];
  const known = kept === undefined ? [] : await loadControls(tool.id).catch(() => []);
  return { providerId: tool.id, controls: startValues(kept, known) };
}

/** The goal the person ends themselves, already begun in the chief's field. */
function goalOf(team: ReadyTeam, project: string): string {
  const s = currentStrings(goalStrings);
  switch (team.id) {
    case 'ship':
      return s.draftShip(project);
    case 'research':
      return s.draftResearch;
    case 'repository':
      return s.draftRepository(project);
    default:
      return s.draftInbox;
  }
}

/** `false`: no tool is ready to start it on. */
export async function startTeam(team: ReadyTeam, projectId: string | null): Promise<boolean> {
  const tool = await startOn();
  if (tool === null) return false;
  // On a first run the chief's room is on screen before this answers.
  const { chiefId } = await host.call('goals.startTeam', { id: team.id, projectId, ...tool });
  const project = team.projects.find((entry) => entry.id === projectId);
  selectAgent(chiefId);
  // The goal is for its main conversation, whichever it was showing.
  if (agentsStore.get().chosenThread[chiefId] !== undefined) chooseThread(chiefId, null);
  beginDraft(`${chiefId}:main`, { text: goalOf(team, project?.name ?? ''), chips: [] });
  return true;
}
