import type { ShipAction, ShipFacts, ShipPlan, ShipReason } from '../../shared/git';
import { checksSettleIn, type PullRequestSummary } from '../../shared/hosting';

/**
 * The one action to offer next, decided from facts alone (no I/O, so every
 * row is unit-tested). Rows are evaluated top to bottom; the first match wins.
 *
 * | # | When                                                     | Action          | Reason                  |
 * |---|----------------------------------------------------------|-----------------|-------------------------|
 * | 1 | not a repository                                         | nothing         | notRepository           |
 * | 2 | an app action is running in this repository              | nothing         | busy                    |
 * | 3 | unresolved conflicts                                     | nothing         | conflicts               |
 * | 4 | merge / rebase / cherry-pick / revert / bisect running   | nothing         | operationInProgress     |
 * | 5 | detached HEAD                                            | nothing         | detached                |
 * | 6 | no commit yet, with changes                              | commit          | unborn                  |
 * | 7 | no commit yet, nothing changed                           | nothing         | unborn                  |
 * |   | — with changes —                                         |                 |                         |
 * |7b | all of them the project folder's, none the thread's      | nothing         | brought                 |
 * | 8 | on the default branch, hosted remote                     | commitPushOpen* | changesOnDefault        |
 * | 9 | on the default branch, remote not hosted                 | commitPush*     | changesOnDefault        |
 * |10 | on the default branch, no remote                         | commit          | changesNoRemote         |
 * |11 | behind the upstream                                      | commit          | changesBehindUpstream   |
 * |12 | no remote                                                | commit          | changesNoRemote         |
 * |13 | an open pull request exists                              | commitPush      | changesPullRequestOpen  |
 * |14 | remote not hosted                                        | commitPush      | changesNotHosted        |
 * |15 | otherwise                                                | commitPushOpen  | changes                 |
 * |   | — nothing to commit —                                    |                 |                         |
 * |16 | no remote                                                | nothing         | noRemote                |
 * |17 | the latest pull request merged / closed at this commit   | nothing         | merged / closed         |
 * |18 | ahead and behind the upstream                            | sync            | diverged                |
 * |19 | behind the upstream                                      | pull            | behind                  |
 * |20 | ahead of the upstream                                    | push / pushOpen | ahead, aheadPullRequestOpen |
 * |21 | no upstream (or it is gone) and commits no remote has    | push / pushOpen | unpublished             |
 * |22 | open pull request, ready to merge, its checks read       | merge           | readyToMerge            |
 * |23 | open pull request, not ready                             | view            | draft, checksFailed, checksPending, changesRequested, notMergeable |
 * |24 | hosted, not default, published, commits the base lacks   | open            | readyToOpen             |
 * |25 | otherwise                                                | nothing         | upToDate                |
 *
 * `*` sets `newBranch: true`: shipping from the default branch makes a branch
 * first. Rows 20 and 21 open a pull request (`pushOpen`) only when the remote
 * is hosted, the branch is not the default one, and no pull request is open.
 * Row 7b: the folder still has that work, and committed from here too it would
 * be there twice. It can be committed on purpose; nobody is pushed to it.
 */

export interface PlanInput {
  readonly folder: string;
  readonly isRepository: boolean;
  readonly busy: boolean;
  readonly facts: ShipFacts;
  readonly now: number;
}

export function decide(input: PlanInput): ShipPlan {
  const { facts } = input;
  const plan = (action: ShipAction, reason: ShipReason, newBranch = false): ShipPlan => ({
    folder: input.folder,
    action,
    reason,
    newBranch,
    needsConnection: needsHosting(action) && facts.repo !== null && !facts.connected,
    facts,
    madeAt: input.now,
  });

  if (!input.isRepository) return plan('nothing', 'notRepository');
  if (input.busy) return plan('nothing', 'busy');
  if (facts.conflicts > 0) return plan('nothing', 'conflicts');
  if (facts.operation !== null) return plan('nothing', 'operationInProgress');
  if (facts.branch === null) return plan('nothing', 'detached');

  const changed = facts.changes.files > 0;
  if (facts.head === null) return plan(changed ? 'commit' : 'nothing', 'unborn');

  const hasRemote = facts.remote !== null;
  const hosted = facts.repo !== null;
  const pr = facts.pullRequest;
  const prOpen = pr !== null && pr.state === 'open';

  if (changed) {
    if (facts.brought === true && !prOpen) return plan('nothing', 'brought');
    if (facts.onDefault) {
      if (!hasRemote) return plan('commit', 'changesNoRemote');
      return hosted
        ? plan('commitPushOpen', 'changesOnDefault', true)
        : plan('commitPush', 'changesOnDefault', true);
    }
    if (facts.upstream !== null && facts.behind > 0) return plan('commit', 'changesBehindUpstream');
    if (!hasRemote) return plan('commit', 'changesNoRemote');
    if (prOpen) return plan('commitPush', 'changesPullRequestOpen');
    if (!hosted) return plan('commitPush', 'changesNotHosted');
    return plan('commitPushOpen', 'changes');
  }

  if (!hasRemote) return plan('nothing', 'noRemote');
  // A merged or closed pull request whose head is this commit: the work is done here.
  if (pr !== null && !prOpen && pr.headSha === facts.head) {
    return plan('nothing', pr.state === 'merged' ? 'merged' : 'closed');
  }
  const canOpen = hosted && !facts.onDefault && !prOpen;
  const tracking = facts.upstream !== null && !facts.upstreamGone;

  if (tracking) {
    if (facts.ahead > 0 && facts.behind > 0) return plan('sync', 'diverged');
    if (facts.behind > 0) return plan('pull', 'behind');
    if (facts.ahead > 0) {
      if (prOpen) return plan('push', 'aheadPullRequestOpen');
      return canOpen ? plan('pushOpen', 'ahead') : plan('push', 'ahead');
    }
  } else if (facts.unpublished > 0) {
    return canOpen ? plan('pushOpen', 'unpublished') : plan('push', 'unpublished');
  }

  if (prOpen && pr !== null) {
    const blocker = mergeBlocker(pr);
    if (blocker !== null) return plan('view', blocker);
    // Just opened or pushed to: its checks have not started yet, and nobody knows it is ready.
    if (checksSettleIn(pr, input.now) > 0) return plan('view', 'checksPending');
    return plan('merge', 'readyToMerge');
  }
  if (canOpen && tracking && (facts.aheadOfBase ?? 0) > 0) return plan('open', 'readyToOpen');
  return plan('nothing', 'upToDate');
}

function needsHosting(action: ShipAction): boolean {
  return (
    action === 'commitPushOpen' || action === 'pushOpen' || action === 'open' || action === 'merge'
  );
}

/** Why an open pull request cannot be merged now, `null` when it can. */
export function mergeBlocker(
  pr: PullRequestSummary,
): 'draft' | 'checksFailed' | 'checksPending' | 'changesRequested' | 'notMergeable' | null {
  if (pr.draft) return 'draft';
  if (pr.checks.state === 'failed') return 'checksFailed';
  if (pr.reviewDecision === 'changesRequested') return 'changesRequested';
  if (pr.mergeable === false || pr.mergeableState === 'dirty') return 'notMergeable';
  if (pr.checks.state === 'pending') return 'checksPending';
  if (pr.mergeable === null) return 'checksPending';
  if (
    pr.mergeableState === 'blocked' ||
    // The base wants the branch brought up to date first: the service refuses the merge.
    pr.mergeableState === 'behind' ||
    pr.reviewDecision === 'reviewRequired'
  ) {
    return 'notMergeable';
  }
  return null;
}
