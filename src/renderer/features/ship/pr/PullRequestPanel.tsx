import '../ship.css';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  type CheckRun,
  type CheckState,
  checksSettleIn,
  type PullRequestDetail,
  type PullRequestSummary,
  type Review,
  type ReviewThread,
} from '../../../../shared/hosting';
import type { ThreadWatch, WatchMode } from '../../../../shared/ship';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import {
  Badge,
  Button,
  confirm,
  copyText,
  EmptyState,
  Icon,
  IconButton,
  type IconName,
  Menu,
  MenuItem,
  MenuSeparator,
  MiddleTruncate,
  RelativeTime,
  Skeleton,
  Spinner,
  Textarea,
  toast,
} from '../../../ui';
import { useCodeData } from '../../code/state';
import { messageTarget, type PanelRequest, type ThreadContext } from '../../code/workbench';
import { Prose, ThreadScope } from '../../thread';
import { ConnectDialog } from '../ConnectDialog';
import { showPullInFront } from '../changes-front';
import { useConnection } from '../connection';
import {
  pullRequestRead,
  refresh,
  setThreadSummary,
  useFolder,
  useThreadPullRequest,
} from '../store';
import { type ShipWords, shipStrings } from '../strings';
import { askMerge, dropPendingMerge, mergeWhenPassed, usePendingMerge } from './merge';
import { hostFailure, isSettled, orderChecks, timeline } from './model';
import { NextCard } from './NextCard';
import { nextOf, type OpenWork, workRequest } from './next';
import { noteSent, useSent } from './sent';

export interface PullRequestPanelProps {
  readonly context: ThreadContext;
  /** False while another tab is in front: nothing is read then. */
  readonly active: boolean;
  readonly request: PanelRequest | null;
}

/**
 * The pull request of a thread, in the side panel: what it is, whether its
 * checks pass, what reviewers said, and the one thing that moves it forward.
 * Anything a reviewer or a check reports can be handed to the coding tool.
 */
export function PullRequestPanel({ context, active }: PullRequestPanelProps) {
  const pr = useThreadPullRequest(context.threadId);
  if (pr.link === null) return null;
  return (
    <View
      key={`${context.threadId}#${pr.link.number}`}
      threadId={context.threadId}
      owner={pr.link.repo.owner}
      name={pr.link.repo.name}
      number={pr.link.number}
      folder={context.repository ? context.cwd : null}
      summary={pr.summary}
      active={active}
    />
  );
}

interface ViewProps {
  readonly threadId: string;
  readonly owner: string;
  readonly name: string;
  readonly number: number;
  readonly folder: string | null;
  readonly summary: PullRequestSummary | null;
  readonly active: boolean;
}

export type Busy = 'merge' | 'ready' | 'close' | 'update' | 'fix' | null;

const BUSY_STATES = ['running', 'waiting'];

function stamp(pull: PullRequestSummary | null): string {
  if (pull === null) return '';
  const { checks } = pull;
  return [
    pull.state,
    pull.draft,
    pull.headSha,
    pull.mergeable,
    pull.mergeableState,
    pull.reviewDecision,
    checks.state,
    checks.passed,
    checks.failed,
    checks.pending,
  ].join('|');
}

function View({ threadId, owner, name, number, folder, summary, active }: ViewProps) {
  const s = useStrings(shipStrings);
  const connection = useConnection();
  const connected = connection?.state === 'connected';
  const [detail, setDetail] = useState<PullRequestDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [connect, setConnect] = useState(false);
  const [watch, setWatch] = useState<ThreadWatch | null>(null);
  const generation = useRef(0);
  const target = messageTarget(threadId);
  const running = BUSY_STATES.includes(useCodeData().threads.get(threadId)?.state ?? 'idle');
  const plan = useFolder(folder)?.plan ?? null;
  const sent = useSent(`${threadId}#${number}`);
  const pending = usePendingMerge(threadId);
  // The card here has the next step: the header's git control steps back while it is in front.
  useEffect(() => (active ? showPullInFront(threadId) : undefined), [active, threadId]);

  const load = useCallback((): void => {
    const gen = ++generation.current;
    host
      .call('hosting.pullRequest', { repo: { host: 'github', owner, name }, number })
      .then((next) => {
        if (gen !== generation.current) return;
        setDetail(next);
        setError(null);
        pullRequestRead(next);
      })
      .catch((failure: unknown) => {
        if (gen !== generation.current) return;
        const code = (failure as { code?: unknown } | null)?.code;
        setError(typeof code === 'string' ? code : 'unknown');
      });
  }, [owner, name, number]);

  // Read when the tab comes to the front, and again whenever the watch sees the pull request move.
  const moved = stamp(summary);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `moved` and `connected` are the signals to read again
  useEffect(() => {
    if (active) load();
  }, [active, moved, connected, load]);

  useEffect(() => {
    if (!active) return;
    // The person is looking: the watch looks now instead of at its next turn.
    void host.call('hosting.nudge', { threadId }).catch(() => undefined);
    const offNotice = host.on('hosting.watch', (notice) => {
      if (notice.threadId === threadId) load();
    });
    void host
      .call('ship.watchState', { threadId })
      .then(setWatch)
      .catch(() => undefined);
    const offWatch = host.on('ship.watchChanged', (next) => {
      if (next.threadId === threadId) setWatch(next);
    });
    return () => {
      offNotice();
      offWatch();
    };
  }, [active, threadId, load]);

  const repo = { host: 'github' as const, owner, name };
  const pull: PullRequestSummary | null = detail ?? summary;

  // A commit just pushed shows no checks yet: it is read again once they had time to start.
  const settle = detail === null ? 0 : checksSettleIn(detail, Date.now());
  useEffect(() => {
    if (!active || settle <= 0) return;
    const timer = setTimeout(load, settle + 200);
    return () => clearTimeout(timer);
  }, [active, settle, load]);

  const after = (next: PullRequestSummary | undefined): void => {
    if (next !== undefined) setThreadSummary(threadId, next);
    void host.call('hosting.nudge', { threadId }).catch(() => undefined);
    if (folder !== null) void refresh(folder);
    load();
  };
  const run = (
    kind: Exclude<Busy, null>,
    call: () => Promise<PullRequestSummary | undefined>,
  ): void => {
    setBusy(kind);
    call()
      .then(after)
      .catch((failure: unknown) => {
        toast({ text: hostFailure(failure, s), tone: 'error' });
        load();
      })
      .finally(() => setBusy(null));
  };

  const send = (text: string): boolean => {
    const to = messageTarget(threadId);
    if (to === null) {
      toast({ text: s.couldNot, tone: 'error' });
      return false;
    }
    to.send(text);
    toast({ text: s.sentToAgent, tone: 'ok', id: 'ship.sent' });
    return true;
  };

  /** Hands open work to the agent as one message, with the end of each failed check's log. */
  const hand = async (work: OpenWork): Promise<void> => {
    if (detail === null || busy !== null) return;
    setBusy('fix');
    const logs = new Map<string, string>();
    await Promise.all(
      work.checks.slice(0, 5).map((check) =>
        host
          .call('hosting.checkLog', { repo, checkId: check.id })
          .then((log) => {
            if (log !== null) logs.set(check.id, log.text);
          })
          .catch(() => undefined),
      ),
    );
    setBusy(null);
    if (send(workRequest(detail, work, logs, s))) {
      noteSent(`${threadId}#${number}`, detail.headSha, work);
    }
  };

  if (pull === null) {
    const refused =
      connection?.state === 'notConnected' ||
      error === 'hosting.not_connected' ||
      error === 'hosting.auth_failed';
    return (
      <div className="ship-pr" data-ship="pull-request">
        {refused ? (
          <EmptyState
            icon="git-pull-request"
            line={s.prNotConnected}
            action={
              <Button variant="primary" size={28} onClick={() => setConnect(true)}>
                {s.connectGithub}
              </Button>
            }
          />
        ) : error !== null ? (
          <EmptyState
            icon="circle-alert"
            line={s.prLoadFailed}
            action={
              <Button variant="outline" size={28} onClick={load}>
                {s.retry}
              </Button>
            }
          />
        ) : (
          <div className="ship-loading" aria-busy>
            <Skeleton width="64%" />
            <Skeleton width="38%" />
            <Skeleton width="82%" />
          </div>
        )}
        <ConnectDialog open={connect} onOpenChange={setConnect} onConnected={load} />
      </div>
    );
  }

  const open = pull.state === 'open';
  const self = connection?.state === 'connected' ? connection.account.login : null;
  const step =
    detail === null
      ? null
      : nextOf({
          detail,
          self,
          busy: running,
          sent,
          plan,
          waiting: pending !== null && pending.number === number,
          agent: target !== null,
          now: Date.now(),
        });
  const merge = (): void => {
    if (detail === null) return;
    void askMerge(detail, s, false).then((method) => {
      if (method === null) return;
      run('merge', () =>
        host.call('hosting.mergePullRequest', {
          repo,
          number,
          method,
          expectedHead: detail.headSha,
        }),
      );
    });
  };

  const close = (): void => {
    void confirm({
      title: s.closePrTitle(number),
      body: s.closePrBody,
      confirmLabel: s.closePr,
      danger: true,
    }).then((yes) => {
      if (yes) run('close', () => host.call('hosting.closePullRequest', { repo, number }));
    });
  };

  const modes: readonly (WatchMode | null)[] = [null, 'notify', 'wake', 'off'];
  const modeWord = (mode: WatchMode | null): string =>
    mode === null
      ? s.watchFollow
      : mode === 'wake'
        ? s.watchWake
        : mode === 'off'
          ? s.watchOff
          : s.watchNotify;

  return (
    <div
      className="ship-pr"
      data-ship="pull-request"
      data-state={pull.draft && open ? 'draft' : pull.state}
    >
      <header className="ship-pr-head">
        <div className="ship-pr-title">
          <StateBadge pull={pull} words={s} />
          <h2>
            <span className="ship-pr-number">#{pull.number}</span> {pull.title}
          </h2>
        </div>
        <div className="ship-pr-meta">
          <span className="ship-pr-branches" title={`${pull.baseBranch} ← ${pull.headBranch}`}>
            <span className="ship-branch">{pull.baseBranch}</span>
            <Icon name="arrow-left" size={12} />
            <MiddleTruncate text={pull.headBranch} keep={12} className="ship-branch" />
          </span>
          <span className="ship-grow" />
          {open && watch !== null && (
            <Menu
              align="end"
              trigger={
                <IconButton
                  label={`${s.watch}: ${modeWord(watch.mode === null ? watch.effective : watch.mode)}`}
                  icon={watch.effective === 'off' ? 'bell-off' : 'bell'}
                  size={24}
                  data-ship="watch"
                />
              }
            >
              {modes.map((mode) => (
                <MenuItem
                  key={mode ?? 'follow'}
                  current={watch.mode === mode}
                  onSelect={() =>
                    void host
                      .call('ship.setWatch', { threadId, mode })
                      .then(setWatch)
                      .catch(() => toast({ text: s.couldNot, tone: 'error' }))
                  }
                >
                  {modeWord(mode)}
                </MenuItem>
              ))}
            </Menu>
          )}
          <a
            className="ui-btn ship-out"
            data-variant="quiet"
            data-size="24"
            data-icon-only=""
            href={pull.url}
            target="_blank"
            rel="noreferrer"
            aria-label={s.openOnGithub}
            title={s.openOnGithub}
            data-ship="link-out"
          >
            <Icon name="external-link" size={14} />
          </a>
          <Menu
            align="end"
            trigger={
              <IconButton label={s.moreOnPr} icon="ellipsis" size={24} data-ship="pr-more" />
            }
          >
            <MenuItem
              icon="refresh"
              onSelect={() => {
                void host.call('hosting.nudge', { threadId }).catch(() => undefined);
                load();
              }}
            >
              {s.refresh}
            </MenuItem>
            <MenuItem
              icon="copy"
              onSelect={() =>
                void copyText(pull.url).then((ok) => ok && toast({ text: s.linkCopied }))
              }
            >
              {s.copyLink}
            </MenuItem>
            {open && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon="git-pull-request-closed"
                  tone="danger"
                  disabled={busy !== null}
                  onSelect={close}
                >
                  {s.closePr}
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
      </header>

      <div className="ship-pr-body">
        {open && watch !== null && watch.effective === 'wake' && watch.wakes >= watch.limit && (
          <p className="ship-warnline">
            <Icon name="triangle-alert" size={14} />
            {s.watchLimit(watch.limit)}
          </p>
        )}

        {/* Merged, nothing is left to do here: the badge says it, and the header offers Archive. */}
        {pull.state !== 'merged' &&
          (detail === null || step === null ? (
            <div className="ship-next" aria-busy>
              <Skeleton width="48%" />
            </div>
          ) : (
            <NextCard
              step={step}
              detail={detail}
              words={s}
              busy={busy}
              changes={plan?.facts.changes ?? null}
              onFix={(work) => void hand(work)}
              onReady={() => run('ready', () => host.call('hosting.markReady', { repo, number }))}
              onUpdate={() =>
                run('update', () =>
                  host
                    .call('hosting.updateBranch', { repo, number, expectedHead: detail.headSha })
                    .then(() => {
                      toast({ text: s.branchUpdated, tone: 'ok' });
                      return undefined;
                    }),
                )
              }
              onMerge={merge}
              onWhenPassed={() => mergeWhenPassed(threadId, detail, s)}
              onKeepOpen={() => dropPendingMerge(threadId)}
            />
          ))}

        {detail !== null && (
          <>
            <Checks
              detail={detail}
              words={s}
              onFix={
                open && target !== null ? (check) => void hand({ ...NONE, checks: [check] }) : null
              }
            />
            <Conversation
              detail={detail}
              words={s}
              canWrite={connected}
              onSend={target !== null ? (work) => void hand(work) : null}
              onReply={(commentId, body) =>
                host.call('hosting.reply', { repo, number, commentId, body }).then(load)
              }
              onComment={(body) => host.call('hosting.comment', { repo, number, body }).then(load)}
            />
          </>
        )}
        {detail === null && error !== null && (
          <p className="ship-badline" role="alert">
            <Icon name="circle-alert" size={14} />
            {error === 'hosting.not_connected' || error === 'hosting.auth_failed'
              ? s.prNotConnected
              : s.prLoadFailed}
          </p>
        )}
      </div>
      <ConnectDialog open={connect} onOpenChange={setConnect} onConnected={load} />
    </div>
  );
}

/** One piece of work, handed over by itself. */
const NONE: OpenWork = { checks: [], reviews: [], threads: [], comments: [], conflicts: false };

function StateBadge({
  pull,
  words: s,
}: {
  readonly pull: PullRequestSummary;
  readonly words: ShipWords;
}) {
  if (pull.state === 'merged') {
    return (
      // The color the header's "Merged" has: one state, one color.
      <Badge tone="ok" icon="git-merge">
        {s.prMerged}
      </Badge>
    );
  }
  if (pull.state === 'closed') {
    return (
      <Badge tone="bad" icon="git-pull-request-closed">
        {s.prClosed}
      </Badge>
    );
  }
  if (pull.draft) {
    return (
      <Badge tone="neutral" icon="git-pull-request-draft">
        {s.prDraft}
      </Badge>
    );
  }
  return (
    <Badge tone="ok" icon="git-pull-request">
      {s.prOpen}
    </Badge>
  );
}

// ------------------------------------------------------------------ checks

const CHECK_ICON: Readonly<Record<CheckState, IconName>> = {
  queued: 'circle-dashed',
  running: 'circle-dot',
  passed: 'circle-check',
  failed: 'circle-x',
  cancelled: 'circle-slash',
  skipped: 'circle-slash',
  neutral: 'circle',
};

function checkWord(state: CheckState, s: ShipWords): string {
  switch (state) {
    case 'queued':
      return s.checkQueued;
    case 'running':
      return s.checkRunning;
    case 'passed':
      return s.checkPassed;
    case 'failed':
      return s.checkFailed;
    case 'cancelled':
      return s.checkCancelled;
    case 'skipped':
      return s.checkSkipped;
    default:
      return s.checkNeutral;
  }
}

interface ChecksProps {
  readonly detail: PullRequestDetail;
  readonly words: ShipWords;
  /** Null when there is no coding tool to hand a failure to. */
  readonly onFix: ((check: CheckRun) => void) | null;
}

/** This many checks that passed are listed; more are one line that opens. */
const PASSED_SHOWN = 4;

function Checks({ detail, words: s, onFix }: ChecksProps) {
  const runs = orderChecks(detail.checkRuns);
  const { checks } = detail;
  const [all, setAll] = useState(false);
  const calm = runs.filter((check) => isSettled(check.state));
  const folded = !all && calm.length > PASSED_SHOWN;
  const shown = folded ? runs.filter((check) => !isSettled(check.state)) : runs;
  return (
    <section className="ship-pr-section" data-ship="checks">
      <h3>
        {s.checks}
        {runs.length > 0 && (
          <span className="ship-pr-count">
            {s.checksSummary(checks.passed, checks.failed, checks.pending)}
          </span>
        )}
      </h3>
      {runs.length === 0 ? (
        <p className="ship-pr-none">
          {checksSettleIn(detail, Date.now()) > 0 ? s.nextSettling : s.noChecks}
        </p>
      ) : (
        <ul className="ship-checks">
          {shown.map((check) => (
            <li key={check.id} className="ship-check" data-state={check.state}>
              {check.state === 'running' ? (
                <Spinner size={14} />
              ) : (
                <Icon name={CHECK_ICON[check.state]} size={14} className="ship-check-icon" />
              )}
              <span className="ship-check-name" title={check.name}>
                {check.name}
              </span>
              {/* The offer stands before the state, so every state keeps one column. */}
              {check.state === 'failed' && onFix !== null && (
                <IconButton
                  label={s.fixWithAgent}
                  icon="send"
                  size={24}
                  data-ship="fix"
                  onClick={() => onFix(check)}
                />
              )}
              {/* A check that passed is said by its glyph: the word is for what still needs a look. */}
              <span className={check.state === 'passed' ? 'sr-only' : 'ship-check-state'}>
                {checkWord(check.state, s)}
              </span>
              {check.url !== null && (
                <a
                  className="ui-btn ship-out"
                  data-variant="quiet"
                  data-size="24"
                  data-icon-only=""
                  href={check.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${s.checkPage}: ${check.name}`}
                  title={s.checkPage}
                >
                  <Icon name="external-link" size={14} />
                </a>
              )}
            </li>
          ))}
          {folded && (
            <li className="ship-check" data-state="passed">
              <button type="button" className="ship-more" onClick={() => setAll(true)}>
                <Icon name="chevron-right" size={12} />
                {s.moreChecks(calm.length)}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

// ------------------------------------------------------------ conversation

interface ConversationProps {
  readonly detail: PullRequestDetail;
  readonly words: ShipWords;
  readonly canWrite: boolean;
  /** Null when there is no coding tool to send to. */
  readonly onSend: ((work: OpenWork) => void) | null;
  readonly onReply: (commentId: number, body: string) => Promise<void>;
  readonly onComment: (body: string) => Promise<void>;
}

const openLink = (url: string): void => {
  window.open(url, '_blank', 'noopener,noreferrer');
};

function Body({ text }: { readonly text: string }) {
  return <Prose text={text} className="ship-pr-prose" />;
}

/** Who said it and when, and at the end of the line what can be done with it. */
function Said({
  author,
  at,
  verb,
  children,
}: {
  readonly author: string;
  readonly at: number | null;
  readonly verb?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="ship-said-by">
      <span className="ship-author">{author}</span>
      {verb}
      {at !== null && <RelativeTime date={at} className="ship-when" />}
      {children !== undefined && <span className="ship-said-acts">{children}</span>}
    </div>
  );
}

function SendIcon({
  words: s,
  onSend,
}: {
  readonly words: ShipWords;
  readonly onSend: () => void;
}) {
  return (
    <IconButton
      label={s.sendToAgent}
      icon="send"
      size={24}
      data-ship="send-to-agent"
      onClick={onSend}
    />
  );
}

function Conversation({
  detail,
  words: s,
  canWrite,
  onSend,
  onReply,
  onComment,
}: ConversationProps) {
  const entries = timeline(detail);
  const open = detail.state === 'open';
  return (
    <section className="ship-pr-section" data-ship="conversation">
      <h3>{s.conversation}</h3>
      {entries.length === 0 && <p className="ship-pr-none">{s.noConversation}</p>}
      <ThreadScope onOpenLink={openLink} className="ship-pr-scope">
        <ul className="ship-talk">
          {entries.map((entry) => {
            if (entry.kind === 'review') {
              return (
                <li key={`r${entry.review.id}`} className="ship-talk-item" data-kind="review">
                  <ReviewLine review={entry.review} words={s} onSend={open ? onSend : null} />
                </li>
              );
            }
            if (entry.kind === 'thread') {
              return (
                <li key={`t${entry.thread.id}`} className="ship-talk-item" data-kind="thread">
                  <ThreadBlock
                    thread={entry.thread}
                    words={s}
                    canWrite={canWrite}
                    onSend={open ? onSend : null}
                    onReply={onReply}
                  />
                </li>
              );
            }
            const { comment } = entry;
            return (
              <li key={`c${comment.id}`} className="ship-talk-item" data-kind="comment">
                <Said author={comment.author ?? s.someone} at={comment.createdAt}>
                  {open && onSend !== null ? (
                    <SendIcon words={s} onSend={() => onSend({ ...NONE, comments: [comment] })} />
                  ) : undefined}
                </Said>
                <Body text={comment.body} />
              </li>
            );
          })}
        </ul>
      </ThreadScope>
      {canWrite && open && (
        <Write
          label={s.comment}
          placeholder={s.commentPlaceholder}
          words={s}
          onSubmit={onComment}
          mark="comment"
        />
      )}
    </section>
  );
}

const REVIEW: Readonly<Record<Review['state'], { icon: IconName; tone: string }>> = {
  approved: { icon: 'circle-check', tone: 'ok' },
  changesRequested: { icon: 'circle-alert', tone: 'bad' },
  commented: { icon: 'message-square', tone: 'neutral' },
  dismissed: { icon: 'circle-slash', tone: 'neutral' },
  pending: { icon: 'circle-dashed', tone: 'neutral' },
};

function ReviewLine({
  review,
  words: s,
  onSend,
}: {
  readonly review: Review;
  readonly words: ShipWords;
  readonly onSend: ((work: OpenWork) => void) | null;
}) {
  const author = review.author ?? s.someone;
  const look = REVIEW[review.state];
  const verb =
    review.state === 'approved'
      ? s.reviewApproved
      : review.state === 'changesRequested'
        ? s.reviewChanges
        : review.state === 'dismissed'
          ? s.reviewDismissed
          : s.reviewCommented;
  const body = review.body.trim();
  const actionable =
    body !== '' && (review.state === 'changesRequested' || review.state === 'commented');
  return (
    <>
      <Said
        author={author}
        at={review.submittedAt}
        verb={
          <span className="ship-review" data-tone={look.tone}>
            <Icon name={look.icon} size={14} />
            {verb}
          </span>
        }
      >
        {actionable && onSend !== null ? (
          <SendIcon words={s} onSend={() => onSend({ ...NONE, reviews: [review] })} />
        ) : undefined}
      </Said>
      {body !== '' && <Body text={body} />}
    </>
  );
}

function ThreadBlock({
  thread,
  words: s,
  canWrite,
  onSend,
  onReply,
}: {
  readonly thread: ReviewThread;
  readonly words: ShipWords;
  readonly canWrite: boolean;
  readonly onSend: ((work: OpenWork) => void) | null;
  readonly onReply: (commentId: number, body: string) => Promise<void>;
}) {
  const [replying, setReplying] = useState(false);
  const where = thread.line === null ? thread.path : `${thread.path}:${thread.line}`;
  return (
    <>
      <div className="ship-thread-where">
        <Icon name="file-diff" size={14} />
        <MiddleTruncate text={where} keep={18} />
        {thread.outdated && <Badge>{s.outdated}</Badge>}
        <span className="ship-said-acts">
          {canWrite && !replying && (
            <IconButton
              label={s.reply}
              icon="reply"
              size={24}
              data-ship="reply"
              onClick={() => setReplying(true)}
            />
          )}
          {onSend !== null && thread.comments.length > 0 && (
            <SendIcon words={s} onSend={() => onSend({ ...NONE, threads: [thread] })} />
          )}
        </span>
      </div>
      <ul className="ship-thread">
        {thread.comments.map((comment) => (
          <li key={comment.id}>
            <Said author={comment.author ?? s.someone} at={comment.createdAt} />
            <Body text={comment.body} />
          </li>
        ))}
      </ul>
      {replying && (
        <Write
          label={s.reply}
          placeholder={s.replyPlaceholder}
          words={s}
          autoFocus
          onCancel={() => setReplying(false)}
          onSubmit={(body) => onReply(thread.id, body).then(() => setReplying(false))}
          mark="reply"
        />
      )}
    </>
  );
}

interface WriteProps {
  readonly label: string;
  readonly placeholder: string;
  readonly words: ShipWords;
  readonly autoFocus?: boolean;
  readonly mark: string;
  readonly onSubmit: (body: string) => Promise<void>;
  readonly onCancel?: () => void;
}

/** A field for a comment or a reply. Ctrl+Enter sends; the text stays when sending fails. */
function Write({ label, placeholder, words: s, autoFocus, mark, onSubmit, onCancel }: WriteProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);
  const submit = (): void => {
    const body = text.trim();
    if (body === '' || sending) return;
    setSending(true);
    onSubmit(body)
      .then(() => setText(''))
      .catch((failure: unknown) =>
        toast({ text: `${s.commentFailed}. ${hostFailure(failure, s)}`, tone: 'error' }),
      )
      .finally(() => setSending(false));
  };
  return (
    <div className="ship-write" data-ship={`write-${mark}`}>
      <Textarea
        ref={field}
        maxHeight="180px"
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit();
          } else if (event.key === 'Escape' && onCancel !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      {/* Nothing to send is no button to send it: the field stands alone until it holds words. */}
      <span className="ship-write-actions" hidden={onCancel === undefined && text.trim() === ''}>
        {onCancel !== undefined && (
          <Button variant="quiet" size={28} onClick={onCancel}>
            {s.cancel}
          </Button>
        )}
        <Button
          variant="outline"
          size={28}
          loading={sending}
          disabled={text.trim() === ''}
          data-ship={`send-${mark}`}
          onClick={submit}
        >
          {label}
        </Button>
      </span>
    </div>
  );
}
