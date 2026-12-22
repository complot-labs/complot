import type { ReactNode } from 'react';
import type { ChangeTotals } from '../../../../shared/git';
import type { PullRequestDetail } from '../../../../shared/hosting';
import { Button, Icon, type IconName, Spinner } from '../../../ui';
import { Counts } from '../Counts';
import { runPrimary } from '../primary';
import type { ShipWords } from '../strings';
import { blockedWord } from './model';
import { fixLabel, type NextStep, type OpenWork, workSaid } from './next';
import type { Busy } from './PullRequestPanel';

export interface NextCardProps {
  readonly step: NextStep;
  readonly detail: PullRequestDetail;
  readonly words: ShipWords;
  readonly busy: Busy;
  /** What the thread's folder holds uncommitted. */
  readonly changes: ChangeTotals | null;
  readonly onFix: (work: OpenWork) => void;
  readonly onAskAgain: (who: readonly string[]) => void;
  readonly onReady: () => void;
  readonly onUpdate: () => void;
  readonly onMerge: () => void;
  readonly onWhenPassed: () => Promise<void>;
  readonly onKeepOpen: () => Promise<void>;
  /** What stands under the step, inside the card. */
  readonly foot?: ReactNode;
}

interface Look {
  /** A glyph, or null for the spinner of something that runs. */
  readonly glyph: IconName | null;
  readonly tone?: 'ok' | 'bad' | 'warn' | 'busy';
  readonly title: string;
  /** What the title counts or names, on one line under it. */
  readonly detail?: ReactNode;
  readonly action?: ReactNode;
}

/** Who approved it, for the line under "Ready to merge". */
function approvers(detail: PullRequestDetail, s: ShipWords): string | null {
  const names = new Set<string>();
  for (const review of detail.reviews) {
    if (review.state === 'approved') names.add(review.author ?? s.someone);
  }
  return names.size === 0 ? null : s.approvedBy([...names].join(', '));
}

/**
 * Where the pull request stands and the one button that moves it on. The
 * button is always the next step; when that step is someone else's, it is the
 * way to where it can be taken.
 */
export function NextCard(props: NextCardProps) {
  const { step, detail, words: s } = props;
  if (step.kind === 'none') return null;
  const look = lookOf(step, props);
  return (
    <section
      className="ship-next"
      data-ship="pr-next"
      data-step={step.kind}
      data-tone={look.tone}
      aria-label={look.title}
    >
      <div className="ship-next-main">
        <span className="ship-next-glyph">
          {look.glyph === null ? <Spinner size={16} /> : <Icon name={look.glyph} size={16} />}
        </span>
        <div className="ship-next-text">
          <p className="ship-next-title" data-ship="merge-state">
            {look.title}
          </p>
          {look.detail !== undefined && look.detail !== null && look.detail !== '' && (
            <p className="ship-next-detail">{look.detail}</p>
          )}
        </div>
        {look.action !== undefined && (
          <div className="ship-next-acts" key={`${step.kind}:${detail.headSha}`}>
            {look.action}
          </div>
        )}
      </div>
      {props.foot}
    </section>
  );

  function lookOf(next: Exclude<NextStep, { kind: 'none' }>, p: NextCardProps): Look {
    const { checks } = detail;
    const waits = p.busy !== null;
    const allPassed = checks.total > 0 && checks.passed === checks.total;
    const progress = allPassed
      ? s.allPassed(checks.total)
      : checks.total > 0
        ? s.checksOf(checks.passed, checks.total)
        : undefined;
    const github = (
      <Button
        variant="outline"
        icon="external-link"
        data-ship="next-elsewhere"
        onClick={() => window.open(detail.url, '_blank', 'noopener,noreferrer')}
      >
        {s.openOnGithub}
      </Button>
    );
    const fix = (work: OpenWork, primary: boolean, again: boolean) => (
      <Button
        variant={primary ? 'primary' : 'outline'}
        icon="send"
        loading={p.busy === 'fix'}
        disabled={waits && p.busy !== 'fix'}
        data-ship="fix-all"
        onClick={() => p.onFix(work)}
      >
        {fixLabel(work, again, s)}
      </Button>
    );
    switch (next.kind) {
      case 'ship':
        return {
          glyph: 'arrow-up',
          title: s.nextNotPushed,
          detail:
            p.changes !== null && p.changes.added + p.changes.removed > 0 ? (
              <Counts added={p.changes.added} removed={p.changes.removed} />
            ) : undefined,
          action: (
            <Button
              variant="primary"
              icon="arrow-up"
              data-ship="next-ship"
              onClick={() => runPrimary()}
            >
              {s[next.action]}
            </Button>
          ),
        };
      case 'working':
        return { glyph: null, tone: 'busy', title: s.nextWorking };
      case 'fix': {
        const { work } = next;
        return {
          ...(work.conflicts
            ? { glyph: 'triangle-alert', tone: 'warn', title: s.nextConflicts(detail.baseBranch) }
            : work.checks.length > 0
              ? { glyph: 'circle-x', tone: 'bad', title: s.nextChecksFailed(work.checks.length) }
              : { glyph: 'circle-alert', tone: 'bad', title: s.blockedChangesRequested }),
          detail: workSaid(work, s),
          action: fix(work, !next.again, next.again),
        };
      }
      case 'ready':
        return {
          glyph: 'git-pull-request-draft',
          title: s.blockedDraft,
          detail: progress,
          action: (
            <Button
              variant="primary"
              loading={p.busy === 'ready'}
              disabled={waits}
              data-ship="ready"
              onClick={p.onReady}
            >
              {s.readyForReview}
            </Button>
          ),
        };
      case 'update':
        return {
          glyph: 'arrow-down',
          title: s.nextBehind(detail.baseBranch),
          detail: progress,
          action: (
            <Button
              variant="primary"
              icon="refresh"
              loading={p.busy === 'update'}
              disabled={waits && p.busy !== 'update'}
              data-ship="update-branch"
              onClick={p.onUpdate}
            >
              {s.updateBranch}
            </Button>
          ),
        };
      case 'whenPassed':
        return {
          glyph: null,
          tone: 'busy',
          title: s.nextChecksRunning,
          detail: progress,
          action: (
            <Button
              variant="primary"
              icon="git-merge"
              disabled={waits}
              data-ship="merge-when-passed"
              onClick={p.onWhenPassed}
            >
              {s.mergeWhenPassed}
            </Button>
          ),
        };
      case 'waiting':
        return {
          glyph: null,
          tone: 'busy',
          title: s.nextWaiting,
          detail: progress,
          action: (
            <Button variant="outline" data-ship="keep-open" onClick={p.onKeepOpen}>
              {s.keepOpen}
            </Button>
          ),
        };
      case 'settling':
        return {
          glyph: null,
          tone: 'busy',
          title: detail.blockedReason === 'unknown' ? s.blockedUnknown : s.nextSettling,
        };
      case 'merge':
        return {
          glyph: 'circle-check',
          tone: 'ok',
          title: s.nextReady,
          detail: [allPassed ? s.allPassed(checks.total) : null, approvers(detail, s)]
            .filter((part) => part !== null)
            .join(' · '),
          action: (
            <>
              {next.work !== null && fix(next.work, false, false)}
              <Button
                variant="primary"
                icon="git-merge"
                loading={p.busy === 'merge'}
                disabled={waits && p.busy !== 'merge'}
                data-ship="merge"
                onClick={p.onMerge}
              >
                {s.merge}
              </Button>
            </>
          ),
        };
      case 'askAgain':
        return {
          glyph: 'message-square',
          title: s.nextAnswered,
          detail: s.askedChanges(next.who.join(', ')),
          action: (
            <Button
              variant="primary"
              loading={p.busy === 'ask'}
              disabled={waits}
              data-ship="ask-again"
              onClick={() => p.onAskAgain(next.who)}
            >
              {s.askAgain}
            </Button>
          ),
        };
      case 'closed':
        return { glyph: 'git-pull-request-closed', title: s.closedLine, action: github };
      default:
        return {
          glyph: 'circle-dot',
          title:
            next.who.length > 0
              ? s.waitingFor(next.who.join(', '))
              : blockedWord(detail.blockedReason ?? 'blocked', s),
          detail: progress,
          action: github,
        };
    }
  }
}
