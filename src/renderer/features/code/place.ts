import type { ThreadWorkspace } from '../../../shared/code';
import type { Project } from '../../../shared/projects';

/** A thread's own copy of a project as the screen names it. */
export interface CopyName {
  /** The project's name. */
  readonly name: string;
  /** The copy's branch; null while it has none. */
  readonly branch: string | null;
}

/**
 * How a thread's own copy of a project is named wherever its folder would be:
 * the project and the branch. The folder itself is the app's (a name and a
 * few letters under the data folder) and says nothing to the person. Null for
 * a thread that works in a folder the person knows (the project's, or none).
 */
export function copyName(
  workspace: ThreadWorkspace | undefined,
  projects: readonly Project[],
): CopyName | null {
  if (workspace === undefined || workspace.kind !== 'worktree') return null;
  const project = projects.find((entry) => entry.id === workspace.projectId);
  if (project === undefined) return null;
  return { name: project.name, branch: workspace.branch };
}

/** One line of it: "shop-app · feat/login". */
export function copyTitle(copy: CopyName): string {
  return copy.branch === null ? copy.name : `${copy.name} · ${copy.branch}`;
}
