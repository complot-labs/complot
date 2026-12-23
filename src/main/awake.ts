import type { Logger } from '../node/log';
import type { Contract } from '../shared/contract';
import type { RpcClient } from '../shared/rpc/client';

/**
 * Keeps the computer from going to sleep by itself while someone may be waiting for it on their
 * phone: the way to the phone is on, a phone is paired and something works. The host says when
 * (`pocket.awakeChanged`); the moment one of the three ends, so does this. The screen turns off as
 * always, a sleep the person asks for is theirs, and no setting of the system is touched.
 */
export interface AwakeOptions {
  readonly client: Pick<RpcClient<Contract>, 'call' | 'on' | 'onStatus' | 'status'>;
  /** Electron's `powerSaveBlocker`. */
  readonly blocker: {
    start(type: 'prevent-app-suspension'): number;
    stop(id: number): unknown;
  };
  readonly log: Logger;
}

/** Starts it. Returns what lets go for good, at quit. */
export function startAwake({ client, blocker, log }: AwakeOptions): () => void {
  let held: number | null = null;
  let ended = false;
  const hold = (awake: boolean): void => {
    if (awake === (held !== null) || (awake && ended)) return;
    if (held === null) held = blocker.start('prevent-app-suspension');
    else {
      blocker.stop(held);
      held = null;
    }
    log.info('kept awake for a phone', { awake });
  };
  const ask = (): void => {
    client.call('pocket.awake').then(hold, () => hold(false));
  };
  const offs = [
    client.on('pocket.awakeChanged', hold),
    // A host that stopped says nothing more: nothing works until another one says so.
    client.onStatus((status) => {
      if (status === 'connected') ask();
      else hold(false);
    }),
  ];
  if (client.status === 'connected') ask();
  return () => {
    ended = true;
    hold(false);
    for (const off of offs) off();
  };
}
