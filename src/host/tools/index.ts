import { RpcError } from '../../shared/rpc/errors';
import { defineDomain } from '../kernel/domain';
import { ActivityLog, toolsMigrations } from './activity';
import { ToolHub } from './hub';

/**
 * The tool hub domain: the local tool server every coding tool the app drives
 * can call, the registry other domains add toolsets to, and the activity log.
 */
export default defineDomain('tools', {
  migrations: toolsMigrations,
  setup(ctx) {
    const hub = new ToolHub({
      log: ctx.log,
      activity: new ActivityLog(ctx.db),
      onActivity: (entry) => ctx.emit('activity', entry),
      onGrantsChanged: (grants) => ctx.emit('grantsChanged', grants),
    });
    ctx.provide('tools', hub);
    ctx.onShutdown(() => hub.stop());

    return {
      activity: (params) => {
        const p = record(params);
        const sessionKey = p.sessionKey ?? null;
        if (sessionKey !== null && (typeof sessionKey !== 'string' || sessionKey.length > 128)) {
          throw new RpcError('invalid_params', 'sessionKey must be a short string or null');
        }
        const limit = p.limit;
        if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 500) {
          throw new RpcError('invalid_params', 'limit must be an integer from 1 to 500');
        }
        const beforeId = p.beforeId ?? null;
        if (beforeId !== null && (typeof beforeId !== 'number' || !Number.isInteger(beforeId))) {
          throw new RpcError('invalid_params', 'beforeId must be an integer or null');
        }
        return hub.activity({ sessionKey, limit, beforeId });
      },
      toolsets: () => hub.toolsets(),
      grants: () => hub.grants(),
    };
  },
});

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RpcError('invalid_params', 'Expected an object');
  }
  return value as Record<string, unknown>;
}
