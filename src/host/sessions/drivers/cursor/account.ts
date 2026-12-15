/**
 * Who is signed in to Cursor, as `agent status --format json` says it (read from its installed
 * files at 2026.09.02-c22c1a3: `{ status, isAuthenticated, hasAccessToken, hasRefreshToken,
 * message, userInfo: { email, userId, … } }`; signed out, `isAuthenticated` is false). The
 * driver reads nothing else: no stored sign-in, no token.
 */
export function accountOfStatus(stdout: string): { readonly label: string } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const status = parsed as { isAuthenticated?: unknown; userInfo?: { email?: unknown } | null };
  if (status.isAuthenticated !== true) return null;
  const email = status.userInfo?.email;
  return typeof email === 'string' && email.includes('@') ? { label: email } : null;
}
