/**
 * Teams that are ready to start with one press, made of what this computer has: a project under
 * git, a repository, the apps the person connected. Starting one makes its agents, and the chief
 * of staff when there is none, and leaves the person in the chief's room with the goal begun.
 */
import { useEffect, useState } from 'react';
import type { ReadyTeam } from '../../../../shared/goals';
import { host } from '../../../lib/host';
import { currentStrings, useStrings } from '../../../lib/i18n';
import { getSetting } from '../../../lib/settings';
import { createStore, useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { ChevronControl } from '../../../ui/ChevronControl';
import { Dialog } from '../../../ui/Dialog';
import { Icon } from '../../../ui/Icon';
import { Menu, MenuItem } from '../../../ui/Menu';
import { Face } from '../../motif/face/Face';
import { fail } from '../actions';
import { agentColor } from '../colors';
import { loadControls } from '../controls';
import { conversationDrafts } from '../drafts';
import { forAgents } from '../model';
import { startTool, startValues } from '../new-agent-start';
import { agentsStore, selectAgent } from '../store';
import { useCodeProjects } from './store';
import { goalStrings } from './strings';

/**
 * Changes when what a person can start with may have: a project came or went, the code host was
 * connected. The first run is there before the first project is.
 */
export function useStartingPoint(): string {
  const projects = useCodeProjects();
  const [connections, setConnections] = useState(0);
  useEffect(
    () => host.on('hosting.connectionChanged', () => setConnections((count) => count + 1)),
    [],
  );
  const places = projects.map((project) => `${project.id}:${project.name}`).sort();
  return `${connections} ${places.join(' ')}`;
}

/** The teams that apply here; empty until they are read. */
export function useReadyTeams(): readonly ReadyTeam[] {
  const [teams, setTeams] = useState<readonly ReadyTeam[]>([]);
  const point = useStartingPoint();
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the starting point moves
  useEffect(() => {
    let live = true;
    void host
      .call('goals.teams')
      .then((list) => {
        if (live) setTeams(list);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [point]);
  return teams;
}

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
function draftOf(team: ReadyTeam, project: string): string {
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

function TeamRow({
  team,
  onStarted,
}: {
  readonly team: ReadyTeam;
  readonly onStarted: () => void;
}) {
  const s = useStrings(goalStrings);
  const [projectId, setProjectId] = useState(team.projects[0]?.id ?? null);
  const project = team.projects.find((entry) => entry.id === projectId) ?? null;
  const start = async (): Promise<void> => {
    const tool = await startOn();
    if (tool === null) return;
    try {
      const { chiefId } = await host.call('goals.startTeam', { id: team.id, projectId, ...tool });
      const key = `${chiefId}:main`;
      // Never over something the person was writing.
      if (!conversationDrafts.has(key)) {
        conversationDrafts.set(key, { text: draftOf(team, project?.name ?? ''), chips: [] });
      }
      selectAgent(chiefId);
      onStarted();
    } catch (error) {
      fail(error);
    }
  };
  return (
    <li className="gl-team" data-team={team.id}>
      <span className="gl-team-faces">
        {team.members.map((member) =>
          member.kind === 'code' ? (
            <span key={member.name} className="gl-team-code">
              <Icon name="git-branch" size={16} />
            </span>
          ) : (
            <Face
              key={member.name}
              seed={member.faceSeed}
              color={agentColor(member.color)}
              size={24}
              still
            />
          ),
        )}
      </span>
      <span className="gl-team-text">
        <span className="gl-team-name">{team.title}</span>
        <span className="gl-team-who">{team.members.map((member) => member.name).join(', ')}</span>
      </span>
      {team.projects.length > 1 ? (
        <Menu
          align="end"
          trigger={
            <ChevronControl
              aria-label={s.chooseProject}
              data-control="team-project"
              label={project?.name ?? ''}
            />
          }
        >
          {team.projects.slice(0, 12).map((entry) => (
            <MenuItem
              key={entry.id}
              icon="folder-git"
              current={entry.id === projectId}
              onSelect={() => setProjectId(entry.id)}
            >
              {entry.name}
            </MenuItem>
          ))}
        </Menu>
      ) : (
        project !== null && <span className="gl-team-project">{project.name}</span>
      )}
      <Button
        size={28}
        variant="outline"
        data-action="start-team"
        aria-label={s.startTeam(team.title)}
        onClick={start}
      >
        {s.start}
      </Button>
    </li>
  );
}

export function ReadyTeams({
  teams,
  onStarted,
}: {
  readonly teams: readonly ReadyTeam[];
  readonly onStarted?: () => void;
}) {
  return (
    <ul className="gl-teams" data-ready="">
      {teams.map((team) => (
        <TeamRow key={team.id} team={team} onStarted={() => onStarted?.()} />
      ))}
    </ul>
  );
}

const open = createStore(false);
export const openTeams = (): void => open.set(true);

function TeamsNow() {
  return <ReadyTeams teams={useReadyTeams()} onStarted={() => open.set(false)} />;
}

/** From the roster: the same teams, for a person who has agents already. Mounted once. */
export function ReadyTeamsDialog() {
  const s = useStrings(goalStrings);
  const shown = useStore(open);
  return (
    <Dialog open={shown} onOpenChange={(next) => open.set(next)} title={s.teamTitle} size="md">
      <TeamsNow />
    </Dialog>
  );
}
