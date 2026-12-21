import { type DragEvent, type MouseEvent, memo } from 'react';
import type { ThreadWorkspace } from '../../../../shared/code';
import type { RunGroup } from '../../../../shared/code-groups';
import type { ProviderStatus, Thread } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { setSetting } from '../../../lib/settings';
import { ContextMenu } from '../../../ui/ContextMenu';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu } from '../../../ui/Menu';
import { Row } from '../../../ui/Row';
import { Tooltip } from '../../../ui/Tooltip';
import { openNew, renameProject } from '../actions';
import { GroupBlock } from '../compare/GroupBlock';
import { sidebarEntries } from '../compare/model';
import type { ProjectGroup } from '../derive';
import { type PullRequestGlyph, setRenaming } from '../state';
import { codeStrings } from '../strings';
import { InlineEdit } from './InlineEdit';
import { ProjectMenuItems } from './menus';
import { sameBlock } from './same-block';
import { ThreadRow } from './ThreadRow';

/** What a dragged project carries. */
export const PROJECT_DRAG = 'application/x-complot-project';

const NONE: readonly string[] = [];

export interface ProjectBlockProps {
  readonly group: ProjectGroup;
  readonly collapsed: boolean;
  /** `thread:<id>` or `project:<id>` being renamed in place. */
  readonly renaming: string | null;
  readonly openId: string | null;
  readonly chosen: ReadonlySet<string>;
  readonly workspaces: ReadonlyMap<string, ThreadWorkspace>;
  readonly pullRequests: ReadonlyMap<string, PullRequestGlyph>;
  /** Where a dragged project would land relative to this one. */
  readonly drop: 'before' | 'after' | null;
  readonly onToggle: (projectId: string) => void;
  readonly onPick: (threadId: string, event: MouseEvent) => void;
  /** Requests sent to several tools: their runs stand together under one row. */
  readonly runs: SidebarRuns;
}

export interface SidebarRuns {
  readonly byThread: ReadonlyMap<string, { readonly group: RunGroup }>;
  readonly threads: ReadonlyMap<string, Thread>;
  readonly providers: readonly ProviderStatus[];
  readonly openGroupId: string | null;
}

/** A project and its threads: a folder row that folds, with a `+` and an overflow under the pointer. */
export const ProjectBlock = memo(function ProjectBlock({
  group,
  collapsed,
  renaming,
  openId,
  chosen,
  workspaces,
  pullRequests,
  drop,
  onToggle,
  onPick,
  runs,
}: ProjectBlockProps) {
  const s = useStrings(codeStrings);
  const { project, threads } = group;
  const together = chosen.size > 1 ? [...chosen] : NONE;
  const onDragStart = (event: DragEvent): void => {
    event.dataTransfer.setData(PROJECT_DRAG, project.id);
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="code-project" data-project={project.id} data-drop={drop ?? undefined}>
      {renaming === `project:${project.id}` ? (
        <div className="ui-row" data-size="28" data-selected="">
          <span className="ui-row-lead">
            <Icon name={collapsed ? 'folder' : 'folder-open'} />
          </span>
          <InlineEdit
            value={project.name}
            label={s.rename}
            onCommit={(text) => void renameProject(project.id, text)}
            onDone={() => setRenaming(null)}
          />
        </div>
      ) : (
        <ContextMenu menu={<ProjectMenuItems project={project} />}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: dragging reorders; the same is in the menu's Pin and in the order kept by the host */}
          <div
            className="code-project-head"
            draggable
            onDragStart={onDragStart}
            data-missing={project.exists ? undefined : ''}
          >
            <Row
              icon={collapsed ? 'folder' : 'folder-open'}
              title={project.name}
              trailing={
                !project.exists ? (
                  <Tooltip label={s.folderMissing}>
                    <span className="code-row-meta" data-tone="warn">
                      <Icon name="triangle-alert" size={12} />
                    </span>
                  </Tooltip>
                ) : project.pinned ? (
                  <span className="code-row-meta">
                    <Icon name="pin" size={12} />
                  </span>
                ) : undefined
              }
              actions={
                <>
                  {project.exists && (
                    <IconButton
                      size={24}
                      icon="plus"
                      label={s.newThreadIn(project.name)}
                      onClick={() => openNew(project.id)}
                    />
                  )}
                  <Menu
                    align="start"
                    trigger={<IconButton size={24} icon="ellipsis" label={s.more} />}
                  >
                    <ProjectMenuItems project={project} />
                  </Menu>
                </>
              }
              onClick={() => onToggle(project.id)}
            />
          </div>
        </ContextMenu>
      )}
      {!collapsed &&
        (threads.length === 0 ? (
          group.hidden > 0 ? (
            // Every thread here is archived: the line is the way to see them.
            <button
              type="button"
              className="code-none"
              onClick={() => void setSetting('code.showArchived', true)}
            >
              {s.onlyArchived}
            </button>
          ) : (
            <p className="code-none">{s.noThreadsHere}</p>
          )
        ) : (
          sidebarEntries(threads, runs.byThread).map((entry) =>
            entry.kind === 'group' ? (
              <GroupBlock
                key={entry.group.id}
                group={entry.group}
                threads={entry.threads}
                allThreads={runs.threads}
                workspaces={workspaces}
                providers={runs.providers}
                open={runs.openGroupId === entry.group.id}
                openThreadId={openId}
                onPick={onPick}
              />
            ) : (
              <ThreadRow
                key={entry.thread.id}
                thread={entry.thread}
                workspace={workspaces.get(entry.thread.id)}
                pullRequest={pullRequests.get(entry.thread.id)}
                open={openId === entry.thread.id}
                chosen={chosen.has(entry.thread.id)}
                together={chosen.has(entry.thread.id) ? together : NONE}
                renaming={renaming === `thread:${entry.thread.id}`}
                onPick={onPick}
              />
            ),
          )
        ))}
    </div>
  );
}, sameBlock);
