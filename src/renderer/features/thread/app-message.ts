import type { AppMessage } from '../../../shared/app-message/message';
import type { ThreadStrings } from './strings';

/** What a message the app wrote says of itself in one line: what was sent, then what it holds. */
export interface AppMessageLine {
  readonly name: string;
  readonly holds: string | null;
}

/** More checks than this are counted, not named. */
const NAMED = 3;

export function appMessageLine(message: AppMessage, s: ThreadStrings): AppMessageLine {
  switch (message.kind) {
    case 'resolve':
      return { name: s.askedResolve, holds: null };
    case 'finish':
      return { name: s.askedFinish(message.operation), holds: null };
    case 'sync':
      return { name: s.askedSync(message.upstream), holds: null };
    case 'mergeBase':
      return { name: s.askedMergeBase(message.base), holds: null };
    case 'pull': {
      const { number, conflicts, checks, reviews, comments } = message;
      const holds = [
        ...(conflicts === null ? [] : [s.sentConflicts(conflicts)]),
        ...(checks.length > NAMED ? [s.sentChecks(checks.length)] : checks),
        ...(reviews === 0 ? [] : [s.sentReviews(reviews)]),
        ...(comments === 0 ? [] : [s.sentComments(comments)]),
      ];
      return { name: s.sentPull(number), holds: holds.length === 0 ? null : holds.join(' · ') };
    }
  }
}
