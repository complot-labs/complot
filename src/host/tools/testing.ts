import { join } from 'node:path';
import type { Logger } from '../../node/log';
import type { GrantInfo, ToolActivity } from '../../shared/tools';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { ActivityLog, toolsMigrations } from './activity';
import { ToolHub } from './hub';

/** Helpers for tests that need a real hub without a whole kernel. */

/** A tiny tool server started by a local command (run it with `process.execPath`). */
export const STDIO_APP = join(import.meta.dirname, 'fixtures', 'stdio-app.mjs');

export const quiet: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
};

export interface TestHub {
  readonly hub: ToolHub;
  readonly activity: ToolActivity[];
  readonly grants: (readonly GrantInfo[])[];
  stop(): Promise<void>;
}

export function testHub(log: Logger = quiet): TestHub {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'tools', migrations: toolsMigrations }], log);
  const activity: ToolActivity[] = [];
  const grants: (readonly GrantInfo[])[] = [];
  const hub = new ToolHub({
    log,
    activity: new ActivityLog(db),
    onActivity: (entry) => activity.push(entry),
    onGrantsChanged: (list) => grants.push(list),
  });
  return {
    hub,
    activity,
    grants,
    stop: async () => {
      await hub.stop();
      db.close();
    },
  };
}
