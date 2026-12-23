/**
 * The updates domain holds what main reports about updates of the app and
 * passes the person's requests (check now, restart to update) back to main,
 * which listens to `updates.checkRequested` and `updates.installRequested`.
 * With no update feed in the build, or one that has not answered yet, the
 * state is `none`: no update control exists.
 */
import { RpcError } from '../../shared/rpc/errors';
import { parseUpdateState, type UpdateState } from '../../shared/updates';
import { defineDomain } from '../kernel/domain';

export default defineDomain('updates', {
  setup(ctx) {
    let state: UpdateState = { kind: 'none' };
    let stopped = false;
    ctx.onShutdown(() => {
      stopped = true;
    });
    return {
      state: () => state,
      report: (params, peer) => {
        if (peer.kind !== 'main' && peer.kind !== 'test') {
          throw new RpcError('invalid_params', 'Only the app itself reports its updates');
        }
        const next = parseUpdateState(params);
        if (next === undefined) throw new RpcError('invalid_params', 'Not an update state');
        state = next;
        if (!stopped) ctx.emit('changed', state);
      },
      check: () => {
        if (state.kind === 'none') throw new RpcError('updates.none', 'This build has no updates');
        if (!stopped) ctx.emit('checkRequested', { at: Date.now() });
      },
      install: (_, peer) => {
        if (state.kind !== 'ready') {
          throw new RpcError('updates.not_ready', 'No update is ready to install');
        }
        if (stopped) return;
        const phone = peer.kind === 'phone';
        ctx.emit('installRequested', { at: Date.now(), ...(phone ? { from: 'phone' } : {}) });
      },
    };
  },
});
