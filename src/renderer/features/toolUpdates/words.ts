/**
 * The words of a tool's update, shared by the rows at the foot of the left column and the
 * Accounts card, so the two never say it differently: what an update waits for, what failed,
 * the one thing to do about it, and which failures are tried again or run by hand.
 */
import type { PutBack, UpdateFailure, UpdateHold } from '../../../shared/toolUpdates';
import type { toolUpdatesStrings } from './strings';

export type Words = (typeof toolUpdatesStrings)['en'];

/** A thread's title as the wait names it: quoted, and cut when it runs long. */
function titleOf(title: string, s: Words): string {
  const short = title.length > 40 ? `${title.slice(0, 39).trimEnd()}…` : title;
  return s.quoted(short);
}

/**
 * What an update waits for, by name: the agents, then the threads by their titles; two names at
 * most, then how many more.
 */
export function waitLine(hold: UpdateHold, s: Words): string {
  const names = [...hold.agents, ...hold.threads.map((title) => titleOf(title, s))];
  const [first = '', second = ''] = names;
  if (names.length === 1) return s.waitOne(first);
  if (names.length === 2) return s.waitMany(s.both(first, second));
  return s.waitMany(s.more(first, names.length - 1));
}

/** A length of time as the failure says it: seconds, or whole minutes. */
function spanOf(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

/**
 * What a failed move between packages says of the version that was installed: that it is back,
 * or that it is not, what to do, and the one command that puts it back, to copy.
 */
export function putBackWords(
  putBack: PutBack,
  tool: string,
  s: Words,
): { readonly line: string; readonly fix: string | null; readonly command: string | null } {
  return putBack.done
    ? { line: s.putBack(tool, putBack.version), fix: null, command: null }
    : {
        line: s.notPutBack(tool, putBack.version),
        fix: s.putBackFix(tool),
        command: putBack.command,
      };
}

/** What failed, in words. */
export function failureLine(failure: UpdateFailure, s: Words): string {
  switch (failure.kind) {
    case 'exit':
      return s.failed;
    case 'unchanged':
      return s.unchanged;
    case 'start':
      return s.notStarted;
    case 'elevation':
      return s.elevation;
    case 'inUse':
      return s.inUse;
    case 'network':
      return s.network;
    case 'missing':
      return s.missing(failure.program);
    case 'question':
      return s.question;
    case 'timeout':
      return s.timeout(spanOf(failure.afterMs));
  }
}

/** The programs that come with Node.js: what to install is Node.js. */
const WITH_NODE = new Set(['npm', 'npx', 'node']);

/** The one thing to do about it, with its verb. */
export function fixLine(failure: UpdateFailure, tool: string, s: Words): string {
  switch (failure.kind) {
    case 'elevation':
      return s.fixElevation;
    case 'inUse':
      return s.fixInUse(tool);
    case 'network':
      return s.fixNetwork;
    case 'missing':
      return WITH_NODE.has(failure.program.toLowerCase())
        ? s.fixNode
        : s.fixMissing(failure.program);
    case 'question':
      return s.fixQuestion;
    case 'timeout':
      return s.fixTimeout;
    case 'exit':
    case 'unchanged':
    case 'start':
      return s.fixOther;
  }
}

/** The exit code, when the failure has one: inside Details. */
export function exitCodeOf(failure: UpdateFailure): number | null {
  return 'code' in failure ? failure.code : null;
}

/**
 * A failure that may go another way next time is tried again; one that will not (it needs
 * the person: rights, an answer, a program) is not.
 */
export function retries(failure: UpdateFailure): boolean {
  return (
    failure.kind === 'inUse' ||
    failure.kind === 'network' ||
    failure.kind === 'timeout' ||
    failure.kind === 'exit' ||
    failure.kind === 'unchanged'
  );
}

/**
 * Running the tool's own command by hand is the fix: it needs rights, an answer, more time, or
 * the tool's own words about why. The face offers to copy it then; otherwise it is only in
 * Details (a program that is not there would fail the same way).
 */
export function byHand(failure: UpdateFailure): boolean {
  return (
    failure.kind === 'elevation' ||
    failure.kind === 'question' ||
    failure.kind === 'timeout' ||
    failure.kind === 'exit' ||
    failure.kind === 'unchanged' ||
    failure.kind === 'start'
  );
}
