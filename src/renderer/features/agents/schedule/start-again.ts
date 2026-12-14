/**
 * Start again on a routine that ended. A routine whose end date has passed needs a new end
 * first: it is asked for there and then, where Start again was pressed (`StartAgain`), and
 * the routine starts with it. Any other failure says what went wrong, as everywhere in Agents.
 */
import type { Life } from '../../../../shared/routine-life';

export { type NewEnd, newLife } from './model';

import { RpcError } from '../../../../shared/rpc/errors';
import { host } from '../../../lib/host';
import { fail, messageOf } from '../actions';

/**
 * Starts it again. Resolves with why it could not when only a new end will do (its date
 * passed), `null` when it started (or failed and said so).
 */
export async function startAgain(kind: 'routine' | 'watch', id: string): Promise<string | null> {
  try {
    if (kind === 'watch') await host.call('agents.setWatchActive', { id, active: true });
    else await host.call('agents.setRoutineActive', { id, active: true });
    return null;
  } catch (error) {
    if (error instanceof RpcError && error.code === 'agents.life_passed') return messageOf(error);
    fail(error);
    return null;
  }
}

/** Gives an ended routine its new end, then starts it. */
export async function startWithEnd(id: string, life: Life): Promise<void> {
  await host.call('agents.updateRoutine', {
    id,
    patch: { name: null, instruction: null, schedule: null, timeZone: null, target: null, life },
  });
  await host.call('agents.setRoutineActive', { id, active: true });
}
