/**
 * How the app's own tools answer a call that asked the person: the first
 * words of their answer, written by the app (never by a model), so the
 * conversation can tell a try that asked from a try that failed. The ask's
 * card says what was asked and how it ended; the try is not drawn again.
 */

/** The call returned before the person answered: the ask stays open. */
export const ASK_WAITING = 'Waiting for the person:';

/** The person said no. */
export const ASK_DENIED = 'The person said no to';

/** Whether a call's answer is the app's word that it asked the person. */
export function askedThePerson(output: string | null | undefined): boolean {
  const text = (output ?? '').trimStart();
  return text.startsWith(ASK_WAITING) || text.startsWith(ASK_DENIED);
}
