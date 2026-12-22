import type { ThreadWorkspace } from '../../../../shared/code';
import type { Project } from '../../../../shared/projects';
import type { Thread } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { MenuItem, MenuSeparator } from '../../../ui/Menu';
import { fromChat } from '../../desk/actions';
import { canGoToTerminal } from '../../desk/from-chat';
import { deskStrings } from '../../desk/strings';
import {
  archiveThreads,
  copyBranch,
  deleteThreads,
  openInEditor,
  openNew,
  pinProject,
  pinThread,
  removeProject,
  revealFolder,
  setUnread,
} from '../actions';
import { folderOf } from '../derive';
import { setRenaming } from '../state';
import { codeStrings } from '../strings';

export interface ThreadMenuProps {
  readonly thread: Thread;
  readonly workspace: ThreadWorkspace | undefined;
  /** The ids picked together with this thread; one or none means the menu is about this thread alone. */
  readonly together: readonly string[];
}

/** What can be done with a thread, for its context menu and its overflow menu alike. */
export function ThreadMenuItems({ thread, workspace, together }: ThreadMenuProps) {
  const s = useStrings(codeStrings);
  const d = useStrings(deskStrings);
  if (together.length > 1) {
    return (
      <>
        <MenuItem icon="archive" onSelect={() => void archiveThreads(together, true)}>
          {s.archiveCount(together.length)}
        </MenuItem>
        <MenuItem icon="trash" tone="danger" onSelect={() => void deleteThreads(together)}>
          {s.deleteCount(together.length)}
        </MenuItem>
      </>
    );
  }
  const folder = folderOf(thread, workspace);
  const branch = workspace?.branch ?? null;
  const archived = thread.archivedAt !== null;
  return (
    <>
      <MenuItem icon="pencil" onSelect={() => setRenaming(`thread:${thread.id}`)}>
        {s.rename}
      </MenuItem>
      {workspace !== undefined && (
        <MenuItem
          icon={workspace.pinned ? 'pin-off' : 'pin'}
          onSelect={() => void pinThread(thread.id, !workspace.pinned)}
        >
          {workspace.pinned ? s.unpin : s.pin}
        </MenuItem>
      )}
      <MenuItem
        icon={thread.unread ? 'check' : 'circle-dot'}
        onSelect={() => void setUnread(thread.id, !thread.unread)}
      >
        {thread.unread ? s.markRead : s.markUnread}
      </MenuItem>
      {canGoToTerminal(thread, workspace) && (
        <MenuItem icon="square-terminal" onSelect={() => void fromChat(thread.id)}>
          {d.continueInTerminal}
        </MenuItem>
      )}
      {(branch !== null || folder !== null) && <MenuSeparator />}
      {branch !== null && (
        <MenuItem icon="git-branch" onSelect={() => copyBranch(branch)}>
          {s.copyBranch}
        </MenuItem>
      )}
      {folder !== null && (
        <MenuItem icon="folder-open" onSelect={() => revealFolder(folder)}>
          {s.openFolder}
        </MenuItem>
      )}
      {folder !== null && (
        <MenuItem icon="code" onSelect={() => openInEditor(folder)}>
          {s.openInEditor}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem
        icon={archived ? 'archive-restore' : 'archive'}
        onSelect={() => void archiveThreads([thread.id], !archived)}
      >
        {archived ? s.restore : s.archive}
      </MenuItem>
      <MenuItem icon="trash" tone="danger" onSelect={() => void deleteThreads([thread.id])}>
        {s.delete}
      </MenuItem>
    </>
  );
}

/** What can be done with a project. */
export function ProjectMenuItems({ project }: { readonly project: Project }) {
  const s = useStrings(codeStrings);
  return (
    <>
      {project.exists && (
        <MenuItem icon="square-pen" onSelect={() => openNew(project.id)}>
          {s.newThread}
        </MenuItem>
      )}
      <MenuItem icon="pencil" onSelect={() => setRenaming(`project:${project.id}`)}>
        {s.rename}
      </MenuItem>
      <MenuItem
        icon={project.pinned ? 'pin-off' : 'pin'}
        onSelect={() => void pinProject(project.id, !project.pinned)}
      >
        {project.pinned ? s.unpin : s.pin}
      </MenuItem>
      {project.exists && (
        <>
          <MenuSeparator />
          <MenuItem icon="folder-open" onSelect={() => revealFolder(project.path)}>
            {s.openFolder}
          </MenuItem>
          <MenuItem icon="code" onSelect={() => openInEditor(project.path)}>
            {s.openInEditor}
          </MenuItem>
        </>
      )}
      <MenuSeparator />
      <MenuItem icon="x" tone="danger" onSelect={() => void removeProject(project)}>
        {s.removeProject}
      </MenuItem>
    </>
  );
}
