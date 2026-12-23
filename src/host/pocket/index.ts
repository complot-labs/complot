import type { PocketState } from '../../shared/pocket';
import { RpcError } from '../../shared/rpc/errors';
import { defineDomain } from '../kernel/domain';

/** The way in from the person's phone. */
export default defineDomain('pocket', {
  setup() {
    const off: PocketState = {
      on: false,
      road: null,
      phones: [],
      asking: null,
      toldPublicName: false,
    };
    const closed = (): never => {
      throw new RpcError('pocket.off', 'The phone is off');
    };
    return {
      state: () => off,
      turnOn: closed,
      turnOff: () => off,
      refresh: () => off,
      openStep: closed,
      tellPublicName: closed,
      invite: closed,
      endInvite: closed,
      answer: closed,
      remove: closed,
      look: closed,
      watch: closed,
      file: closed,
      pushKey: closed,
      subscribe: closed,
      unsubscribe: closed,
    };
  },
});
