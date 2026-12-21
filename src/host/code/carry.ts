/**
 * Where a Code thread's work stands, for a new session that continues its conversation (it moved
 * to another tool, or its tool lost the conversation): the folder it works in, the branch, and
 * every file it has changed so far, by name, as the folder holds them now.
 *
 * The files are measured, not guessed: between the snapshot taken before the thread's first turn
 * and the one after its latest finished turn, whatever wrote them (a tool's edit, a command it
 * ran). A turn undone since shows here as it is now. A folder without snapshots (no repository)
 * leaves the files to the engine, which names those the tool edited.
 */
import type { Thread } from '../../shared/sessions';
import type { HostServices } from '../services';
import type { CarryContext, CarryFile } from '../sessions/engine/service';
import type { CodeStore } from './store';

export interface CarryDeps {
  readonly store: Pick<CodeStore, 'workspace' | 'turns'>;
  readonly git: Pick<HostServices['git'], 'diff' | 'status'>;
}

function statusOf(status: string): CarryFile['status'] {
  if (status === 'added' || status === 'copied') return 'added';
  if (status === 'deleted') return 'deleted';
  if (status === 'renamed') return 'renamed';
  return 'modified';
}

/** `null` for a thread that is not the Code section's (an agent's, or one it does not hold). */
export async function carryOf(deps: CarryDeps, thread: Thread): Promise<CarryContext | null> {
  if (thread.scope.kind === 'agent') return null;
  const workspace = deps.store.workspace(thread.id);
  if (workspace === null) return null;
  const folder = workspace.folder ?? thread.cwd;
  if (!workspace.repository || workspace.folder === null) {
    return { folder, branch: null, files: null };
  }
  const branch =
    workspace.branch ??
    (await deps.git.status(workspace.folder).then(
      (status) => status.branch,
      () => null,
    ));
  const turns = deps.store.turns(thread.id).filter((turn) => turn.after !== null);
  const first = turns[0];
  const last = turns.at(-1);
  if (first === undefined || last?.after == null) return { folder, branch, files: null };
  const files = await deps.git
    .diff(workspace.folder, { kind: 'snapshots', from: first.before, to: last.after })
    .then(
      (summary) =>
        summary.files.map((file) => ({ path: file.path, status: statusOf(file.status) })),
      () => null,
    );
  return { folder, branch, files };
}
