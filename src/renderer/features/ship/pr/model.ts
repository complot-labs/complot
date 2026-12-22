import type {
  CheckRun,
  CheckState,
  MergeMethod,
  PullRequestDetail,
  Review,
  ReviewComment,
  ReviewThread,
} from '../../../../shared/hosting';
import type { ShipWords } from '../strings';

/** What the pull request view shows that is not a component: order, words, reasons. */

const CHECK_ORDER: Readonly<Record<CheckState, number>> = {
  failed: 0,
  running: 1,
  queued: 2,
  cancelled: 3,
  passed: 4,
  neutral: 5,
  skipped: 6,
};

/** Over, and nothing anyone has to look at: it passed, or it did not apply. */
export function isSettled(state: CheckState): boolean {
  return state === 'passed' || state === 'skipped' || state === 'neutral';
}

/** What needs the person first: failures, then what still runs, then the rest. */
export function orderChecks(runs: readonly CheckRun[]): CheckRun[] {
  return [...runs].sort(
    (a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state] || a.name.localeCompare(b.name),
  );
}

export type TalkEntry =
  | { readonly kind: 'review'; readonly at: number; readonly review: Review }
  | { readonly kind: 'thread'; readonly at: number; readonly thread: ReviewThread }
  | { readonly kind: 'comment'; readonly at: number; readonly comment: ReviewComment };

/**
 * Reviews, line threads and plain comments as one conversation, oldest first.
 * A review that is only the envelope of its line comments (no verdict, no
 * text) and one still being written are left out.
 */
export function timeline(detail: PullRequestDetail): TalkEntry[] {
  const entries: TalkEntry[] = [];
  for (const review of detail.reviews) {
    if (review.state === 'pending') continue;
    if (review.state === 'commented' && review.body.trim() === '') continue;
    entries.push({ kind: 'review', at: review.submittedAt ?? 0, review });
  }
  for (const thread of detail.threads) {
    const first = thread.comments[0];
    if (first !== undefined) entries.push({ kind: 'thread', at: first.createdAt, thread });
  }
  for (const comment of detail.comments) {
    entries.push({ kind: 'comment', at: comment.createdAt, comment });
  }
  return entries.sort((a, b) => a.at - b.at);
}

export function methodWord(method: MergeMethod, s: ShipWords): string {
  return method === 'merge' ? s.methodMerge : method === 'rebase' ? s.methodRebase : s.methodSquash;
}

/** Why it cannot be merged now, in the person's words. */
export function blockedWord(
  reason: NonNullable<PullRequestDetail['blockedReason']> | string,
  s: ShipWords,
): string {
  switch (reason) {
    case 'draft':
      return s.blockedDraft;
    case 'conflicts':
      return s.blockedConflicts;
    case 'checksFailed':
      return s.blockedChecksFailed;
    case 'checksPending':
      return s.blockedChecksPending;
    case 'changesRequested':
      return s.blockedChangesRequested;
    case 'reviewRequired':
      return s.blockedReviewRequired;
    case 'closed':
      return s.blockedClosed;
    case 'unknown':
      return s.blockedUnknown;
    default:
      return s.blockedBlocked;
  }
}

/** Whether a call was refused because nobody is signed in to the hosting service here. */
export function signedOut(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'hosting.not_connected' || code === 'hosting.auth_failed';
}

/** A refused call to the hosting service, as one line that says what to do. */
export function hostFailure(error: unknown, s: ShipWords): string {
  const failure = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown;
    data?: unknown;
  };
  const data = (
    typeof failure.data === 'object' && failure.data !== null ? failure.data : {}
  ) as Record<string, unknown>;
  switch (failure.code) {
    case 'hosting.not_connected':
    case 'hosting.auth_failed':
      return s.failNotConnected;
    case 'hosting.forbidden': {
      const needed = Array.isArray(data.needed) ? data.needed.join(', ') : '';
      return `${s.failForbidden}. ${s.failForbiddenDo(needed)}`;
    }
    case 'hosting.rate_limited':
      return `${s.failRateLimited}. ${s.failRateLimitedDo}`;
    case 'hosting.network':
      return `${s.failNetwork}. ${s.failNetworkDo}`;
    case 'hosting.not_mergeable': {
      const reason = typeof data.reason === 'string' ? data.reason : '';
      if (reason === 'headChanged') return s.mergeHeadChanged;
      if (reason === 'methodNotAllowed') return s.mergeMethodRefused;
      return reason === ''
        ? s.failNotMergeable
        : `${s.failNotMergeable}: ${blockedWord(reason, s)}`;
    }
    case 'hosting.rejected': {
      const message = typeof data.message === 'string' ? data.message.trim() : '';
      return message === '' ? s.failRejectedByHost : `${s.failRejectedByHost}: ${message}`;
    }
    default:
      return s.couldNot;
  }
}
