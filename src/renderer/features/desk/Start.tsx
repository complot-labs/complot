import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DeskTerminal, DeskTool } from '../../../shared/desk';
import type { ExpoProject } from '../../../shared/expo';
import type { Project } from '../../../shared/projects';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { RelativeTime } from '../../ui/RelativeTime';
import { useCodeData } from '../code/state';
import { panel } from '../code/workbench';
import { ProjectControl, ProjectMenu, type WorkspaceChoice, WorkspaceMenu } from '../composer';
import { detect } from '../dock/device/projects';
import { Backdrop, type BackdropZone } from '../motif/backdrop/Backdrop';
import { useBackdropSettings } from '../motif/backdrop/settings';
import { AppMark } from '../motif/mark/AppMark';
import { addDeskProject, goTo, openHere } from './actions';
import { projectChoice } from './Places';
import { useShellName } from './shell-name';
import { deskStrings } from './strings';
import { ToolGrid } from './ToolGrid';
import { ToolMark } from './ToolMark';

/** The app's mark over the question, the size it has over a new thread's. */
const MARK_SIZE = 40;
/** What can go on under the tools, at most: the kept ones are more, and the list is not a history. */
const MOST_RESUMED = 3;

export interface StartProps {
  readonly project: Project | null;
  readonly tools: readonly DeskTool[];
  /** The view is on screen. */
  readonly visible: boolean;
}

/** Nothing is open here: the question, the tools, where they open, and what can go on. */
export function Start({ project, tools, visible }: StartProps) {
  const s = useStrings(deskStrings);
  const { projects } = useCodeData();
  const shell = useShellName();
  const backdrop = useBackdropSettings();
  const stage = useRef<HTMLDivElement>(null);
  const zones = useZones(stage, project?.id ?? null);
  const [workspace, setWorkspace] = useState<WorkspaceChoice>('root');
  const canCopy = project?.git.isRepository === true;
  const expo = useExpo(project?.path ?? null);
  const closed = useClosed(project?.id ?? null, visible);
  const choice = projectChoice(projects, project?.id ?? null, (id) => goTo(id));

  const open = (tool: DeskTool['id'] | null, projectId: string): void =>
    openHere(projectId, {
      kind: 'open',
      tool,
      worktree: canCopy && workspace === 'worktree',
    });

  return (
    <div ref={stage} className="desk-start">
      <div className="desk-start-back" aria-hidden="true">
        <Backdrop {...backdrop} clearZones={zones} paused={!visible} />
      </div>
      <h1 className="th-greeting" data-marked="">
        <span key={`mark:${project?.id ?? ''}`} className="th-greeting-mark">
          <AppMark size={MARK_SIZE} />
        </span>
        <span key={`words:${project?.id ?? ''}`} className="th-greeting-words">
          {project === null ? (
            s.questionFree
          ) : (
            <Question words={s.question} name={project.name} choice={choice} />
          )}
        </span>
      </h1>
      <div className="desk-start-box">
        <ToolGrid
          large
          tools={tools}
          shell={shell}
          keys={visible}
          onPick={(tool) => {
            if (project !== null) open(tool, project.id);
            // Without a project the folder is asked for first, and the tool opens in it.
            else
              void addDeskProject().then((added) => {
                if (added !== undefined) open(tool, added.id);
              });
          }}
        />
      </div>
      <div className="desk-start-under">
        <div className="composer-context">
          <ProjectControl project={choice} />
          {canCopy && <WorkspaceMenu value={workspace} onChange={setWorkspace} />}
        </div>
        {project !== null && (expo !== null || closed.length > 0) && (
          <ul className="desk-start-more">
            {expo !== null && (
              <li>
                <button
                  type="button"
                  className="desk-start-row"
                  data-action="expo"
                  onClick={() => {
                    openHere(project.id, {
                      kind: 'open',
                      tool: null,
                      worktree: false,
                      command: expo.start.command,
                    });
                    panel.open({ kind: 'device' });
                  }}
                >
                  <Icon name="smartphone" size={14} />
                  <span>{s.startExpo}</span>
                </button>
              </li>
            )}
            {closed.slice(0, MOST_RESUMED).map((terminal) => (
              <li key={terminal.id}>
                <button
                  type="button"
                  className="desk-start-row"
                  data-action="reopen"
                  onClick={() => openHere(project.id, { kind: 'reopen', terminal })}
                >
                  <ToolMark tool={terminal.tool} />
                  <span>{s.resumeNamed(terminal.title)}</span>
                  <small>
                    <RelativeTime date={terminal.activeAt} />
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const SLOT = '\u0000';

/** The question with the project's name in it, which opens the project picker. */
function Question({
  words,
  name,
  choice,
}: {
  readonly words: (project: string) => string;
  readonly name: string;
  readonly choice: ReturnType<typeof projectChoice>;
}) {
  const [before = '', after = ''] = words(SLOT).split(SLOT);
  return (
    <>
      {before}
      <ProjectMenu
        project={choice}
        side="bottom"
        align="center"
        trigger={() => (
          <button type="button" className="th-greeting-project" data-control="greeting-project">
            {name}
          </button>
        )}
      />
      {after}
    </>
  );
}

/** Where the background stays clear: the question and the box, as over a new thread. */
function useZones(
  stage: React.RefObject<HTMLDivElement | null>,
  mark: string | null,
): readonly BackdropZone[] {
  const [zones, setZones] = useState<readonly BackdropZone[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another project's question is another width
  useLayoutEffect(() => {
    const box = stage.current;
    if (box === null) return;
    const measure = (): void => {
      const origin = box.getBoundingClientRect();
      const parts = [box.querySelector('.th-greeting'), box.querySelector('.desk-tools')];
      setZones(
        parts.flatMap((element) => {
          if (element === null) return [];
          const { left, top, width, height } = element.getBoundingClientRect();
          return [{ x: left - origin.left, y: top - origin.top, width, height }];
        }),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [stage, mark]);
  return zones;
}

/** The Expo app of a folder; null when there is none, or while it is looked for. */
function useExpo(folder: string | null): ExpoProject | null {
  const [found, setFound] = useState<{ folder: string; expo: ExpoProject | null } | null>(null);
  useEffect(() => {
    if (folder === null) return;
    let live = true;
    void detect(folder).then((expo) => {
      if (live) setFound({ folder, expo });
    });
    return () => {
      live = false;
    };
  }, [folder]);
  return found !== null && found.folder === folder ? found.expo : null;
}

/** What was closed last in a project and can go on, read each time the screen comes up. */
function useClosed(projectId: string | null, visible: boolean): readonly DeskTerminal[] {
  const [found, setFound] = useState<{ of: string; list: readonly DeskTerminal[] } | null>(null);
  useEffect(() => {
    if (projectId === null || !visible) return;
    let live = true;
    host.call('desk.closed', { projectId }).then(
      (list) => {
        if (live) setFound({ of: projectId, list });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [projectId, visible]);
  return found !== null && found.of === projectId ? found.list : [];
}
