import { host } from '../../lib/host';
import { codeData } from '../code/state';
import { activeThread } from '../code/workbench';
import { baseKey, FolderChecks } from './check';
import type { OwnProject } from './scope';

/**
 * The one set of folder answers of the window, asked of the host's files
 * domain, and what "an answer is being written" means here.
 */

let wrote = false;

/**
 * Called for every piece of a block that is still being written, and it is
 * all that block costs here: no candidate is looked for until the block is done.
 */
export function sawWriting(): void {
  wrote = true;
}

/**
 * Whether an answer was being written since this was last asked: a block was
 * drawn as it arrived, or a conversation on screen still shows its text coming.
 */
function writing(): boolean {
  const seen = wrote;
  wrote = false;
  return seen || document.querySelector('.th-prose[data-live]') !== null;
}

export const folderChecks = new FolderChecks({
  ask: (base, paths) => host.call('files.folders', { base, paths }),
  busy: writing,
  now: () => performance.now(),
  setTimer: (run, ms) => window.setTimeout(run, ms),
});

/** The project of the Code thread on screen, when `base` is where that thread works. */
export function ownProject(base: string): OwnProject | null {
  const thread = activeThread.get();
  if (thread === null || thread.cwd === null || thread.projectId === null) return null;
  if (baseKey(thread.cwd) !== baseKey(base)) return null;
  const { projectId } = thread;
  return codeData.get().projects.find((project) => project.id === projectId) ?? null;
}
