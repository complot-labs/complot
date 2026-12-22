import type { NoticeItem } from './model';

/** What was noted of a thread's pull request, as plain data: what is said, and in what order. */

/** The codes of what the watch of a pull request writes in its thread. */
export const PREFIX = 'pullRequest.';

export function isPullNotice(item: NoticeItem): boolean {
  return item.notice.subject?.kind === 'pullRequest' && item.notice.code.startsWith(PREFIX);
}

/** `acme/widgets#7`: the number, as text. */
const numberOf = (item: NoticeItem): string => item.notice.subject?.id.split('#').at(-1) ?? '';

/** What needs the person comes first. */
const ORDER = [
  'checksFailed',
  'conflicts',
  'changesRequested',
  'notMerged',
  'newComments',
] as const;

export interface PullSaid {
  readonly number: string;
  /** The facts that still stand, by their code, in the order they matter; empty when it is over. */
  readonly facts: readonly (typeof ORDER)[number][];
  /** It was merged or closed: nothing before that asks for anything any more. */
  readonly over: 'merged' | 'closed' | null;
}

export function pullSaid(items: readonly NoticeItem[]): PullSaid {
  const last = items.at(-1);
  const codes = items.map((item) => item.notice.code.slice(PREFIX.length));
  const over = codes.includes('merged') ? 'merged' : codes.includes('closed') ? 'closed' : null;
  return {
    number: last === undefined ? '' : numberOf(last),
    facts: over !== null ? [] : ORDER.filter((code) => codes.includes(code)),
    over,
  };
}
