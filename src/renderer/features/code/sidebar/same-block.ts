import type { ProjectBlockProps } from './ProjectBlock';

/**
 * Whether a block would draw the same: the sidebar draws again for every thread that changes
 * anywhere, a thread opened, a rename begun, and a block is asked only about its own project
 * and threads. Twenty projects then cost one block for a change, not twenty.
 */
export function sameBlock(before: ProjectBlockProps, after: ProjectBlockProps): boolean {
  if (
    before.collapsed !== after.collapsed ||
    before.drop !== after.drop ||
    before.onToggle !== after.onToggle ||
    before.onPick !== after.onPick ||
    before.group.project !== after.group.project ||
    before.group.hidden !== after.group.hidden
  ) {
    return false;
  }
  const threads = before.group.threads;
  const next = after.group.threads;
  if (threads.length !== next.length) return false;
  const mine = `project:${before.group.project.id}`;
  if ((before.renaming === mine) !== (after.renaming === mine)) return false;
  let picked = false;
  for (let index = 0; index < threads.length; index++) {
    const thread = threads[index];
    if (thread === undefined || thread !== next[index]) return false;
    const id = thread.id;
    // Runs of one request stand together and read more than their own thread: asked whole.
    if (before.runs.byThread.has(id) || after.runs.byThread.has(id)) {
      return (
        before.group === after.group &&
        before.runs === after.runs &&
        before.workspaces === after.workspaces &&
        before.pullRequests === after.pullRequests &&
        before.openId === after.openId &&
        before.chosen === after.chosen &&
        before.renaming === after.renaming
      );
    }
    if (
      before.workspaces.get(id) !== after.workspaces.get(id) ||
      before.pullRequests.get(id) !== after.pullRequests.get(id) ||
      (before.openId === id) !== (after.openId === id) ||
      before.chosen.has(id) !== after.chosen.has(id) ||
      (before.renaming === `thread:${id}`) !== (after.renaming === `thread:${id}`)
    ) {
      return false;
    }
    if (after.chosen.has(id)) picked = true;
  }
  // A picked row's menu is about every thread picked, here or in another project.
  return !picked || before.chosen === after.chosen;
}
