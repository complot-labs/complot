/**
 * Why a failed turn is not a fault of what was asked: its tool cannot take a turn now. Its plan
 * reached its limit (over at the reset, when the tool says when), or nobody is signed in to it
 * (over once the person signs in). Whoever sent the turn by itself (a routine, a watch) waits for
 * that and sends it again, instead of counting a failure.
 */
export interface TurnWait {
  readonly for: 'limit' | 'signIn';
  /** When it is over, if the tool said (a limit's reset); `null`: not known. */
  readonly until: number | null;
}

/** The tools' own words for "nobody is signed in", and the app's (`signedOut` of each driver). */
const SIGNED_OUT: readonly RegExp[] = [
  /not (?:signed|logged) in/i,
  /(?:sign|log) ?in again/i,
  /run \/login/i,
  /auth(?:entication)? required/i,
  /authentication[_ ](?:error|failed)/i,
  /invalid (?:api key|authentication credentials|bearer token)/i,
  /(?:oauth|access|refresh) token (?:has |was |is )?(?:expired|revoked|invalid)/i,
  /\b401\b.{0,40}(?:unauthorized|unauthenticated)/i,
  /no tiene la sesión iniciada/i,
];

/** Whether a turn's error says that nobody is signed in to the tool. */
export function saysSignedOut(error: string | null): boolean {
  if (error === null || error.trim() === '') return false;
  return SIGNED_OUT.some((pattern) => pattern.test(error));
}
