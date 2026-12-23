import type { AppMessageWords } from '../../../shared/app-message/message';
import { installOf } from '../../../shared/dependencies';
import type {
  AbortableOperation,
  GitOperation,
  ShipAction,
  ShipPhase,
  ShipPlan,
  ShipResult,
  ShipStep,
} from '../../../shared/git';
import type { DefaultBranchChoice } from '../../../shared/ship';
import type { IconName } from '../../ui/Icon';
import type { ShipWords } from './strings';

/**
 * What the git action shows for a plan, as plain data: the label of the next
 * step, or the quiet state that stands in when there is none. No I/O and no
 * interface here, so every row of the plan matrix is tested against it.
 */

/** What the person chose for commits on the default branch of this project, if anything. */
export type Choice = DefaultBranchChoice | null;

export type RunnableAction = Exclude<ShipAction, 'sync' | 'nothing'>;

export interface QuietState {
  readonly text: string;
  /** Why there is nothing to press: shown on hover. */
  readonly why: string;
  readonly tone: 'neutral' | 'ok' | 'warn';
  readonly icon: IconName | null;
}

export interface ActionView {
  /** The step a press runs. Null: there is no button. */
  readonly action: RunnableAction | null;
  readonly label: string | null;
  readonly icon: IconName | null;
  /** What the press does on the way to what the label names ("Commits and pushes first"), for the hover. */
  readonly tip: string | null;
  /** Shown instead of the button, or beside nothing at all (`null` with no action: render nothing). */
  readonly quiet: QuietState | null;
  /** The press first asks where the commit goes (on the default branch, nothing remembered). */
  readonly asksBranch: boolean;
  /** The step makes a branch first. */
  readonly newBranch: boolean;
}

/** The step a press runs: committing straight to the default branch never opens a pull request. */
export function effectiveAction(plan: ShipPlan, choice: Choice): ShipAction {
  if (plan.newBranch && choice === 'direct' && plan.action === 'commitPushOpen') {
    return 'commitPush';
  }
  return plan.action;
}

export function actionLabel(action: RunnableAction, s: ShipWords): string {
  return s[action];
}

const ICONS: Readonly<Record<RunnableAction, IconName>> = {
  commit: 'git-commit',
  commitPush: 'arrow-up',
  commitPushOpen: 'git-pull-request-arrow',
  push: 'arrow-up',
  pushOpen: 'git-pull-request-arrow',
  open: 'git-pull-request-arrow',
  pull: 'arrow-down',
  view: 'git-pull-request',
  merge: 'git-merge',
};

export function actionIcon(action: RunnableAction): IconName {
  return ICONS[action];
}

/** The steps a label leaves out: a button names its outcome, the hover says what happens first. */
export function actionTip(action: RunnableAction, s: ShipWords): string | null {
  if (action === 'commitPushOpen') return s.firstCommitPush;
  if (action === 'pushOpen') return s.firstPush;
  return null;
}

function operationText(operation: GitOperation | null, s: ShipWords): string {
  switch (operation) {
    case 'rebase':
      return s.operationRebase;
    case 'cherryPick':
      return s.operationCherryPick;
    case 'revert':
      return s.operationRevert;
    case 'bisect':
      return s.operationBisect;
    default:
      return s.operationMerge;
  }
}

function quietOf(plan: ShipPlan, s: ShipWords): QuietState | null {
  const { facts } = plan;
  switch (plan.reason) {
    case 'notRepository':
      return null;
    case 'busy':
      return { text: s.gitBusy, why: s.whyBusy, tone: 'neutral', icon: null };
    case 'conflicts':
      return {
        text: s.conflicts(facts.conflicts),
        why: s.whyConflicts,
        tone: 'warn',
        icon: 'triangle-alert',
      };
    case 'operationInProgress':
      return {
        text: operationText(facts.operation, s),
        why: s.whyOperation,
        tone: 'warn',
        icon: 'triangle-alert',
      };
    case 'detached':
      return { text: s.detached, why: s.whyDetached, tone: 'warn', icon: 'triangle-alert' };
    case 'unborn':
      return { text: s.unborn, why: s.whyUnborn, tone: 'neutral', icon: null };
    case 'brought':
      return { text: s.brought, why: s.whyBrought, tone: 'neutral', icon: 'folder' };
    case 'noRemote':
      return { text: s.noRemote, why: s.whyNoRemote, tone: 'neutral', icon: null };
    case 'merged':
      return {
        text: s.merged,
        why: s.whyMerged(facts.pullRequest?.number ?? 0),
        tone: 'ok',
        icon: 'git-merge',
      };
    case 'closed':
      return {
        text: s.closed,
        why: s.whyClosed(facts.pullRequest?.number ?? 0),
        tone: 'neutral',
        icon: 'git-pull-request-closed',
      };
    case 'diverged':
      return {
        text: s.diverged,
        why: s.whyDiverged(facts.ahead, facts.behind, facts.upstream ?? ''),
        tone: 'warn',
        icon: 'triangle-alert',
      };
    default:
      return { text: s.upToDate, why: s.whyUpToDate, tone: 'neutral', icon: 'check' };
  }
}

/** The button, or the quiet state, for a plan. */
export function describePlan(plan: ShipPlan, choice: Choice, s: ShipWords): ActionView {
  const action = effectiveAction(plan, choice);
  if (action === 'nothing' || action === 'sync') {
    return {
      action: null,
      label: null,
      icon: null,
      tip: null,
      quiet: quietOf(plan, s),
      asksBranch: false,
      newBranch: false,
    };
  }
  return {
    action,
    label: actionLabel(action, s),
    icon: actionIcon(action),
    tip: actionTip(action, s),
    quiet: null,
    asksBranch: plan.newBranch && choice === null,
    newBranch: plan.newBranch && choice !== 'direct',
  };
}

/** The phases an action goes through, in order, for the progress shown in place. */
export function phasesOf(action: RunnableAction, newBranch: boolean): ShipPhase[] {
  const phases: ShipPhase[] = [];
  const commits = action === 'commit' || action === 'commitPush' || action === 'commitPushOpen';
  if (commits) {
    phases.push('naming');
    if (newBranch) phases.push('branching');
    phases.push('committing');
  }
  if (action === 'pull') phases.push('pulling');
  if (
    action === 'commitPush' ||
    action === 'commitPushOpen' ||
    action === 'push' ||
    action === 'pushOpen' ||
    action === 'open'
  ) {
    phases.push('pushing');
  }
  if (action === 'commitPushOpen' || action === 'pushOpen' || action === 'open') {
    phases.push('opening');
  }
  if (action === 'merge') phases.push('merging');
  return phases;
}

export function phaseLabel(phase: ShipPhase | null, s: ShipWords): string {
  return phase === null ? s.working : s[phase];
}

/** The same plan with another action: one of the individual steps behind the chevron. */
export function withAction(plan: ShipPlan, action: RunnableAction, newBranch = false): ShipPlan {
  return { ...plan, action, newBranch };
}

/** Which of the individual actions apply now. One that does not apply is not listed. */
export interface MenuView {
  readonly commit: boolean;
  readonly push: boolean;
  readonly pull: boolean;
  /** `pushOpen` when the branch still has to be published, `open` when it is. */
  readonly open: 'pushOpen' | 'open' | null;
  readonly view: boolean;
  readonly newBranch: boolean;
  readonly discardAll: boolean;
  readonly askSync: boolean;
  /** Hands it to the agent: conflicts to resolve, or an operation with none left to finish. */
  readonly agent: 'resolve' | 'finish' | null;
  /** The operation in progress, given up. */
  readonly abort: AbortableOperation | null;
}

export function menuOf(plan: ShipPlan): MenuView {
  const { facts } = plan;
  const none: MenuView = {
    commit: false,
    push: false,
    pull: false,
    open: null,
    view: false,
    newBranch: false,
    discardAll: false,
    askSync: false,
    agent: null,
    abort: null,
  };
  if (plan.reason === 'notRepository' || plan.reason === 'busy') return none;
  const blocked = facts.conflicts > 0 || facts.operation !== null;
  const abort = facts.operation === 'bisect' ? null : facts.operation;
  const changed = facts.changes.files > 0;
  const onBranch = facts.branch !== null;
  const tracking = facts.upstream !== null && !facts.upstreamGone;
  const prOpen = facts.pullRequest !== null && facts.pullRequest.state === 'open';
  const unpushed = tracking ? facts.ahead > 0 : facts.unpublished > 0;
  const canPush = !blocked && onBranch && facts.remote !== null && unpushed;
  const behind = tracking && facts.behind > 0;
  const canOpen =
    !blocked &&
    onBranch &&
    facts.repo !== null &&
    !facts.onDefault &&
    !prOpen &&
    facts.head !== null &&
    ((facts.aheadOfBase ?? 0) > 0 || unpushed);
  return {
    commit: !blocked && onBranch && changed,
    push: canPush && !behind,
    pull: !blocked && behind && facts.ahead === 0,
    open: canOpen && !behind ? (unpushed || !tracking ? 'pushOpen' : 'open') : null,
    view: facts.pullRequest !== null,
    newBranch: !blocked && facts.head !== null,
    discardAll: !blocked && changed && facts.head !== null,
    askSync: !blocked && plan.action === 'sync',
    agent: facts.conflicts > 0 ? 'resolve' : abort !== null ? 'finish' : null,
    abort,
  };
}

/**
 * The same menu for a folder no thread works in (a project beside its terminals): what is handed
 * to an agent has no conversation to go to, so it is not there. Giving the operation up is.
 */
export function withoutThread(menu: MenuView): MenuView {
  return { ...menu, agent: null, askSync: false };
}

/** What a finished run did, in a few words. Null when it did nothing worth saying. */
export function outcomeText(result: ShipResult, s: ShipWords): string | null {
  const done = (phase: ShipPhase): ShipStep | undefined =>
    result.steps.find((step) => step.phase === phase && step.state === 'done');
  if (done('merging')) return s.didMerge(result.pullRequest?.number ?? 0);
  if (done('opening') && result.pullRequest !== null) return s.didOpen(result.pullRequest.number);
  if (done('pulling')) return s.didPull;
  if (done('pushing')) return done('committing') ? s.didCommitPush : s.didPush;
  if (done('committing')) return s.didCommit;
  return null;
}

/** An operation as git writes it, the same in every language. */
/**
 * Whether a thread's work goes home by the code host: its pull request is open, or was merged
 * there. Its branch keeps commits the base lacks after a squash, and what is written since belongs
 * in another pull request: merged here as well, the same work would be in the base twice.
 */
export function goesByHost(facts: ShipPlan['facts']): boolean {
  const state = facts.pullRequest?.state;
  return state === 'open' || state === 'merged';
}

export function operationWord(operation: AbortableOperation): string {
  return operation === 'cherryPick' ? 'cherry-pick' : operation;
}

/** What the agent is asked for the conflicts, or the unfinished operation, of the thread's folder. */
export function resolveWords(facts: ShipPlan['facts'], words: AppMessageWords): string {
  const word =
    facts.operation === null || facts.operation === 'bisect'
      ? null
      : operationWord(facts.operation);
  if (facts.conflicts > 0) return word === null ? words.resolve : words.resolveIn(word);
  return word === null ? words.finishLeft : words.finish(word);
}

export type FailureFix = 'install' | 'pull' | 'connect' | 'settings' | 'viewPullRequest' | null;

export interface FailureView {
  /** What failed. */
  readonly title: string;
  /** What to do about it. Null when the title says it all. */
  readonly todo: string | null;
  /** What a hook or git printed, when it helps. */
  readonly output: string | null;
  /** What stayed done before the failure. */
  readonly kept: readonly string[];
  readonly fix: FailureFix;
}

function dataOf(data: unknown): Record<string, unknown> {
  return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
}

/** A failed run in the person's words. Null for a run they cancelled themselves. */
export function failureOf(result: ShipResult, s: ShipWords): FailureView | null {
  const error = result.error;
  if (error === null || error.code === 'git.cancelled') return null;
  const data = dataOf(error.data);
  const kept: string[] = [];
  if (result.commit !== null) kept.push(s.keptCommit(result.commit.subject));
  if (result.pushed) kept.push(s.keptPush);
  const view = (
    title: string,
    todo: string | null,
    fix: FailureFix = null,
    output: string | null = null,
  ): FailureView => ({ title, todo, output, kept, fix });
  const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

  switch (error.code) {
    case 'git.hook_failed': {
      const push = data.what === 'push';
      // Without the project's packages a hook that calls one says nothing of the work.
      return installOf(error.data) !== null
        ? view(
            s.failInstall,
            push ? s.failInstallPushDo : s.failInstallDo,
            'install',
            text(data.output),
          )
        : view(
            push ? s.failHookPush : s.failHook,
            push ? s.failHookPushDo : s.failHookDo,
            null,
            text(data.output),
          );
    }
    case 'git.push_rejected':
      return view(s.failRejected, s.failRejectedDo, 'pull', text(data.stderr));
    case 'git.identity_missing':
      return view(s.failIdentity, s.failIdentityDo, 'settings');
    case 'git.auth_failed':
      return view(s.failAuth, s.failAuthDo, 'connect');
    case 'git.network':
    case 'hosting.network':
      return view(s.failNetwork, s.failNetworkDo);
    case 'hosting.not_connected':
    case 'hosting.auth_failed':
      return view(s.failNotConnected, s.failNotConnectedDo, 'connect');
    case 'hosting.forbidden': {
      const needed = Array.isArray(data.needed) ? data.needed.join(', ') : '';
      return view(s.failForbidden, s.failForbiddenDo(needed), 'connect');
    }
    case 'hosting.rate_limited':
      return view(s.failRateLimited, s.failRateLimitedDo);
    case 'hosting.not_mergeable':
      return view(s.failNotMergeable, s.failNotMergeableDo, 'viewPullRequest');
    case 'hosting.rejected':
      return view(s.failRejectedByHost, text(data.message) ?? error.message);
    case 'git.branch_changed':
      return view(s.failBranchChanged, s.failBranchChangedDo);
    case 'git.busy':
    case 'git.locked':
      return view(s.failBusy, s.failBusyDo);
    case 'git.diverged':
      return view(s.failDiverged, s.failDivergedDo);
    case 'git.conflicts':
      return view(s.failConflicts, s.failConflictsDo);
    case 'git.nothing_to_commit':
      return view(s.failNothing, null);
    case 'git.timeout':
      return view(s.failTimeout, s.failTimeoutDo);
    case 'git.no_remote':
      return view(s.failNoRemote, null);
    default:
      return view(s.failed, error.message, null, text(data.stderr));
  }
}

/** The key a project's default-branch choice is remembered under. */
export function projectKey(root: string): string {
  return root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase().slice(0, 512);
}
