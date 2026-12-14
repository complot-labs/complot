/**
 * Start again on a routine that ended, from the room's ended line. A routine whose end date
 * has passed needs a new end first: the toast says so and opens the schedule, where its row
 * gives it one. Any other failure says what went wrong, as everywhere in Agents.
 */
import { RpcError } from '../../../../shared/rpc/errors';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { toast } from '../../../ui/Toast';
import { fail, messageOf } from '../actions';
import { openSchedule } from './store';
import { scheduleStrings } from './strings';

export function startRoutineAgain(id: string): void {
  host.call('agents.setRoutineActive', { id, active: true }).catch((error: unknown) => {
    if (error instanceof RpcError && error.code === 'agents.life_passed') {
      toast({
        text: messageOf(error),
        action: { label: currentStrings(scheduleStrings).openSchedule, run: openSchedule },
      });
      return;
    }
    fail(error);
  });
}
