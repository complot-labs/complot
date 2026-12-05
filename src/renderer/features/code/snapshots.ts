import { host } from '../../lib/host';
import { registerTurnSnapshots } from './workbench';

/**
 * The seam's "changes of this turn": the git snapshots the host takes before
 * and after every turn of a Code thread. Whatever shows a turn's changes
 * reads them through the seam and never calls the host for them itself.
 */
registerTurnSnapshots({
  list: async (threadId) => {
    const turns = await host.call('code.turns', { threadId });
    return turns.map(({ turnId, before, after }) => ({ turnId, before, after }));
  },
  subscribe: (listener) => host.on('code.turnsChanged', ({ threadId }) => listener(threadId)),
});
