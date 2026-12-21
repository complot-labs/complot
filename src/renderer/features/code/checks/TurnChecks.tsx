/**
 * The project's own checks on a turn's footer: quiet while they pass, plain and strong when one
 * fails, with the count; "Checking" while they run. Pressing it opens the detail; one more
 * press beside a failure sends it to the thread's agent. A turn with no checks shows nothing.
 *
 * Placed by one line in `features/thread/TurnFooter.tsx`. It reads the thread on screen from the
 * Code section's seam: anywhere else (the Agents section) no turn has checks and nothing shows.
 */
import './checks.css';
import { memo, type ReactNode, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { Spinner } from '../../../ui/Spinner';
import { Tooltip } from '../../../ui/Tooltip';
import { useActiveThread } from '../workbench';
import { ChecksDialog, runChecks, sendChecks } from './ChecksDialog';
import { checksLine } from './model';
import { report } from './report';
import { useTurnChecks } from './store';
import { checksStrings } from './strings';

export interface TurnChecksProps {
  readonly turnId: string | null;
  /** The newest turn: the only one that offers tests when nothing ran by itself. */
  readonly latest: boolean;
}

export const TurnChecks = memo(function TurnChecks({ turnId, latest }: TurnChecksProps) {
  const s = useStrings(checksStrings);
  const threadId = useActiveThread()?.threadId ?? null;
  const checks = useTurnChecks(threadId, turnId);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (threadId === null || turnId === null || checks === null) return null;
  const line = checksLine(checks, latest);

  const act = (work: Promise<unknown>): void => {
    setBusy(true);
    work.catch(report).finally(() => setBusy(false));
  };
  const dialog = open && (
    <ChecksDialog threadId={threadId} checks={checks} onClose={() => setOpen(false)} />
  );
  const opener = (content: ReactNode, tone?: 'bad') => (
    <span className="th-footer-part">
      <i aria-hidden="true">·</i>
      <Tooltip label={s.openChecks} side="top">
        <button
          type="button"
          className="checks-piece"
          data-tone={tone}
          onClick={() => setOpen(true)}
        >
          {content}
        </button>
      </Tooltip>
    </span>
  );

  switch (line.kind) {
    case 'none':
      return dialog || null;
    case 'running':
      return (
        <>
          {opener(
            <>
              <Spinner size={12} />
              {s.checking}
            </>,
          )}
          {dialog}
        </>
      );
    case 'passed':
      return (
        <>
          {opener(
            <>
              <Icon name="check" size={12} />
              {s.passed}
            </>,
          )}
          {dialog}
        </>
      );
    case 'tests':
      return (
        <>
          <button
            type="button"
            className="th-footer-retry"
            disabled={busy}
            onClick={() => act(runChecks(threadId, turnId, 'tests'))}
          >
            {busy ? <Spinner size={12} /> : <Icon name="flask" size={12} />}
            {s.runTests}
          </button>
          {dialog}
        </>
      );
    case 'failed':
    case 'slow':
      return (
        <>
          {opener(
            <>
              <Icon name={line.kind === 'failed' ? 'circle-x' : 'hourglass'} size={12} />
              {line.kind === 'failed' ? s.failed(line.count) : s.slow(line.count)}
            </>,
            'bad',
          )}
          {line.sent ? (
            <span className="th-footer-part">
              <i aria-hidden="true">·</i>
              <span>{s.sent}</span>
            </span>
          ) : (
            <button
              type="button"
              className="th-footer-retry"
              disabled={busy}
              onClick={() => act(sendChecks(threadId, turnId))}
            >
              {busy ? <Spinner size={12} /> : <Icon name="send" size={12} />}
              {s.sendToAgent}
            </button>
          )}
          {dialog}
        </>
      );
  }
});
