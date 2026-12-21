/**
 * The message that hands a turn's failed checks to the thread's agent: each command that
 * failed and its output cut to what matters, about `CHECKS_LIMITS.messageBudget` characters in
 * all. Colours and the package manager's own lines go; the output starts at its first error,
 * so the first errors are kept and the end is what is cut.
 */
import { CHECKS_LIMITS, type CheckResult, isBad } from '../../shared/checks';
import {
  type ChecksMessageWords,
  checkHead,
  type MessageCheck,
  writeChecksMessage,
} from '../../shared/checks-message/message';
import { plainText } from '../toolUpdates/runner';

/** Lines a package manager prints around a script: not the check's own words. */
const NOISE = [
  /^\s*>\s/, // `> app@1.0.0 typecheck C:\…` and `> tsc --noEmit`
  /^\s*(?:\S+\s+)?ELIFECYCLE\b/,
  /^\s*npm (?:ERR!|error)\s*(?:$|code\b|errno\b|path\b|command\b|workspace\b|location\b|Lifecycle script\b|A complete log\b|This is probably\b|Failed at\b|\S*\\_logs\\)/i,
  /^\s*error Command failed with exit code \d+/i,
  /^\s*info Visit https:\/\/yarnpkg\.com/i,
  /^\s*(?:Done|✨\s*Done) in [\d.]+m?s/i,
  /^\s*\$ \S/, // yarn and bun echo the command with a dollar
  /^\s*error: script "[^"]+" exited with code \d+/i, // bun
];

/** A line that reports something wrong: where the part worth reading starts. */
const TROUBLE =
  /\berror\b|\bfail(?:ed|ure|s)?\b|✖|×|✗|\bpanic\b|exception|assert|warning|\bTS\d{4}\b|^\s*\S+:\d+(?::\d+)?/i;

/** The output as plain lines worth reading, starting just before its first error. */
export function readableLines(raw: string): string[] {
  const lines = plainText(raw)
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => !NOISE.some((pattern) => pattern.test(line)));
  // Runs of empty lines become one; none at either end.
  const kept: string[] = [];
  for (const line of lines) {
    if (line === '' && (kept.length === 0 || kept[kept.length - 1] === '')) continue;
    kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop();
  const first = kept.findIndex((line) => TROUBLE.test(line));
  return first <= 1 ? kept : kept.slice(Math.max(0, first - 1));
}

/** As many whole lines as fit in `budget` characters, and a line saying how many were left. */
export function fitLines(
  lines: readonly string[],
  budget: number,
  words: Pick<ChecksMessageWords, 'moreLines'>,
): string {
  const taken: string[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = line.length + 1;
    if (used + cost > budget) {
      // One very long first line is cut rather than dropped.
      if (taken.length === 0) taken.push(`${line.slice(0, Math.max(0, budget - 2))}…`);
      break;
    }
    taken.push(line);
    used += cost;
  }
  const left = lines.length - taken.length;
  return left > 0 ? `${taken.join('\n')}\n${words.moreLines(left)}` : taken.join('\n');
}

export interface FailedCheck {
  readonly result: CheckResult;
  /** What it printed, colours and all. */
  readonly output: string;
  /** Its time limit, for a check that was stopped at it. */
  readonly limitMs: number;
}

/**
 * The message for a turn's failures; null when nothing failed. Written by
 * `writeChecksMessage`, so the thread can read it back and draw it as a card.
 */
export function failureMessage(
  checks: readonly FailedCheck[],
  words: ChecksMessageWords,
  budget: number = CHECKS_LIMITS.messageBudget,
): string | null {
  const failed = checks.filter((check) => isBad(check.result.status));
  if (failed.length === 0) return null;
  const heads = failed.map(
    ({ result, limitMs }): Omit<MessageCheck, 'output'> => ({
      name: result.name,
      command: result.command,
      exitCode: result.status === 'slow' ? null : result.exitCode,
      slowMinutes: result.status === 'slow' ? Math.max(1, Math.round(limitMs / 60_000)) : null,
    }),
  );
  // What the words around the output take; the rest is shared by the outputs, a share a short
  // one does not use passing on to the ones after it.
  const frame =
    words.intro(failed.length).length +
    heads.reduce((sum, head) => sum + checkHead({ ...head, output: '' }, words).length + 12, 0);
  let room = Math.max(400, budget - frame);
  const written = failed.map((check, index): MessageCheck => {
    const lines = readableLines(check.output);
    const share = Math.floor(room / (failed.length - index));
    const output = lines.length === 0 ? '' : fitLines(lines, share, words);
    room -= Math.min(share, output.length);
    return { ...(heads[index] as Omit<MessageCheck, 'output'>), output };
  });
  return writeChecksMessage(written, words);
}
