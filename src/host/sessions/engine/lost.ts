/**
 * Whether a tool's answer says the conversation it was asked to resume does
 * not exist. Each pattern is the tool's own words, read from its installed
 * program on 2026-12-15:
 * - OpenCode 2.5.1: `session not found: <id>` (its agent protocol's invalid-params error,
 *   arriving as "Invalid params: session not found: <id>"); OpenCode 1.19.6: `Session not found: <id>`.
 * - Claude Code: `No conversation found with session ID: <id>`.
 * - Codex: `no rollout found for thread id <id>`, `thread not found: <id>`.
 * - Grok 1.0.112: `unknown session id: <id>`, `Session not found locally`.
 * - Antigravity: `conversation "<id>" not found`, `trajectory not found: <id>`.
 * - Cursor names no such error in its program; the general rule below covers it.
 * A general rule covers wordings not listed: the resumed id itself, said to be missing.
 */

const SAYS_LOST: readonly RegExp[] = [
  /\bsession not found\b/i,
  /\bno conversation found with session id\b/i,
  /\bno rollout found for (thread|conversation) id\b/i,
  /\bthread not found\b/i,
  /\bunknown session id\b/i,
  /\bconversation "[^"]*" not found\b/i,
  /\btrajectory not found\b/i,
];

const MISSING =
  /\b(not found|no such|does not exist|doesn't exist|could not find|couldn't find|unknown)\b/i;

/** Words that name something else missing, never the conversation (a model, a method, a file). */
const OTHER = /\b(method|model|file|directory|command|agent|provider) not found\b/i;

export function saysSessionLost(text: string, sessionId: string): boolean {
  if (text.trim() === '' || sessionId.trim() === '') return false;
  if (SAYS_LOST.some((pattern) => pattern.test(text))) return true;
  return text.includes(sessionId) && MISSING.test(text) && !OTHER.test(text);
}
