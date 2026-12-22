import type { ShipPlan } from '../../../../shared/git';
import {
  blockedReason,
  type CheckRun,
  checksSettleIn,
  type PullRequestDetail,
  type PullRequestSummary,
  type Review,
  type ReviewComment,
  type ReviewThread,
} from '../../../../shared/hosting';
import type { ShipWords } from '../strings';

/**
 * The next step of a pull request, decided from what is known of it and from
 * nothing else: what the card at the top of its tab says, and the one button
 * that moves it on. Pure, so every row is tested without a screen.
 */

/** What a pull request asks to be changed: the failed checks, what reviewers said, a conflict. */
export interface OpenWork {
  readonly checks: readonly CheckRun[];
  /** Reviews that asked for changes, or said something, and still stand. */
  readonly reviews: readonly Review[];
  /** Comments on lines that are still there and wait for an answer. */
  readonly threads: readonly ReviewThread[];
  /** What other people wrote under the pull request. */
  readonly comments: readonly ReviewComment[];
  readonly conflicts: boolean;
}

const NOTHING: OpenWork = {
  checks: [],
  reviews: [],
  threads: [],
  comments: [],
  conflicts: false,
};

/** One id per piece of work, so what was handed over once is not offered as new. */
export function workIds(work: OpenWork): string[] {
  return [
    ...work.checks.map((check) => `check:${check.id}`),
    ...work.reviews.map((review) => `review:${review.id}`),
    ...work.threads.map((thread) => `thread:${thread.comments.at(-1)?.id ?? thread.id}`),
    ...work.comments.map((comment) => `comment:${comment.id}`),
    ...(work.conflicts ? ['conflicts'] : []),
  ];
}

/** An app's own voice under a pull request (a report, a preview's address) asks for nothing. */
const isApp = (author: string | null): boolean => author === null || author.endsWith('[bot]');

/**
 * What still asks for work. `self` is the connected account: what it wrote is
 * the person's own word, and a comment it answered last is answered. `done`
 * holds what was handed to the agent before the commit the head is at now.
 */
export function openWork(
  detail: PullRequestDetail,
  self: string | null,
  done: ReadonlySet<string>,
): OpenWork {
  if (detail.state !== 'open') return NOTHING;
  // A reviewer's last verdict is the one that stands; a later remark does not lift it.
  const verdict = new Map<string, Review>();
  for (const review of detail.reviews) {
    if (review.state === 'commented' || review.state === 'pending') continue;
    verdict.set(review.author ?? '', review);
  }
  const reviews = detail.reviews.filter((review) => {
    if (review.author !== null && review.author === self) return false;
    if (review.state === 'changesRequested') return verdict.get(review.author ?? '') === review;
    return review.state === 'commented' && review.body.trim() !== '' && !isApp(review.author);
  });
  const work: OpenWork = {
    checks: detail.checkRuns.filter((check) => check.state === 'failed'),
    reviews,
    threads: detail.threads.filter((thread) => {
      const last = thread.comments.at(-1);
      return !thread.outdated && last !== undefined && last.author !== self;
    }),
    comments: detail.comments.filter(
      (comment) => comment.author !== self && !isApp(comment.author),
    ),
    conflicts: detail.blockedReason === 'conflicts' || detail.mergeable === false,
  };
  const left = (id: string): boolean => !done.has(id);
  return {
    // A check that fails again on a new commit has a new id: it is work again.
    checks: work.checks.filter((check) => left(`check:${check.id}`)),
    reviews: work.reviews.filter((review) => left(`review:${review.id}`)),
    threads: work.threads.filter((thread) =>
      left(`thread:${thread.comments.at(-1)?.id ?? thread.id}`),
    ),
    comments: work.comments.filter((comment) => left(`comment:${comment.id}`)),
    conflicts: work.conflicts,
  };
}

/** The people whose last verdict asks for changes. */
function askedBy(detail: PullRequestDetail, self: string | null): Review[] {
  const verdict = new Map<string, Review>();
  for (const review of detail.reviews) {
    if (review.author === null || review.author === self) continue;
    if (review.state !== 'commented' && review.state !== 'pending') {
      verdict.set(review.author, review);
    }
  }
  return [...verdict.values()].filter((review) => review.state === 'changesRequested');
}

/** Whether the work keeps the pull request from being merged, or only stands beside it. */
function blocks(work: OpenWork, detail: PullRequestDetail): boolean {
  return (
    work.conflicts ||
    work.checks.length > 0 ||
    work.reviews.some((review) => review.state === 'changesRequested') ||
    (detail.blockedReason !== null &&
      detail.blockedReason !== 'checksPending' &&
      detail.blockedReason !== 'unknown' &&
      work.threads.length > 0)
  );
}

const some = (work: OpenWork): boolean => workIds(work).length > 0;

export type NextStep =
  /** Something changed here and is not in the pull request yet: the git action's own next step. */
  | { readonly kind: 'ship'; readonly action: 'commitPush' | 'push' }
  /** Hand what is open to the agent. `again`: exactly this was handed over already. */
  | { readonly kind: 'fix'; readonly work: OpenWork; readonly again: boolean }
  /** The agent has it. */
  | { readonly kind: 'working' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'update' }
  /** The checks run: it can be merged by itself when they pass. */
  | { readonly kind: 'whenPassed' }
  | { readonly kind: 'waiting' }
  /** Nobody knows yet: the service is still working it out, or the checks have not started. */
  | { readonly kind: 'settling' }
  /** What they asked for is in the branch now: they have to look again. */
  | { readonly kind: 'askAgain'; readonly who: readonly string[] }
  /**
   * Someone else's turn (a review, a rule of the repository): only GitHub has the next step.
   * `who`: the people it waits for, when they are known.
   */
  | { readonly kind: 'elsewhere'; readonly who: readonly string[] }
  /** It can be merged. `work`: remarks that do not stand in the way. */
  | { readonly kind: 'merge'; readonly work: OpenWork | null }
  | { readonly kind: 'closed' }
  | { readonly kind: 'none' };

export interface NextInput {
  readonly detail: PullRequestDetail;
  readonly self: string | null;
  /** The thread's agent is at work right now. */
  readonly busy: boolean;
  /** What was handed to it from here, and the commit the head stood at then. */
  readonly sent: { readonly head: string; readonly ids: ReadonlySet<string> } | null;
  /** The commit the app last woke the agent for by itself. */
  readonly woken: string | null;
  /** The next step of the thread's own folder. Null: it has none (removed, not read yet). */
  readonly plan: Pick<ShipPlan, 'action'> | null;
  /** A merge already waits for the checks. */
  readonly waiting: boolean;
  /** There is an agent to hand work to. */
  readonly agent: boolean;
  readonly now: number;
}

export function nextOf(input: NextInput): NextStep {
  const { detail, sent, plan } = input;
  if (detail.state === 'merged') return { kind: 'none' };
  if (detail.state === 'closed') return { kind: 'closed' };

  // Since the head moved, what was handed over before is done as far as anyone here can tell.
  const moved = sent !== null && sent.head !== detail.headSha;
  const work = openWork(detail, input.self, moved ? sent.ids : new Set());
  const again =
    sent !== null && !moved && some(work) && workIds(work).every((id) => sent.ids.has(id));
  const has = again || (sent !== null && !moved && !some(work)) || input.woken === detail.headSha;
  if (input.busy && has) return { kind: 'working' };

  if (!input.busy && (plan?.action === 'commitPush' || plan?.action === 'push')) {
    return { kind: 'ship', action: plan.action };
  }
  if (input.agent && blocks(work, detail)) return { kind: 'fix', work, again };
  if (detail.blockedReason === 'conflicts' || detail.blockedReason === 'checksFailed') {
    return { kind: 'elsewhere', who: [] };
  }
  if (detail.draft) return { kind: 'ready' };
  if (detail.blockedReason === 'changesRequested') {
    const asked = askedBy(detail, input.self);
    const who = asked.flatMap((review) => review.author ?? []);
    const answered = moved && asked.every((review) => sent.ids.has(`review:${review.id}`));
    const waits = who.every((name) => detail.requestedReviewers.includes(name));
    if (waits) return { kind: 'elsewhere', who };
    return answered ? { kind: 'askAgain', who } : { kind: 'elsewhere', who: [] };
  }
  if (detail.mergeableState === 'behind') return { kind: 'update' };
  if (detail.blockedReason === 'checksPending') {
    if (input.waiting) return { kind: 'waiting' };
    return detail.reviewDecision === 'reviewRequired' || detail.allowedMergeMethods.length === 0
      ? { kind: 'elsewhere', who: [] }
      : { kind: 'whenPassed' };
  }
  if (detail.blockedReason === 'unknown' || checksSettleIn(detail, input.now) > 0) {
    return { kind: 'settling' };
  }
  if (detail.blockedReason !== null || detail.allowedMergeMethods.length === 0) {
    const required = detail.blockedReason === 'reviewRequired';
    return { kind: 'elsewhere', who: required ? detail.requestedReviewers : [] };
  }
  return { kind: 'merge', work: input.agent && some(work) ? work : null };
}

/** Of one that failed, or of one that asks for changes, a summary says that there is one. */
const someCheck = (index: number): CheckRun => ({
  id: `${index}`,
  name: '',
  state: 'failed',
  url: null,
  startedAt: null,
  completedAt: null,
  summary: null,
});
const SOME_REVIEW: Review = {
  id: 0,
  author: null,
  state: 'changesRequested',
  body: '',
  submittedAt: null,
};

/**
 * The next step by the same rules, for a list that knows the summary of many pull requests and
 * has read none of them whole. What only the whole one says (remarks, who asked for what, a
 * branch rule) can make it another step: whoever acts on it reads the pull request first.
 */
export function nextOfSummary(
  pull: PullRequestSummary,
  known: Pick<NextInput, 'plan' | 'waiting'>,
): NextStep {
  return nextOf({
    ...known,
    detail: {
      ...pull,
      body: '',
      checkRuns:
        pull.checks.state === 'failed'
          ? Array.from({ length: Math.max(1, pull.checks.failed) }, (_, index) => someCheck(index))
          : [],
      reviews: pull.reviewDecision === 'changesRequested' ? [SOME_REVIEW] : [],
      threads: [],
      comments: [],
      allowedMergeMethods: ['squash'],
      requestedReviewers: [],
      blockedReason: blockedReason(pull),
    },
    self: null,
    busy: false,
    sent: null,
    woken: null,
    agent: true,
    now: Number.POSITIVE_INFINITY,
  });
}

/** What the press sends, counted: "test · 1 review · 2 comments". */
export function workSaid(work: OpenWork, s: ShipWords): string {
  const names = work.checks.map((check) => check.name);
  const parts = names.length > 3 ? [s.failedChecks(names.length)] : names;
  const remarks = work.threads.length + work.comments.length;
  return [
    ...parts,
    ...(work.reviews.length > 0 ? [s.reviewsCount(work.reviews.length)] : []),
    ...(remarks > 0 ? [s.commentsCount(remarks)] : []),
  ].join(' · ');
}

/** The label of the press: "all" only when there is more than one thing. */
export function fixLabel(work: OpenWork, again: boolean, s: ShipWords): string {
  if (again) return s.sendAgain;
  if (workIds(work).length > 1) return s.fixAll;
  return work.conflicts ? s.resolveWithAgent : s.fixWithAgent;
}

const quoted = (text: string): string =>
  text
    .trim()
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

/** A fence longer than any run of backticks inside what it holds. */
export function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/** The most of one check's log that goes along: its end is where it says what failed. */
const LOG_TAIL = 4000;

/**
 * Everything open as one message to the agent: each failed check with the end
 * of its log, each thing a reviewer said with where they said it, a conflict.
 * What other people wrote is quoted, and says who wrote it.
 */
export function workRequest(
  detail: PullRequestDetail,
  work: OpenWork,
  logs: ReadonlyMap<string, string>,
  s: ShipWords,
): string {
  // Plain text: a message shows what was typed, so no mark is written that would be read as one.
  const items: { readonly head: string; readonly body: string }[] = [];
  if (work.conflicts) items.push({ head: s.workConflicts(detail.baseBranch), body: '' });
  for (const check of work.checks) {
    const log = logs.get(check.id)?.trim() ?? '';
    items.push({
      head:
        check.url === null ? s.workCheck(check.name) : `${s.workCheck(check.name)}: ${check.url}`,
      body: log === '' ? '' : fenced(log.slice(-LOG_TAIL)),
    });
  }
  for (const review of work.reviews) {
    items.push({
      head: s.workReview(review.author ?? s.someone),
      body: review.body.trim() === '' ? '' : quoted(review.body),
    });
  }
  for (const thread of work.threads) {
    const where = thread.line === null ? thread.path : `${thread.path}:${thread.line}`;
    const first = thread.comments[0];
    const said =
      thread.comments.length === 1
        ? (first?.body ?? '')
        : thread.comments
            .map((comment) => `${comment.author ?? s.someone}: ${comment.body}`)
            .join('\n\n');
    items.push({ head: s.workThread(first?.author ?? s.someone, where), body: quoted(said) });
  }
  for (const comment of work.comments) {
    items.push({ head: s.workComment(comment.author ?? s.someone), body: quoted(comment.body) });
  }
  const parts = [
    s.workIntro(detail.number, detail.url),
    ...items.map(({ head, body }, index) =>
      [items.length === 1 ? head : `${index + 1}. ${head}`, body]
        .filter((part) => part !== '')
        .join('\n'),
    ),
  ];
  parts.push(s.workEnd);
  return parts.join('\n\n');
}
