/**
 * The message that hands a turn's failed checks to the thread's agent: each command that
 * failed and its output cut to what matters, about `CHECKS_LIMITS.messageBudget` characters in
 * all. Colours and the package manager's own lines go; the output starts at its first error,
 * so the first errors are kept and the end is what is cut.
 */
import { CHECKS_LIMITS, type CheckResult, isBad } from '../../shared/checks';
import { plainText } from '../toolUpdates/runner';
import type { ChecksHostWords } from './strings';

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
  words: Pick<ChecksHostWords, 'moreLines'>,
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

/** The message for a turn's failures; null when nothing failed. */
export function failureMessage(
  checks: readonly FailedCheck[],
  words: ChecksHostWords,
  budget: number = CHECKS_LIMITS.messageBudget,
): string | null {
  const failed = checks.filter((check) => isBad(check.result.status));
  if (failed.length === 0) return null;
  const intro = words.intro(failed.length);
  const heads = failed.map(({ result, limitMs }) =>
    result.status === 'slow'
      ? words.slow(result.command, Math.max(1, Math.round(limitMs / 60_000)))
      : words.failed(result.command, result.exitCode),
  );
  // What the words around the output take; the rest is shared by the outputs, a share a short
  // one does not use passing on to the ones after it.
  const fence = '```';
  const frame =
    intro.length + heads.reduce((sum, head) => sum + head.length + 2 * fence.length + 6, 0);
  let room = Math.max(400, budget - frame);
  const parts = [intro];
  failed.forEach((check, index) => {
    const lines = readableLines(check.output);
    const share = Math.floor(room / (failed.length - index));
    const body = lines.length === 0 ? words.noOutput : fitLines(lines, share, words);
    room -= Math.min(share, body.length);
    parts.push(`${heads[index]}\n${fence}\n${body}\n${fence}`);
  });
  return parts.join('\n\n');
}
