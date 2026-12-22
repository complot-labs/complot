import { open, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DeskToolId } from '../../shared/desk';
import { SESSION_ID, toMillis } from '../sessions/earlier';

/**
 * Which conversation a tool in a terminal is in, from what the tool itself keeps. Only read, and
 * only what tells one from another: ids, folders, times, never what was said.
 *
 * Seen on 2026-12-22 (the versions in `tools.ts`):
 *  - Claude Code keeps `sessions/<pid>.json` for each of its running programs, with the session it
 *    is in now: it follows `/clear` and a session picked from its list.
 *  - Codex, Grok and Antigravity write each message the person sends in a log of prompts, with the
 *    conversation it went to and the moment: the one that went out when this terminal's Enter did.
 *    The conversations a person begins, picks or forks inside the tool are followed by it too.
 */

const TAIL_BYTES = 256 * 1024;

/** The environment a tool runs in, as far as its home goes. */
export type HomeEnv = Readonly<Record<string, string | undefined>>;

const homeOf = (env: HomeEnv): string => env.USERPROFILE?.trim() || homedir();
const moved = (env: HomeEnv, name: string, own: string): string =>
  env[name]?.trim() || join(homeOf(env), own);

/** The end of a file as text, from the start of a line; empty when it cannot be read. */
async function tailOf(path: string): Promise<string> {
  try {
    const { size } = await stat(path);
    const file = await open(path, 'r');
    try {
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      await file.read(buffer, 0, length, size - length);
      const text = buffer.toString('utf8');
      return length === size ? text : text.slice(text.indexOf('\n') + 1);
    } finally {
      await file.close();
    }
  } catch {
    return '';
  }
}

/** Two spellings of one folder. */
export function sameFolder(a: string, b: string): boolean {
  const clean = (path: string): string =>
    path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return clean(a) === clean(b);
}

/** A message the person sent, as the tool logged it. */
export interface PromptRecord {
  readonly conversation: string;
  /** From when to when it may have been sent: a log may keep whole seconds. */
  readonly from: number;
  readonly to: number;
}

type Json = Record<string, unknown>;

interface PromptLog {
  path(env: HomeEnv, cwd: string): string;
  read(line: Json, cwd: string): PromptRecord | null;
}

const at = (time: number | null, spread = 0): Pick<PromptRecord, 'from' | 'to'> | null =>
  time === null ? null : { from: time, to: time + spread };

const LOGS: Partial<Record<DeskToolId, PromptLog>> = {
  codex: {
    path: (env) => join(moved(env, 'CODEX_HOME', '.codex'), 'history.jsonl'),
    read(line) {
      // Whole seconds, and no folder.
      const when = at(typeof line.ts === 'number' ? line.ts * 1000 : null, 999);
      return typeof line.session_id === 'string' && when !== null
        ? { conversation: line.session_id, ...when }
        : null;
    },
  },
  grok: {
    path: (env, cwd) =>
      join(
        moved(env, 'GROK_HOME', '.grok'),
        'sessions',
        encodeURIComponent(cwd),
        'prompt_history.jsonl',
      ),
    read(line) {
      const when = at(toMillis(line.timestamp));
      return typeof line.session_id === 'string' && when !== null
        ? { conversation: line.session_id, ...when }
        : null;
    },
  },
  antigravity: {
    path: (env) => join(homeOf(env), '.gemini', 'antigravity-cli', 'history.jsonl'),
    read(line, cwd) {
      const when = at(toMillis(line.timestamp));
      if (typeof line.workspace !== 'string' || !sameFolder(line.workspace, cwd)) return null;
      return typeof line.conversationId === 'string' && when !== null
        ? { conversation: line.conversationId, ...when }
        : null;
    },
  },
};

/** Whether the tool logs what is sent to it. */
export const logsPrompts = (tool: DeskToolId): boolean => LOGS[tool] !== undefined;

/** The messages the tool logged between two moments, oldest first. */
export async function promptsBetween(
  tool: DeskToolId,
  env: HomeEnv,
  cwd: string,
  from: number,
  to: number,
): Promise<PromptRecord[]> {
  const log = LOGS[tool];
  if (log === undefined) return [];
  const found: PromptRecord[] = [];
  for (const raw of (await tailOf(log.path(env, cwd))).split('\n')) {
    if (!raw.startsWith('{')) continue;
    let line: unknown;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    const record = log.read(line as Json, cwd);
    if (record === null || !SESSION_ID.test(record.conversation)) continue;
    if (record.to >= from && record.from <= to) found.push(record);
  }
  return found;
}

/**
 * The conversation a message sent at that moment went to: the only one the log has there, once
 * the ones other terminals and threads hold are left out. Null when there is none, `unknown` when
 * there are several and nothing tells which.
 */
export function sentTo(
  records: readonly PromptRecord[],
  current: string | null,
  held: ReadonlySet<string>,
): string | null | 'unknown' {
  const ids = new Set(records.map((record) => record.conversation));
  if (ids.size === 0) return null;
  if (ids.size > 1) for (const id of held) ids.delete(id);
  const [only] = ids;
  if (ids.size === 1 && only !== undefined) return only;
  return current !== null && ids.has(current) ? current : 'unknown';
}

const claudeHome = (env: HomeEnv): string => moved(env, 'CLAUDE_CONFIG_DIR', '.claude');

/** The session a running Claude Code is in, as it keeps it; null when it keeps none. */
export async function claudeSession(env: HomeEnv, pid: number): Promise<string | null> {
  try {
    const raw = await readFile(join(claudeHome(env), 'sessions', `${pid}.json`), 'utf8');
    const kept = JSON.parse(raw) as Json | null;
    if (kept?.pid !== pid || typeof kept.sessionId !== 'string') return null;
    return SESSION_ID.test(kept.sessionId) ? kept.sessionId : null;
  } catch {
    return null;
  }
}

/** Whether Claude Code has something said in that session of the folder. */
export async function claudeHolds(env: HomeEnv, cwd: string, session: string): Promise<boolean> {
  const folder = cwd.replace(/[^A-Za-z0-9]/g, '-');
  // A very long folder is named another way: it is left to the tool to say.
  if (folder.length > 180) return true;
  try {
    const file = join(claudeHome(env), 'projects', folder, `${session}.jsonl`);
    return (await stat(file)).size > 0;
  } catch {
    return false;
  }
}
