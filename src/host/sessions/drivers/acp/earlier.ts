/**
 * A tool's own earlier sessions in a folder, through the protocol's
 * `session/list` (offered when the agent's capabilities name `list`): a short
 * look at the agent, as a probe is, that creates nothing in its history.
 */

import type { EarlierSession } from '../../../../shared/sessions.ts';
import { toMillis } from '../../earlier.ts';
import { type HandshakeOptions, handshake } from './handshake.ts';
import type { AgentCapabilities } from './protocol.ts';

export const SESSION_LIST = 'session/list';

/** Whether the agent lists its sessions and can open one again. */
export function listsSessions(caps: AgentCapabilities | undefined): boolean {
  if (caps?.sessionCapabilities?.list === undefined || caps.sessionCapabilities.list === null) {
    return false;
  }
  return Boolean(caps.sessionCapabilities.resume) || caps.loadSession === true;
}

/** One folder written one way: case and separators do not make two folders on Windows. */
function folderKey(path: string): string {
  return path
    .replace(/[\\/]+$/, '')
    .replace(/\//g, '\\')
    .toLowerCase();
}

/** `session/list`'s answer, read: the sessions of `cwd` only, as the agent names them. */
export function sessionsFrom(answer: unknown, cwd: string): EarlierSession[] {
  const sessions = (answer as { sessions?: unknown } | null)?.sessions;
  if (!Array.isArray(sessions)) return [];
  const want = folderKey(cwd);
  const out: EarlierSession[] = [];
  for (const entry of sessions) {
    const session = entry as {
      sessionId?: unknown;
      cwd?: unknown;
      title?: unknown;
      updatedAt?: unknown;
    } | null;
    if (typeof session?.sessionId !== 'string') continue;
    if (typeof session.cwd === 'string' && folderKey(session.cwd) !== want) continue;
    out.push({
      id: session.sessionId,
      title: typeof session.title === 'string' ? session.title : null,
      updatedAt: toMillis(session.updatedAt),
    });
  }
  return out;
}

/** Starts the agent in `cwd`, asks `session/list` for that folder, and stops it. */
export async function listEarlierSessions(
  options: Omit<HandshakeOptions, 'ask' | 'listenMs'>,
  cwd: string,
): Promise<EarlierSession[]> {
  const shaken = await handshake({
    ...options,
    listenMs: 0,
    ask: { method: SESSION_LIST, params: { cwd }, timeoutMs: options.timeoutMs },
  });
  return sessionsFrom(shaken.answer, cwd);
}
