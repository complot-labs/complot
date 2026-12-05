import type { RepoRef } from '../../shared/hosting';

/**
 * Pull request addresses in a command's output: what `git push` or a tool's
 * own "create pull request" command prints when one exists. Only addresses of
 * the thread's own repository count; anything else in the output is ignored.
 */

const PULL_URL =
  /https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/pull\/(\d{1,9})\b/g;

/** Output longer than this is read at its end only: that is where a tool prints the address. */
const SCAN_TAIL = 16_000;

export function pullRequestNumbers(text: string, repo: RepoRef): number[] {
  const tail = text.length > SCAN_TAIL ? text.slice(-SCAN_TAIL) : text;
  const found: number[] = [];
  for (const match of tail.matchAll(PULL_URL)) {
    const [, owner = '', rawName = '', digits = ''] = match;
    const name = rawName.replace(/\.git$/i, '');
    if (owner.toLowerCase() !== repo.owner.toLowerCase()) continue;
    if (name.toLowerCase() !== repo.name.toLowerCase()) continue;
    const number = Number(digits);
    if (Number.isSafeInteger(number) && number > 0 && !found.includes(number)) found.push(number);
  }
  return found;
}
