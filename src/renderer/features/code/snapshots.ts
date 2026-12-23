import { host } from '../../lib/host';
import { activeThread, isDesk, registerTurnSnapshots, type TurnSnapshots } from './workbench';

/**
 * The seam's "changes of this turn": the git snapshots the host takes before
 * and after every turn of a Code thread. Whatever shows a turn's changes
 * reads them through the seam and never calls the host for them itself.
 *
 * The list of the thread on screen is read as it comes on screen and kept, so
 * what shows it (the Changes tab's scopes) is drawn whole from its first frame.
 */
const KEPT = 8;
const lists = new Map<string, readonly TurnSnapshots[]>();

async function list(threadId: string): Promise<readonly TurnSnapshots[]> {
  const turns = await host.call('code.turns', { threadId });
  const next = turns.map(({ turnId, before, after, undone }) => ({
    turnId,
    before,
    after,
    undone,
  }));
  lists.delete(threadId);
  lists.set(threadId, next);
  if (lists.size > KEPT) {
    const oldest = lists.keys().next();
    if (oldest.done !== true) lists.delete(oldest.value);
  }
  return next;
}

registerTurnSnapshots({
  list,
  subscribe: (listener) => host.on('code.turnsChanged', ({ threadId }) => listener(threadId)),
  known: (threadId) => lists.get(threadId) ?? null,
});

let onScreen: string | null = null;
const followScreen = (): void => {
  const context = activeThread.get();
  const threadId = context === null || isDesk(context) ? null : context.threadId;
  if (threadId === onScreen) return;
  onScreen = threadId;
  if (threadId !== null) void list(threadId).catch(() => undefined);
};
activeThread.subscribe(followScreen);
followScreen();
host.on('code.turnsChanged', ({ threadId }) => {
  if (lists.has(threadId)) void list(threadId).catch(() => undefined);
});
