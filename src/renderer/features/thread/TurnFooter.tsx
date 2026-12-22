import { memo } from 'react';
import type { TurnSummary } from '../../../shared/sessions';
import { modelLabel, withoutFinalPeriod } from '../../../shared/wording';
import { useStrings } from '../../lib/i18n';
import { CopyButton } from '../../ui/CopyButton';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { StateMark } from '../../ui/StateMark';
import { Tooltip } from '../../ui/Tooltip';
import { TurnChecks } from '../code/checks/TurnChecks';
import { FooterPreview } from '../code/preview/FooterPreview';
import { useThread } from './context';
import { formatDuration, MINUS } from './format';
import { threadStrings } from './strings';

export interface TurnFooterProps {
  readonly summary: TurnSummary;
  /** The turn the footer closes: what the callbacks are told. */
  readonly turnId: string | null;
  /** The text of the answer, for "copy answer". Without it there is no copy. */
  readonly answer?: () => string;
  /** Why the turn stopped, when something said so. */
  readonly reason?: string | null;
  /** It ended by itself, but not all it tried went through: the mark does not say it did. */
  readonly partly?: boolean;
  /** The newest turn keeps its actions in view; older ones show them on hover. */
  readonly latest?: boolean;
  /** The turn ended just now, on screen: its mark is drawn once, then rests. */
  readonly landing?: boolean;
}

/**
 * The line that closes a turn: how long it took, the model, what changed.
 * A turn that failed or was interrupted says so, with the reason and a retry.
 */
export const TurnFooter = memo(function TurnFooter({
  summary,
  turnId,
  answer,
  reason = null,
  partly = false,
  latest = false,
  landing = false,
}: TurnFooterProps) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  const failed = summary.status === 'failed';
  const stopped = summary.status !== 'completed';
  const status = failed ? s.turnFailed : s.turnInterrupted;
  // A reason that only repeats the status ("Stopped") is not said twice.
  const said = withoutFinalPeriod((reason ?? summary.error ?? '').trim());
  const why = said.toLowerCase() === status.toLowerCase() ? '' : said;
  const openChanges = actions.onOpenChanges;
  const retry = actions.onRetry;
  const fork = turnId !== null && actions.canFork?.(turnId) === false ? undefined : actions.onFork;
  const files = summary.filesChanged > 0 && (
    <>
      {s.files(summary.filesChanged)}
      {summary.added > 0 && <span className="th-add">+{summary.added}</span>}
      {summary.removed > 0 && (
        <span className="th-del">
          {MINUS}
          {summary.removed}
        </span>
      )}
    </>
  );
  // What went wrong is read on its own line, in the reading size; the footer keeps the facts.
  const told = stopped && why !== '';
  const parts = [
    stopped && !told && (
      <span key="status" data-status="">
        {status}
      </span>
    ),
    // A turn's time is said here, and only here, whatever its length.
    summary.durationMs > 0 && (
      <span key="time">{formatDuration(Math.max(100, summary.durationMs))}</span>
    ),
    summary.model !== null && summary.model !== '' && (
      <span key="model">{modelLabel(summary.model, summary.modelName)}</span>
    ),
    files !== false &&
      (openChanges !== undefined && turnId !== null ? (
        <Tooltip key="files" label={s.openTurnChanges} side="top">
          <button type="button" onClick={() => openChanges(turnId)}>
            {files}
          </button>
        </Tooltip>
      ) : (
        <span key="files" data-files="">
          {files}
        </span>
      )),
  ].filter((part) => part !== false);

  // How the turn ended, in the slot its working sign stood in: what was light is now a mark.
  // Failed and stopped are written beside theirs; a dash is explained under the pointer.
  const dash = partly && !stopped;
  const state = failed ? 'failed' : stopped ? 'stopped' : dash ? 'partly' : 'done';
  const drawn = (
    <span className="th-row-lead th-ended">
      <StateMark
        state={state}
        size={14}
        landing={landing}
        {...(dash ? { label: s.turnPartly } : {})}
      />
    </span>
  );
  const mark = dash ? (
    // Beside the column, where nothing is written: over it stand the last words of the answer.
    <Tooltip label={s.turnPartly} side="left">
      {drawn}
    </Tooltip>
  ) : (
    drawn
  );
  const footer = (
    <div
      className="th-footer"
      data-tone={failed ? 'bad' : undefined}
      data-latest={latest ? '' : undefined}
      data-told={told ? '' : undefined}
    >
      {!told && mark}
      <div className="th-footer-text">
        {parts.map((part, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one footer are a fixed list
          <span key={index} className="th-footer-part">
            <i aria-hidden="true">·</i>
            {part}
          </span>
        ))}
        <TurnChecks turnId={turnId} latest={latest} />
        <FooterPreview turnId={turnId} latest={latest} />
        {/* Only the last turn offers a retry: the thread has moved on past an older one. */}
        {stopped && latest && retry !== undefined && turnId !== null && (
          <button type="button" className="th-footer-retry" onClick={() => retry(turnId)}>
            <Icon name="rotate-ccw" size={12} />
            {s.retry}
          </button>
        )}
      </div>
      {(answer !== undefined || (fork !== undefined && turnId !== null)) && (
        <div className="th-footer-tools">
          {answer !== undefined && (
            <CopyButton text={answer} label={s.copyAnswer} size={24} tooltipSide="top" />
          )}
          {fork !== undefined && turnId !== null && (
            <IconButton
              label={s.forkHere}
              icon="git-fork"
              size={24}
              tooltipSide="top"
              onClick={() => fork(turnId)}
            />
          )}
        </div>
      )}
    </div>
  );
  if (!told) return footer;
  return (
    <div className="th-footer-stack">
      <p className="th-footer-error" data-tone={failed ? 'bad' : undefined}>
        {mark}
        <span className="th-footer-error-text">
          <span data-status="">{status}</span>
          <span data-reason="">{why}</span>
        </span>
      </p>
      {footer}
    </div>
  );
});
