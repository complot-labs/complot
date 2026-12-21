import type {
  CheckRun,
  CheckState,
  ChecksSummary,
  MergeMethod,
  PullRequestDetail,
  PullRequestSummary,
  RepoRef,
  Review,
  ReviewComment,
  ReviewDecision,
  ReviewThread,
} from '../../shared/hosting';

/** The fields of GitHub's REST payloads this app reads. */
export interface GhUser {
  readonly login: string;
  readonly name?: string | null;
  readonly avatar_url?: string | null;
}

export interface GhPull {
  readonly number: number;
  readonly node_id?: string;
  readonly title: string;
  readonly body?: string | null;
  readonly html_url: string;
  readonly state: 'open' | 'closed';
  readonly draft?: boolean;
  readonly merged?: boolean;
  readonly merged_at?: string | null;
  readonly mergeable?: boolean | null;
  readonly mergeable_state?: string | null;
  readonly head: {
    readonly ref: string;
    readonly sha: string;
    readonly repo?: { readonly full_name: string } | null;
  };
  readonly base: { readonly ref: string };
  readonly user?: GhUser | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly requested_reviewers?: readonly GhUser[];
  readonly requested_teams?: readonly unknown[];
}

export interface GhIssue {
  readonly number: number;
  readonly title: string;
  readonly body?: string | null;
  readonly html_url: string;
  readonly user?: GhUser | null;
  readonly labels?: readonly (string | { readonly name?: string | null })[];
  readonly updated_at: string;
  /** Present when the entry is a pull request: the service lists both together. */
  readonly pull_request?: unknown;
}

export interface GhCheckRun {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly html_url?: string | null;
  readonly details_url?: string | null;
  readonly started_at?: string | null;
  readonly completed_at?: string | null;
  readonly output?: {
    readonly title?: string | null;
    readonly summary?: string | null;
    readonly text?: string | null;
  } | null;
  readonly app?: { readonly slug?: string } | null;
}

export interface GhStatus {
  readonly context: string;
  readonly state: 'success' | 'failure' | 'error' | 'pending';
  readonly target_url?: string | null;
  readonly description?: string | null;
  readonly created_at?: string | null;
  readonly updated_at?: string | null;
}

export interface GhReview {
  readonly id: number;
  readonly user?: GhUser | null;
  readonly state: string;
  readonly body?: string | null;
  readonly submitted_at?: string | null;
}

export interface GhComment {
  readonly id: number;
  readonly user?: GhUser | null;
  readonly body?: string | null;
  readonly created_at: string;
  readonly html_url: string;
  readonly path?: string;
  readonly line?: number | null;
  readonly original_line?: number | null;
  readonly position?: number | null;
  readonly in_reply_to_id?: number;
}

export interface GhRepo {
  readonly default_branch: string;
  readonly allow_merge_commit?: boolean;
  readonly allow_squash_merge?: boolean;
  readonly allow_rebase_merge?: boolean;
  readonly delete_branch_on_merge?: boolean;
}

const time = (value: string | null | undefined): number | null =>
  value ? Date.parse(value) : null;
const SUMMARY_LIMIT = 2000;

function bounded(text: string | null | undefined): string | null {
  if (!text) return null;
  return text.length > SUMMARY_LIMIT ? `${text.slice(0, SUMMARY_LIMIT)}…` : text;
}

export function checkFromRun(run: GhCheckRun): CheckRun {
  let state: CheckState;
  if (run.status !== 'completed') state = run.status === 'in_progress' ? 'running' : 'queued';
  else {
    switch (run.conclusion) {
      case 'success':
        state = 'passed';
        break;
      case 'skipped':
        state = 'skipped';
        break;
      case 'neutral':
      case 'stale':
        state = 'neutral';
        break;
      case 'cancelled':
        state = 'cancelled';
        break;
      default:
        state = 'failed';
    }
  }
  const output = run.output;
  const summary = [output?.title, output?.summary]
    .filter((part) => part && part.trim() !== '')
    .join('\n');
  return {
    id: `run:${run.id}`,
    name: run.name,
    state,
    url: run.html_url ?? run.details_url ?? null,
    startedAt: time(run.started_at),
    completedAt: time(run.completed_at),
    summary: bounded(summary || output?.text || null),
  };
}

export function checkFromStatus(status: GhStatus): CheckRun {
  const state: CheckState =
    status.state === 'success' ? 'passed' : status.state === 'pending' ? 'running' : 'failed';
  return {
    id: `status:${status.context}`,
    name: status.context,
    state,
    url: status.target_url ?? null,
    startedAt: time(status.created_at),
    completedAt: state === 'running' ? null : time(status.updated_at),
    summary: bounded(status.description),
  };
}

export function summarizeChecks(runs: readonly CheckRun[]): ChecksSummary {
  let passed = 0;
  let failed = 0;
  let pending = 0;
  for (const run of runs) {
    if (run.state === 'failed' || run.state === 'cancelled') failed++;
    else if (run.state === 'queued' || run.state === 'running') pending++;
    else passed++;
  }
  const state =
    runs.length === 0 ? 'none' : failed > 0 ? 'failed' : pending > 0 ? 'pending' : 'passed';
  return { state, total: runs.length, passed, failed, pending };
}

export function mapReview(review: GhReview): Review {
  const state =
    review.state === 'APPROVED'
      ? 'approved'
      : review.state === 'CHANGES_REQUESTED'
        ? 'changesRequested'
        : review.state === 'DISMISSED'
          ? 'dismissed'
          : review.state === 'PENDING'
            ? 'pending'
            : 'commented';
  return {
    id: review.id,
    author: review.user?.login ?? null,
    state,
    body: review.body ?? '',
    submittedAt: time(review.submitted_at),
  };
}

/**
 * The review decision from the latest review of each reviewer. GitHub's own
 * decision also weighs branch protection rules, which REST does not expose;
 * this is the reviewers' side of it.
 */
export function reviewDecision(
  reviews: readonly Review[],
  requestedReviewers: number,
): ReviewDecision {
  const latest = new Map<string, Review['state']>();
  for (const review of reviews) {
    if (review.author === null || review.state === 'commented' || review.state === 'pending')
      continue;
    latest.set(review.author, review.state);
  }
  const states = [...latest.values()];
  if (states.includes('changesRequested')) return 'changesRequested';
  if (requestedReviewers > 0) return 'reviewRequired';
  if (states.includes('approved')) return 'approved';
  return null;
}

export function mapComment(comment: GhComment): ReviewComment {
  return {
    id: comment.id,
    author: comment.user?.login ?? null,
    body: comment.body ?? '',
    createdAt: Date.parse(comment.created_at),
    url: comment.html_url,
  };
}

export function reviewThreads(comments: readonly GhComment[]): ReviewThread[] {
  const roots = new Map<number, { root: GhComment; replies: GhComment[] }>();
  const sorted = [...comments].sort((a, b) => a.id - b.id);
  for (const comment of sorted) {
    if (comment.in_reply_to_id !== undefined && roots.has(comment.in_reply_to_id)) {
      roots.get(comment.in_reply_to_id)?.replies.push(comment);
    } else {
      roots.set(comment.id, { root: comment, replies: [] });
    }
  }
  return [...roots.values()].map(({ root, replies }) => ({
    id: root.id,
    path: root.path ?? '',
    line: root.line ?? root.original_line ?? null,
    outdated: root.position === null,
    comments: [root, ...replies].map(mapComment),
  }));
}

export function mapSummary(
  repo: RepoRef,
  pull: GhPull,
  checks: ChecksSummary,
  decision: ReviewDecision,
): PullRequestSummary {
  const merged = pull.merged === true || (pull.merged_at !== null && pull.merged_at !== undefined);
  return {
    repo,
    number: pull.number,
    title: pull.title,
    url: pull.html_url,
    state: merged ? 'merged' : pull.state,
    draft: pull.draft === true,
    headBranch: pull.head.ref,
    headSha: pull.head.sha,
    baseBranch: pull.base.ref,
    author: pull.user?.login ?? null,
    createdAt: Date.parse(pull.created_at),
    updatedAt: Date.parse(pull.updated_at),
    mergedAt: time(pull.merged_at),
    mergeable: pull.mergeable ?? null,
    mergeableState: pull.mergeable_state ?? null,
    reviewDecision: decision,
    checks,
  };
}

export function allowedMethods(repo: GhRepo): MergeMethod[] {
  const methods: MergeMethod[] = [];
  if (repo.allow_squash_merge !== false) methods.push('squash');
  if (repo.allow_merge_commit !== false) methods.push('merge');
  if (repo.allow_rebase_merge !== false) methods.push('rebase');
  return methods;
}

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
