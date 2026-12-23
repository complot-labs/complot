import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DESK_ALL, type DeskTool } from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { useStrings } from '../../lib/i18n';
import { orderedProjects } from '../code/derive';
import { useCodeData } from '../code/state';
import {
  type ContextStripProps,
  ProjectControl,
  type WorkspaceChoice,
  WorkspaceMenu,
} from '../composer';
import { useSectionVisible } from '../shell';
import { addDeskProject, chooseIn, closeLeaf, explain, resumeIn } from './actions';
import { ResumeControl, useClosed } from './Resume';
import { useShellName } from './shell-name';
import { sizeOf } from './size';
import { type Blank, changeBlank, launch } from './state';
import { deskStrings } from './strings';
import { EarlyKeys, type PlaceState, Room, Starting } from './TerminalBody';
import { ToolGrid } from './ToolGrid';

/** The projects as the picker lists them. */
export function projectChoice(
  projects: readonly Project[],
  value: string | null,
  onChange: (id: string) => void,
): ContextStripProps['project'] {
  return {
    value,
    options: orderedProjects(projects)
      .filter((project) => project.exists)
      .map(({ id, name, path }) => ({ id, name, path })),
    onChange,
    onAdd: () =>
      void addDeskProject().then((project) => {
        if (project !== undefined) onChange(project.id);
      }),
  };
}

export interface EmptyPlaceProps extends PlaceState {
  readonly leaf: string;
  readonly blank: Blank;
  readonly place: string;
  readonly tools: readonly DeskTool[];
}

/** An empty place among the others: the tools, and where the one chosen opens. */
export function EmptyPlace({ leaf, blank, place, tools, active, shown }: EmptyPlaceProps) {
  const { projects } = useCodeData();
  const [workspace, setWorkspace] = useState<WorkspaceChoice>('root');
  const project = projects.find((one) => one.id === blank.projectId);
  const canCopy = project?.git.isRepository === true;
  const shell = useShellName();
  const visible = useSectionVisible('terminals');
  const closed = useClosed(blank.projectId, shown && visible);
  return (
    <div className="desk-pick">
      <ToolGrid
        tools={tools}
        shell={shell}
        keys={active && shown && visible}
        onPick={(tool) =>
          chooseIn(leaf, tool, {
            projectId: blank.projectId,
            worktree: canCopy && workspace === 'worktree',
          })
        }
        onCancel={() => void closeLeaf(leaf)}
      />
      {/* On a project's own screen its name is said already. */}
      <div className="composer-context">
        {place === DESK_ALL && (
          <ProjectControl
            project={projectChoice(projects, blank.projectId, (id) =>
              changeBlank(leaf, { projectId: id }),
            )}
          />
        )}
        {canCopy && <WorkspaceMenu value={workspace} onChange={setWorkspace} />}
        <ResumeControl
          key={blank.projectId}
          projectId={blank.projectId}
          tools={tools}
          closed={closed}
          onPick={(ask) => resumeIn(leaf, ask)}
        />
      </div>
      {blank.failed !== null && (
        <p className="desk-failed" role="alert">
          {blank.failed}
        </p>
      )}
    </div>
  );
}

export interface OpeningPlaceProps extends PlaceState {
  readonly leaf: string;
  readonly blank: Blank;
  /** The name of what opens in it. */
  readonly name: string;
}

/** A place whose terminal is on its way: it asks for it once it stands, with the size it has. */
export function OpeningPlace({ leaf, blank, name, active, shown, settled }: OpeningPlaceProps) {
  const s = useStrings(deskStrings);
  const room = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);
  // On a page that is not on screen nothing settles: it is asked for all the same.
  useEffect(() => {
    if (shown) return;
    const timer = setTimeout(() => setGone(true));
    return () => clearTimeout(timer);
  }, [shown]);
  const ready = settled || gone;
  useLayoutEffect(() => {
    if (ready) void launch(leaf, sizeOf(room.current), explain);
  }, [ready, leaf]);
  const { ask } = blank;
  const goesOn = ask?.kind === 'reopen' || ask?.earlier !== undefined;
  const copy = ask?.kind === 'open' && ask.worktree;
  const words = copy ? s.creatingCopy : goesOn ? s.resuming(name) : s.starting(name);
  return (
    <div className="desk-term">
      <Room ref={room} />
      <Starting name={leaf} words={words} />
      {/* A shell that opens with a command of its own takes nothing before it. */}
      {(ask?.kind !== 'open' || ask.command === undefined) && (
        <EarlyKeys name={leaf} label={words} active={active && shown} />
      )}
    </div>
  );
}
