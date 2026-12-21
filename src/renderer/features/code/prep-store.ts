import type { ThreadWorkspace } from '../../../shared/code';
import { host } from '../../lib/host';
import { createStore } from '../../lib/store';
import { type StartLog, withWorkspace } from './prep';

/** Threads whose start is remembered: the ones on screen now and a few behind them. */
const KEPT = 24;

export const startLogs = createStore<ReadonlyMap<string, StartLog>>(new Map());

/** Reads one report of a workspace into the logs. */
export function noteWorkspace(workspace: ThreadWorkspace, now = Date.now()): void {
  const logs = startLogs.get();
  const before = logs.get(workspace.threadId) ?? null;
  const after = withWorkspace(before, workspace, now);
  if (after === before) return;
  const next = new Map(logs);
  if (after === null) next.delete(workspace.threadId);
  else next.set(workspace.threadId, after);
  while (next.size > KEPT) {
    const oldest = next.keys().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
  }
  startLogs.set(next);
}

let following = false;

/** Follows every thread's workspace from now on: each step is kept as it is reported. */
export function followStarts(): void {
  if (following) return;
  following = true;
  host.on('code.workspaceChanged', (workspace) => noteWorkspace(workspace));
  host.on('code.workspaceRemoved', ({ threadId }) => {
    const logs = startLogs.get();
    if (!logs.has(threadId)) return;
    const next = new Map(logs);
    next.delete(threadId);
    startLogs.set(next);
  });
}
