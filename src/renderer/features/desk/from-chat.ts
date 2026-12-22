import type { ThreadWorkspace } from '../../../shared/code';
import { DESK_TOOLS } from '../../../shared/desk';
import type { Thread } from '../../../shared/sessions';

/**
 * Whether a thread's conversation can go on in a terminal: its tool runs in one, something was
 * said in it, it belongs to a project, and it is at rest (two programs are never on one
 * conversation).
 */
export function canGoToTerminal(thread: Thread, workspace: ThreadWorkspace | undefined): boolean {
  if (!(DESK_TOOLS as readonly string[]).includes(thread.providerId)) return false;
  if (thread.preview === null || thread.archivedAt !== null) return false;
  if (thread.state === 'running' || thread.state === 'waiting' || thread.queued.length > 0) {
    return false;
  }
  if (workspace !== undefined && workspace.state !== 'ready') return false;
  const projectId =
    workspace?.projectId ?? (thread.scope.kind === 'project' ? thread.scope.projectId : null);
  return projectId !== null;
}
