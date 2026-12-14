/**
 * The system's own sleep and wake, handed to the host: watches look at nothing while the
 * computer sleeps and once each when it wakes, paced from then (`WatchRunner.suspend`/`resume`).
 * Without this the host noticed a wake only when its next timer fired, up to a minute late.
 *
 * With `test` (a development build started with `COMPLOT_TEST_POWER=1`), a test hands the app
 * those same signals: `globalThis.__complotPower('suspend' | 'resume')` emits them on
 * `powerMonitor`, so they go the way the system's do.
 */
import { powerMonitor } from 'electron';
import type { Logger } from '../node/log';
import type { Contract } from '../shared/contract';
import type { RpcClient } from '../shared/rpc/client';

type PowerState = 'suspend' | 'resume';

declare global {
  var __complotPower: ((state: PowerState) => void) | undefined;
}

export interface PowerOptions {
  readonly client: RpcClient<Contract>;
  readonly log: Logger;
  readonly test: boolean;
}

/** Starts passing the power events on. Returns the remover. */
export function startPower(options: PowerOptions): () => void {
  const { client, log } = options;
  const tell = (state: PowerState): void => {
    log.info('power', { state });
    client.call('agents.power', { state }).catch((error: unknown) => {
      log.warn('power event not passed on', { state, error });
    });
  };
  const suspend = (): void => tell('suspend');
  const resume = (): void => tell('resume');
  powerMonitor.on('suspend', suspend);
  powerMonitor.on('resume', resume);
  if (options.test) {
    globalThis.__complotPower = (state) => {
      powerMonitor.emit(state);
    };
  }
  return () => {
    powerMonitor.off('suspend', suspend);
    powerMonitor.off('resume', resume);
    globalThis.__complotPower = undefined;
  };
}
