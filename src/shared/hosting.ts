/**
 * Hosting: the service that keeps the person's repositories (GitHub first).
 * Who is connected, pull requests, their checks and reviews, and the watch
 * that follows a thread's pull request until it is merged or closed.
 *
 * The credential never crosses this contract. Optional values are `null`;
 * times are epoch milliseconds. Errors carry a `hosting.*` code.
 */

import { choice, flag } from './setting';

export type HostKind = 'github';

/** A repository on a hosting service. */
export interface RepoRef {
  readonly host: HostKind;
  readonly owner: string;
  readonly name: string;
}

export type HostingErrorCode =
  /** No usable credential; the interface offers "Connect GitHub". `data: { reason }`. */
  | 'hosting.not_connected'
  /** The credential was refused (expired, revoked). */
  | 'hosting.auth_failed'
  /** The credential lacks a permission. `data: { needed: string[] }`. */
  | 'hosting.forbidden'
  /** API rate limit reached. `data: { resetsAt }`. */
  | 'hosting.rate_limited'
  | 'hosting.not_found'
  /** The service could not be reached. */
  | 'hosting.network'
  /** The service refused the request. `data: { status, message }`. */
  | 'hosting.rejected'
  /** The folder has no remote on a known host. */
  | 'hosting.no_repository'
  /**
   * The chosen credential source is not available on this machine. `computer`: nothing here is
   * signed in; `data: { browser }` says whether signing in in the browser is possible.
   */
  | 'hosting.source_unavailable'
  /** The person stopped a sign-in in the browser. */
  | 'hosting.cancelled'
  /** Merge refused; `data: { reason }` says why (checks, reviews, conflicts, draft). */
  | 'hosting.not_mergeable'
  /** Secure storage is not available, so a pasted token cannot be kept. */
  | 'hosting.storage_unavailable';

// --------------------------------------------------------------- connection

/** Where the credential comes from. The app never reads a credential store itself. */
export type CredentialSource = 'gh' | 'git' | 'token';

/**
 * How the person asked to connect: with one source by name, with whatever this
 * computer is signed in with already (`computer`: Git's own sign-in, then the
 * `gh` CLI's), or by signing in in the browser (`browser`: Git's own credential
 * manager opens GitHub's page there and keeps the sign-in where Git keeps it).
 */
export type ConnectWith = CredentialSource | 'computer' | 'browser';

export interface CredentialSourceInfo {
  readonly source: CredentialSource;
  /** Installed here and set up to hold a sign-in (whether it holds one is only known by asking it). */
  readonly available: boolean;
  /** It can also sign in in the browser. */
  readonly browser: boolean;
  /** Why it cannot be used here (e.g. the `gh` CLI is not installed). */
  readonly reason: string | null;
}

export interface HostingAccount {
  readonly host: HostKind;
  readonly login: string;
  readonly name: string | null;
  readonly avatarUrl: string | null;
  readonly source: CredentialSource;
  /** OAuth scopes the credential reports; `null` when it does not report them (fine-grained tokens). */
  readonly scopes: readonly string[] | null;
  /** Scopes the app needs that the credential lacks (empty when unknown or complete). */
  readonly missingScopes: readonly string[];
  readonly connectedAt: number;
}

export type HostingConnection =
  | { readonly state: 'connected'; readonly account: HostingAccount }
  | {
      readonly state: 'notConnected';
      /** `never`: not set up; `invalid`: the credential stopped working; `sourceGone`: e.g. `gh` was signed out. */
      readonly reason: 'never' | 'invalid' | 'sourceGone';
      readonly source: CredentialSource | null;
    };

// ------------------------------------------------------------ pull requests

export type PullRequestState = 'open' | 'closed' | 'merged';

export type ChecksState = 'none' | 'pending' | 'passed' | 'failed';

export interface ChecksSummary {
  readonly state: ChecksState;
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
}

export type ReviewDecision = 'approved' | 'changesRequested' | 'reviewRequired' | null;

export interface PullRequestSummary {
  readonly repo: RepoRef;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly state: PullRequestState;
  readonly draft: boolean;
  readonly headBranch: string;
  readonly headSha: string;
  readonly baseBranch: string;
  readonly author: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly mergedAt: number | null;
  /** `null` while the service is still computing it. */
  readonly mergeable: boolean | null;
  /** The service's own word for why (`clean`, `dirty`, `blocked`, `behind`, `unstable`…). */
  readonly mergeableState: string | null;
  readonly reviewDecision: ReviewDecision;
  readonly checks: ChecksSummary;
}

export type CheckState =
  | 'queued'
  | 'running'
  | 'passed'
  | 'failed'
  | 'cancelled'
  | 'skipped'
  | 'neutral';

export interface CheckRun {
  /** `run:<id>` for check runs, `status:<context>` for commit statuses. */
  readonly id: string;
  readonly name: string;
  readonly state: CheckState;
  readonly url: string | null;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
  /** The check's own summary text, bounded. */
  readonly summary: string | null;
}

export interface ReviewComment {
  readonly id: number;
  readonly author: string | null;
  readonly body: string;
  readonly createdAt: number;
  readonly url: string;
}

export interface ReviewThread {
  /** The id of the first comment; reply to it. */
  readonly id: number;
  readonly path: string;
  readonly line: number | null;
  readonly outdated: boolean;
  readonly comments: readonly ReviewComment[];
}

export interface Review {
  readonly id: number;
  readonly author: string | null;
  readonly state: 'approved' | 'changesRequested' | 'commented' | 'dismissed' | 'pending';
  readonly body: string;
  readonly submittedAt: number | null;
}

export type MergeMethod = 'squash' | 'merge' | 'rebase';

export interface PullRequestDetail extends PullRequestSummary {
  readonly body: string;
  readonly checkRuns: readonly CheckRun[];
  readonly reviews: readonly Review[];
  readonly threads: readonly ReviewThread[];
  /** Conversation comments (not attached to a line). */
  readonly comments: readonly ReviewComment[];
  readonly allowedMergeMethods: readonly MergeMethod[];
  /** People whose review is asked for and has not come. */
  readonly requestedReviewers: readonly string[];
  /** Why it cannot be merged now, `null` when it can. */
  readonly blockedReason:
    | 'draft'
    | 'conflicts'
    | 'checksFailed'
    | 'checksPending'
    | 'changesRequested'
    | 'reviewRequired'
    | 'blocked'
    | 'unknown'
    | 'closed'
    | null;
}

/** Why it cannot be merged now, `null` when it can: read from the summary, wherever it is shown. */
export function blockedReason(summary: PullRequestSummary): PullRequestDetail['blockedReason'] {
  if (summary.state !== 'open') return 'closed';
  if (summary.draft) return 'draft';
  if (summary.mergeable === false || summary.mergeableState === 'dirty') return 'conflicts';
  if (summary.checks.state === 'failed') return 'checksFailed';
  if (summary.reviewDecision === 'changesRequested') return 'changesRequested';
  if (summary.checks.state === 'pending') return 'checksPending';
  if (summary.mergeable === null) return 'unknown';
  if (summary.mergeableState === 'blocked') {
    return summary.reviewDecision === 'reviewRequired' ? 'reviewRequired' : 'blocked';
  }
  return null;
}

/**
 * How long after a pull request changed no check at all still means "not yet":
 * the service starts them a few seconds after a push, and until then a pull
 * request looks ready to merge when nobody knows whether it is.
 */
export const CHECKS_START_MS = 25_000;

/** How long until the checks of a pull request that shows none can be believed; 0 when they can. */
export function checksSettleIn(
  pull: Pick<PullRequestSummary, 'state' | 'updatedAt' | 'checks'>,
  now: number,
): number {
  if (pull.state !== 'open' || pull.checks.state !== 'none') return 0;
  const age = now - pull.updatedAt;
  // A clock far behind the service's would hold it forever: past a minute it is not believed.
  if (age < -60_000) return 0;
  return Math.max(0, CHECKS_START_MS - age);
}

// -------------------------------------------------------------------- watch

export interface PullRequestLink {
  readonly threadId: string;
  readonly repo: RepoRef;
  readonly number: number;
  readonly createdAt: number;
  /** `watching`, or `done` once the pull request merged or closed. */
  readonly state: 'watching' | 'done';
}

export type WatchEvent =
  | { readonly kind: 'checksFailed'; readonly failed: readonly CheckFailure[] }
  | { readonly kind: 'checksPassed' }
  | { readonly kind: 'newComments'; readonly comments: readonly ReviewComment[] }
  | { readonly kind: 'changesRequested'; readonly reviewer: string | null; readonly body: string }
  | { readonly kind: 'approved'; readonly reviewer: string | null }
  | { readonly kind: 'conflicts' }
  /** It merges cleanly again. */
  | { readonly kind: 'conflictsGone' }
  | { readonly kind: 'merged' }
  | { readonly kind: 'closed' };

export interface CheckFailure {
  readonly id: string;
  readonly name: string;
  readonly url: string | null;
  /** A short excerpt of the check's own output, when the service gives one cheaply. */
  readonly excerpt: string | null;
}

export interface WatchNotice {
  readonly threadId: string;
  readonly repo: RepoRef;
  readonly number: number;
  readonly pullRequest: PullRequestSummary;
  readonly event: WatchEvent;
  readonly at: number;
}

// ------------------------------------------------------------------ settings

export const MERGE_METHODS = ['squash', 'merge', 'rebase'] as const;

export const hostingSettings = {
  mergeMethod: choice(MERGE_METHODS, 'squash'),
  openAsDraft: flag(false),
  deleteBranchOnMerge: flag(true),
};

// ------------------------------------------------------------------ contract

type Repo = { readonly repo: RepoRef };
type Number_ = Repo & { readonly number: number };

export interface HostingDomain {
  methods: {
    connection: { params: undefined; result: HostingConnection };
    sources: { params: undefined; result: readonly CredentialSourceInfo[] };
    /** Connects the way the person chose; validates the credential first. */
    connect: {
      params: { readonly source: ConnectWith; readonly token: string | null };
      result: HostingAccount;
    };
    /** Stops waiting for a sign-in in the browser. */
    cancelConnect: { params: undefined; result: void };
    disconnect: { params: undefined; result: void };

    /** The hosted repository of a folder's primary remote, `null` when none. */
    repository: { params: { readonly folder: string }; result: RepoRef | null };
    /** The pull request for a branch: the open one, else the most recent. */
    pullRequestForBranch: {
      params: Repo & { readonly branch: string };
      result: PullRequestSummary | null;
    };
    pullRequests: {
      params: Repo & { readonly state: 'open' | 'closed' | 'all' };
      result: readonly PullRequestSummary[];
    };
    pullRequest: { params: Number_; result: PullRequestDetail };
    /** Opens a pull request, or returns the open one for the same branch (`existing: true`). */
    createPullRequest: {
      params: Repo & {
        readonly head: string;
        readonly base: string;
        readonly title: string;
        readonly body: string;
        readonly draft: boolean;
      };
      result: { readonly pullRequest: PullRequestSummary; readonly existing: boolean };
    };
    updatePullRequest: {
      params: Number_ & {
        readonly title: string | null;
        readonly body: string | null;
        readonly base: string | null;
      };
      result: PullRequestSummary;
    };
    mergePullRequest: {
      params: Number_ & {
        /** `null`: the `hosting.mergeMethod` setting, if the repository allows it. */
        readonly method: MergeMethod | null;
        /** Refuse if the head moved since the person looked. */
        readonly expectedHead: string | null;
      };
      result: PullRequestSummary;
    };
    closePullRequest: { params: Number_; result: PullRequestSummary };
    markReady: { params: Number_; result: PullRequestSummary };
    /** Brings the base branch's new commits into the pull request's branch, on the service. Refused when they conflict. */
    updateBranch: { params: Number_ & { readonly expectedHead: string | null }; result: void };
    /** Asks these people for a review, again when they gave one already. */
    requestReview: { params: Number_ & { readonly reviewers: readonly string[] }; result: void };
    comment: { params: Number_ & { readonly body: string }; result: ReviewComment };
    reply: {
      params: Number_ & { readonly commentId: number; readonly body: string };
      result: ReviewComment;
    };
    /** The tail of a failed check's log, when the service offers it. */
    checkLog: {
      params: Repo & { readonly checkId: string };
      result: { readonly text: string; readonly truncated: boolean } | null;
    };

    link: { params: Number_ & { readonly threadId: string }; result: PullRequestLink };
    unlink: { params: { readonly threadId: string }; result: void };
    links: { params: { readonly threadId: string | null }; result: readonly PullRequestLink[] };
    /** Look again soon (after a push or when the person opens the pull request). */
    nudge: { params: { readonly threadId: string }; result: void };
  };
  events: {
    connectionChanged: HostingConnection;
    pullRequestChanged: { readonly threadId: string; readonly pullRequest: PullRequestSummary };
    watch: WatchNotice;
  };
}
