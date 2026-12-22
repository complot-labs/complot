import { useEffect, useMemo, useState } from 'react';
import type { AgentColor } from '../../../shared/agents';
import type { Project } from '../../../shared/projects';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Face } from '../motif/face/Face';
import { chiefPreset } from './chief/preset';
import { chiefStrings } from './chief/strings';
import { agentColor } from './colors';
import { ReadyTeams, useReadyTeams, useStartingPoint } from './goals/ReadyTeams';
import { BLANK_PRESET, type CreatePreset, openCreate } from './store';
import { type AgentsStrings, agentsStrings } from './strings';

interface Facts {
  readonly projects: readonly Project[];
  /** The hosted repositories can be read (pull requests). */
  readonly hosted: boolean;
}

interface Start {
  readonly id: string;
  readonly title: string;
  readonly line: string;
  readonly preset: CreatePreset;
}

function face(seed: string, color: AgentColor): CreatePreset['face'] {
  return { seed, color };
}

/** Three ways to begin, taken from what is on this machine: its projects and what is connected. */
function startsFrom(facts: Facts, s: AgentsStrings): readonly Start[] {
  const projects = facts.projects.filter((project) => project.exists);
  const recent = [...projects].sort(
    (a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt),
  );
  const hosted = facts.hosted ? recent.find((project) => project.git.repo !== null) : undefined;
  const starts: Start[] = [];
  if (hosted !== undefined && hosted.git.repo !== null) {
    const repo = `${hosted.git.repo.owner}/${hosted.git.repo.name}`;
    starts.push({
      id: 'watcher',
      title: s.startWatcher(repo),
      line: s.startWatcherLine,
      preset: {
        ...BLANK_PRESET,
        name: s.startWatcherName,
        role: s.startWatcherRole(repo),
        instructions: s.startWatcherDo(repo, hosted.path),
        folders: [{ path: hosted.path, projectId: hosted.id }],
        face: face('complot-start-watcher', 'green'),
      },
    });
  } else if (recent[0] !== undefined) {
    const project = recent[0];
    starts.push({
      id: 'project',
      title: s.startProject(project.name),
      line: s.startProjectLine,
      preset: {
        ...BLANK_PRESET,
        name: s.startProjectName,
        role: s.startProjectRole(project.name),
        instructions: s.startProjectDo(project.name, project.path),
        folders: [{ path: project.path, projectId: project.id }],
        face: face('complot-start-project', 'green'),
      },
    });
  } else {
    starts.push({
      id: 'notes',
      title: s.startNotes,
      line: s.startNotesLine,
      preset: {
        ...BLANK_PRESET,
        name: s.startNotesName,
        role: s.startNotesRole,
        instructions: s.startNotesDo,
        face: face('complot-start-notes', 'amber'),
      },
    });
  }
  starts.push({
    id: 'research',
    title: s.startResearch,
    line: s.startResearchLine,
    preset: {
      ...BLANK_PRESET,
      name: s.startResearchName,
      role: s.startResearchRole,
      instructions: s.startResearchDo,
      face: face('complot-start-research', 'blue'),
    },
  });
  starts.push({
    id: 'blank',
    title: s.startBlank,
    line: s.startBlankLine,
    preset: { ...BLANK_PRESET, face: face('complot-start-blank', 'violet') },
  });
  return starts;
}

/**
 * Before the first agent: the chief of staff greets, one sentence says what it
 * is for and one button makes it; under it, three real places to start with a
 * specialist instead.
 */
export function FirstRun() {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const lead = useMemo(() => chiefPreset(c), [c]);
  const [facts, setFacts] = useState<Facts | null>(null);
  const teams = useReadyTeams();
  const point = useStartingPoint();

  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the starting point moves
  useEffect(() => {
    let live = true;
    void Promise.all([
      host.call('projects.list').catch(() => [] as readonly Project[]),
      host
        .call('hosting.connection')
        .then((connection) => connection.state === 'connected')
        .catch(() => false),
    ]).then(([projects, hosted]) => {
      if (live) setFacts({ projects, hosted });
    });
    return () => {
      live = false;
    };
  }, [point]);

  const starts = useMemo(() => (facts === null ? [] : startsFrom(facts, s)), [facts, s]);

  return (
    <div className="ag-first">
      <div className="ag-first-inner">
        <div className="ch-meet" data-meet="">
          {lead.face !== null && (
            <Face seed={lead.face.seed} color={agentColor(lead.face.color)} size={96} />
          )}
          <h1 className="ag-first-title">{c.meetTitle}</h1>
          <p className="ag-first-line">{c.meetLine}</p>
          <Button
            variant="primary"
            size={36}
            data-action="create-chief"
            onClick={() => openCreate(lead)}
          >
            {c.meetCreate}
          </Button>
        </div>
        {teams.length > 0 && (
          <>
            <p className="ch-meet-or">{c.meetOrTeam}</p>
            <ReadyTeams teams={teams} />
          </>
        )}
        <p className="ch-meet-or">{c.meetOr}</p>
        <ul className="ag-starts" data-ready={facts === null ? undefined : ''}>
          {starts.map((start) => (
            <li key={start.id}>
              <button
                type="button"
                className="ag-start"
                data-start={start.id}
                // From nothing, its look follows what is written, as New agent's does.
                onClick={() => openCreate(start.id === 'blank' ? BLANK_PRESET : start.preset)}
              >
                {start.preset.face !== null && (
                  <Face
                    seed={start.preset.face.seed}
                    color={agentColor(start.preset.face.color)}
                    size={56}
                  />
                )}
                <span className="ag-start-text">
                  <span className="ag-start-title">{start.title}</span>
                  <span className="ag-start-line">{start.line}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
