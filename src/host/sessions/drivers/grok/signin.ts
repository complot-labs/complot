/**
 * Whether someone is signed in to Grok, from what each version reliably says. Nothing here reads
 * a stored sign-in: only Grok's own answers.
 *
 *  - Grok 1 (1.0.112, read on this computer 2026-12-15): its answer to `initialize` offers the
 *    sign-in it keeps (`cached_token`, "Cached token from ~/.grok/auth.json") when someone is
 *    signed in, and does not in an empty home or with `GROK_AUTH_PATH` naming a missing file.
 *  - Grok 2 ("unified", 2.0.21): its `initialize` offers only `grok.com` ("Sign in with Cursor"),
 *    signed out at least; whether it ever offers `cached_token` is not known. Its `grok whoami`
 *    says it: "Show the account this CLI signs in to. The options and output follow `agent
 *    status`" (its `--help`). Signed out, `--format json` printed `{ "status": "unauthenticated",
 *    "isAuthenticated": false, "hasAccessToken": false, "hasRefreshToken": false, "message": "Not
 *    logged in" }` and exited 0, in an empty home and with `GROK_AUTH_PATH` naming a missing, an
 *    empty or an unreadable file; its debug log shows it reading the file `GROK_AUTH_PATH` names.
 *    A signed-in answer has not been seen here.
 */

import { isRecord } from '../acp/protocol.ts';

/** Grok's own question for who is signed in, on Grok 2 and later. */
export const WHOAMI_ARGS = ['whoami', '--format', 'json'] as const;

/** Grok 2 and later: `grok --version` says `2.0.21 (…) [unified]`, its `initialize` `2.0.21`. */
export function isUnifiedGrok(version: string | null): boolean {
  return Number.parseInt(version ?? '', 10) >= 2;
}

/** Whether Grok's answer to `initialize` offers the sign-in it keeps (`cached_token`). */
export function offersCachedSignIn(result: unknown): boolean {
  if (!isRecord(result)) return false;
  const meta = isRecord(result._meta) ? result._meta : {};
  if (meta.defaultAuthMethodId === 'cached_token') return true;
  const methods = Array.isArray(result.authMethods) ? result.authMethods : [];
  return methods.some((method) => isRecord(method) && method.id === 'cached_token');
}

/**
 * What `grok whoami --format json` says: its `isAuthenticated`, or `null` when the answer is not
 * one (no JSON, or no such flag). Nothing else of the answer is kept: not the account's address.
 */
export function whoamiSignedIn(stdout: string): boolean | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  return typeof parsed.isAuthenticated === 'boolean' ? parsed.isAuthenticated : null;
}
