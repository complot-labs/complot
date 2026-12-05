import { useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { ChevronControl } from '../../ui/ChevronControl';
import { Menu, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../../ui/Menu';
import { WorkingMark } from './motif';
import { composerStrings } from './strings';
import type { BranchOption, ContextStripProps, ListSource, ProjectOption } from './types';

type Listed<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly items: readonly T[] }
  | { readonly state: 'failed'; readonly reason: string };

/** Reads a list when its menu opens; an array is ready at once. */
function useList<T>(source: ListSource<T>): readonly [Listed<T>, (open: boolean) => void] {
  const [listed, setListed] = useState<Listed<T>>(
    typeof source === 'function' ? { state: 'loading' } : { state: 'ready', items: source },
  );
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

/**
 * Under the composer of a thread that has not started: where it will run.
 * Project, workspace and base branch, each a quiet chevron control. Once the
 * thread starts its caller stops passing the strip.
 */
export function ContextStrip({ project, workspace, branch }: ContextStripProps) {
  const s = useStrings(composerStrings);
  const [projects, loadProjects] = useList<ProjectOption>(project.options);
  const [branches, loadBranches] = useList<BranchOption>(branch?.options ?? []);
  const projectItems = projects.state === 'ready' ? projects.items : [];
  const branchItems =
    branches.state === 'ready'
      ? [...branches.items].sort(
          (a, b) => Number(b.isDefault ?? false) - Number(a.isDefault ?? false),
        )
      : [];
  const chosen = projectItems.find((option) => option.id === project.value);
  return (
    <div className="composer-context">
      <Menu
        side="top"
        align="start"
        filter={projectItems.length > 10}
        filterLabel={s.filterProjects}
        onOpenChange={loadProjects}
        trigger={
          <ChevronControl
            size={24}
            icon="folder"
            label={chosen?.name ?? s.chooseProject}
            title={chosen?.path}
            aria-label={`${s.project}: ${chosen?.name ?? s.chooseProject}`}
            data-control="project"
          />
        }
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
      {workspace !== undefined && (
        <Menu
          side="top"
          align="start"
          trigger={
            <ChevronControl
              size={24}
              icon={workspace.value === 'worktree' ? 'git-fork' : 'laptop'}
              label={workspace.value === 'worktree' ? s.workspaceWorktree : s.workspaceRoot}
              aria-label={`${s.workspace}: ${
                workspace.value === 'worktree' ? s.workspaceWorktree : s.workspaceRoot
              }`}
              data-control="workspace"
            />
          }
        >
          <MenuRadioGroup value={workspace.value} onValueChange={workspace.onChange}>
            <MenuRadioItem value="root" icon="laptop">
              {s.workspaceRoot}
            </MenuRadioItem>
            <MenuRadioItem value="worktree" icon="git-fork">
              {s.workspaceWorktree}
            </MenuRadioItem>
          </MenuRadioGroup>
        </Menu>
      )}
      {branch !== undefined && (
        <Menu
          side="top"
          align="start"
          filter
          filterLabel={s.filterBranches}
          onOpenChange={loadBranches}
          trigger={
            <ChevronControl
              size={24}
              icon="git-branch"
              label={branch.value ?? s.chooseBranch}
              aria-label={`${s.baseBranch}: ${branch.value ?? s.chooseBranch}`}
              data-control="branch"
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
    </div>
  );
}
