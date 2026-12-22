import { type ReactElement, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { ChevronControl } from '../../ui/ChevronControl';
import { Menu, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../../ui/Menu';
import { Tooltip } from '../../ui/Tooltip';
import { WorkingMark } from './motif';
import { composerStrings } from './strings';
import type { BranchOption, ContextStripProps, ListSource, ProjectOption } from './types';

type Listed<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly items: readonly T[] }
  | { readonly state: 'failed'; readonly reason: string };

/** Reads a list when its menu opens; an array is ready at once. */
function useList<T>(source: ListSource<T>): readonly [Listed<T>, (open: boolean) => void] {
  // A source that turns into a reader later (the branch control appears) has not been read yet.
  const [listed, setListed] = useState<Listed<T>>({ state: 'loading' });
  const onOpen = (open: boolean): void => {
    if (!open || typeof source !== 'function') return;
    source().then(
      (items) => setListed({ state: 'ready', items }),
      (error: unknown) =>
        setListed({
          state: 'failed',
          reason: error instanceof Error ? error.message : String(error),
        }),
    );
  };
  const current: Listed<T> =
    typeof source === 'function' ? listed : { state: 'ready', items: source };
  return [current, onOpen];
}

/** A filter row only above this many rows: the kit's number for a menu. */
const FILTER_ABOVE = 10;

/** `value`, held still while `frozen`: a menu is rebuilt when its filter row comes or goes. */
function useHeld<T>(value: T, frozen: boolean): T {
  const [held, setHeld] = useState(value);
  if (!frozen && held !== value) setHeld(value);
  return frozen ? held : value;
}

function Pending<T>({ listed, empty }: { readonly listed: Listed<T>; readonly empty: string }) {
  const s = useStrings(composerStrings);
  if (listed.state === 'loading') {
    return (
      <div className="composer-trigger-note">
        <WorkingMark size={14} />
      </div>
    );
  }
  if (listed.state === 'failed') {
    return <div className="composer-trigger-note">{s.listFailed(listed.reason)}</div>;
  }
  return listed.items.length === 0 ? <div className="composer-trigger-note">{empty}</div> : null;
}

export interface ProjectMenuProps {
  readonly project: ContextStripProps['project'];
  /** What opens it, drawn with the project chosen now (`undefined` until the list is read). */
  readonly trigger: (chosen: ProjectOption | undefined) => ReactElement<Record<string, unknown>>;
  readonly side?: 'top' | 'bottom';
  readonly align?: 'start' | 'center' | 'end';
}

/**
 * The project picker: the projects, a filter when there are many, and Add project. The strip
 * under a new thread's box opens it, and so does the project's name in the question above it.
 */
export function ProjectMenu({
  project,
  trigger,
  side = 'bottom',
  align = 'start',
}: ProjectMenuProps) {
  const s = useStrings(composerStrings);
  const [projects, loadProjects] = useList<ProjectOption>(project.options);
  const projectItems = projects.state === 'ready' ? projects.items : [];
  const chosen = projectItems.find((option) => option.id === project.value);
  return (
    <Menu
      side={side}
      align={align}
      filter={projectItems.length > FILTER_ABOVE}
      filterLabel={s.filterProjects}
      onOpenChange={loadProjects}
      trigger={trigger(chosen)}
    >
      <Pending listed={projects} empty={s.noProjects} />
      <MenuRadioGroup value={project.value} onValueChange={project.onChange}>
        {projectItems.map((option) => (
          <MenuRadioItem key={option.id} value={option.id} icon="folder" tip={option.path}>
            {option.name}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      {project.onAdd !== undefined && (
        <>
          {projectItems.length > 0 && <MenuSeparator />}
          <MenuItem icon="folder-plus" onSelect={project.onAdd}>
            {s.addFolder}
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

/** The project picker as a quiet chevron control: the project's name. */
export function ProjectControl({ project }: Pick<ContextStripProps, 'project'>) {
  const s = useStrings(composerStrings);
  return (
    <ProjectMenu
      project={project}
      side="bottom"
      align="start"
      trigger={(chosen) => (
        <ChevronControl
          size={24}
          icon="folder"
          label={chosen?.name ?? s.chooseProject}
          title={chosen?.path}
          aria-label={`${s.project}: ${chosen?.name ?? s.chooseProject}`}
          data-control="project"
        />
      )}
    />
  );
}

/** The project's folder, or a new worktree of it. */
export function WorkspaceMenu({ value, onChange }: NonNullable<ContextStripProps['workspace']>) {
  const s = useStrings(composerStrings);
  const label = value === 'worktree' ? s.workspaceWorktree : s.workspaceRoot;
  return (
    <Menu
      side="bottom"
      align="start"
      trigger={
        <ChevronControl
          size={24}
          icon={value === 'worktree' ? 'git-fork' : 'laptop'}
          label={label}
          aria-label={`${s.workspace}: ${label}`}
          data-control="workspace"
        />
      }
    >
      <MenuRadioGroup value={value} onValueChange={onChange}>
        <MenuRadioItem value="root" icon="laptop">
          {s.workspaceRoot}
        </MenuRadioItem>
        <MenuRadioItem value="worktree" icon="git-fork">
          {s.workspaceWorktree}
        </MenuRadioItem>
      </MenuRadioGroup>
    </Menu>
  );
}

/**
 * Under the composer of a thread that has not started: where it will run.
 * Project, workspace and base branch, each a quiet chevron control. Once the
 * thread starts its caller stops passing the strip. The menus open under the
 * strip, off the pill; with no room there the positioner turns them upward.
 */
export function ContextStrip({
  project,
  reading,
  workspace,
  branch,
  behind,
  issues,
}: ContextStripProps) {
  const s = useStrings(composerStrings);
  const [branches, loadBranches] = useList<BranchOption>(branch?.options ?? []);
  const branchItems =
    branches.state === 'ready'
      ? [...branches.items].sort(
          (a, b) => Number(b.isDefault ?? false) - Number(a.isDefault ?? false),
        )
      : [];
  // Branches are read late, so the count is asked for as soon as the control is aimed at.
  const [branchOpen, setBranchOpen] = useState(false);
  const branchFilter = useHeld(branchItems.length > FILTER_ABOVE, branchOpen);
  const warmBranches = (): void => {
    if (branches.state === 'loading') loadBranches(true);
  };
  return (
    <div className="composer-context">
      <ProjectControl project={project} />
      {reading === true && (
        <span className="composer-context-note" role="status">
          <WorkingMark size={12} />
          {s.readingFolder}
        </span>
      )}
      {workspace !== undefined && <WorkspaceMenu {...workspace} />}
      {branch !== undefined && (
        <Menu
          side="bottom"
          align="start"
          filter={branchFilter}
          filterLabel={s.filterBranches}
          onOpenChange={(open) => {
            setBranchOpen(open);
            loadBranches(open);
          }}
          trigger={
            <ChevronControl
              size={24}
              icon="git-branch"
              label={branch.value ?? s.chooseBranch}
              aria-label={`${s.baseBranch}: ${branch.value ?? s.chooseBranch}`}
              data-control="branch"
              onPointerEnter={warmBranches}
              onFocus={warmBranches}
            />
          }
        >
          <Pending listed={branches} empty={s.noBranches} />
          <MenuRadioGroup value={branch.value} onValueChange={branch.onChange}>
            {branchItems.map((option) => (
              <MenuRadioItem key={option.name} value={option.name} icon="git-branch">
                {option.name}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </Menu>
      )}
      {behind !== undefined && (
        <Tooltip label={behind.tip} side="bottom">
          {behind.onUpdate === undefined ? (
            <span className="composer-context-note">{behind.label}</span>
          ) : (
            <Button
              size={24}
              icon="arrow-down"
              className="composer-context-act"
              data-control="behind"
              onClick={behind.onUpdate}
            >
              {behind.label}
            </Button>
          )}
        </Tooltip>
      )}
      {issues !== undefined && (
        <Button
          size={24}
          icon="circle-dot"
          className="composer-context-act"
          data-control="issues"
          onClick={issues.onOpen}
        >
          {issues.label}
        </Button>
      )}
    </div>
  );
}
