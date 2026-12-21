/**
 * A turn's checks in detail: each by the script's own name, how long it took, and the end of
 * what it printed with its colours. Failed ones open; the rest open on a press.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type CheckResult,
  type CheckStatus,
  isBad,
  type TurnChecks,
} from '../../../../shared/checks';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { CopyButton } from '../../../ui/CopyButton';
import { Dialog } from '../../../ui/Dialog';
import { Icon } from '../../../ui/Icon';
import { Spinner } from '../../../ui/Spinner';
import { stripAnsi, tailLines } from '../../thread/ansi';
import { AnsiText } from '../../thread/Detail';
import { formatDuration } from '../../thread/format';
import { report } from './report';
import { checksStrings } from './strings';

/** Lines of a check's output drawn: its end. */
const TAIL = 200;
/** While a check runs and its detail is open, what it printed is read again this often. */
const LIVE_MS = 2000;

export const runChecks = (threadId: string, turnId: string, which: 'tests' | 'again') =>
  host.call('checks.run', { threadId, turnId, which });

export const sendChecks = (threadId: string, turnId: string) =>
  host.call('checks.send', { threadId, turnId });

type Words = (typeof checksStrings)['en'];

function statusWord(status: CheckStatus, s: Words): string {
  switch (status) {
    case 'passed':
      return s.statusPassed;
    case 'failed':
      return s.statusFailed;
    case 'slow':
      return s.statusSlow;
    case 'stopped':
      return s.statusStopped;
    case 'waiting':
      return s.statusWaiting;
    case 'running':
      return s.statusRunning;
  }
}

function Glyph({ status }: { readonly status: CheckStatus }) {
  if (status === 'running') return <Spinner size={14} />;
  const name =
    status === 'passed'
      ? 'check'
      : status === 'failed'
        ? 'circle-x'
        : status === 'slow'
          ? 'hourglass'
          : status === 'stopped'
            ? 'circle-slash'
            : 'circle-dashed';
  return <Icon name={name} size={14} />;
}

function CheckRow({ result, output }: { readonly result: CheckResult; readonly output: string }) {
  const s = useStrings(checksStrings);
  const [open, setOpen] = useState(isBad(result.status));
  const tail = useMemo(() => tailLines(output, TAIL), [output]);
  const scroller = useRef<HTMLDivElement>(null);
  // The end of the output is what matters: it opens there, and stays there as more arrives.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new text is what moves it to the end
  useLayoutEffect(() => {
    const element = scroller.current;
    if (open && element !== null) element.scrollTop = element.scrollHeight;
  }, [open, tail.text]);
  const meta = [
    result.status === 'passed' ? null : statusWord(result.status, s),
    result.ms === null ? null : formatDuration(Math.max(100, result.ms)),
    result.exitCode !== null && result.exitCode !== 0 ? s.exitCode(result.exitCode) : null,
  ].filter((part): part is string => part !== null);
  const empty = output.trim() === '';
  return (
    <div className="checks-row" data-status={result.status}>
      <button
        type="button"
        className="checks-row-head"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        <Glyph status={result.status} />
        <span className="checks-row-name">{result.name}</span>
        <span className="checks-row-meta">{meta.join(' · ')}</span>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} />
      </button>
      {open && (
        <div className="th-well checks-well">
          <div className="th-well-command">
            <div className="th-command">{result.command}</div>
          </div>
          {!(empty && (result.status === 'running' || result.status === 'waiting')) && (
            <div ref={scroller} className="th-well-scroll">
              {tail.hidden > 0 && (
                <div className="th-well-note">
                  <span>{s.earlierLines(tail.hidden)}</span>
                </div>
              )}
              {empty ? (
                <span className="ansi-dim">{s.noOutput}</span>
              ) : (
                <AnsiText text={tail.text} />
              )}
            </div>
          )}
          {!empty && (
            <div className="th-well-tools">
              <CopyButton
                text={() => stripAnsi(output)}
                label={s.copyOutput}
                size={24}
                tooltipSide="top"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface ChecksDialogProps {
  readonly threadId: string;
  readonly checks: TurnChecks;
  readonly onClose: () => void;
}

export function ChecksDialog({ threadId, checks, onClose }: ChecksDialogProps) {
  const s = useStrings(checksStrings);
  const { turnId } = checks;
  const [output, setOutput] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState<'send' | 'run' | 'stop' | null>(null);
  const running = checks.state === 'running';
  const version = `${checks.state}:${checks.results.map((result) => result.status).join(',')}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what the host changed
  useEffect(() => {
    let live = true;
    const read = (): void => {
      host.call('checks.output', { threadId, turnId }).then((next) => {
        if (live) setOutput(next);
      }, report);
    };
    read();
    const timer = running ? setInterval(read, LIVE_MS) : undefined;
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [threadId, turnId, version, running]);

  const act = (what: 'send' | 'run' | 'stop', work: () => Promise<unknown>): void => {
    setBusy(what);
    work()
      .catch(report)
      .finally(() => setBusy(null));
  };
  const bad = checks.results.some((result) => isBad(result.status));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={s.checks}
      size="md"
      className="checks-dialog"
      actions={
        <>
          <Button size={32} onClick={onClose}>
            {s.close}
          </Button>
          {running ? (
            <Button
              size={32}
              variant="outline"
              icon="square"
              loading={busy === 'stop'}
              onClick={() => act('stop', () => host.call('checks.stop', { threadId }))}
            >
              {s.stop}
            </Button>
          ) : (
            <>
              {checks.results.length > 0 && (
                <Button
                  size={32}
                  variant="outline"
                  icon="rotate-ccw"
                  loading={busy === 'run'}
                  onClick={() => act('run', () => runChecks(threadId, turnId, 'again'))}
                >
                  {s.runAgain}
                </Button>
              )}
              {checks.testsLeft > 0 && (
                <Button
                  size={32}
                  variant="outline"
                  icon="flask"
                  loading={busy === 'run'}
                  onClick={() => act('run', () => runChecks(threadId, turnId, 'tests'))}
                >
                  {s.runTests}
                </Button>
              )}
              {bad && checks.sentAt === null && (
                <Button
                  size={32}
                  variant="primary"
                  icon="send"
                  loading={busy === 'send'}
                  onClick={() =>
                    act('send', async () => {
                      await sendChecks(threadId, turnId);
                      onClose();
                    })
                  }
                >
                  {s.sendToAgent}
                </Button>
              )}
            </>
          )}
        </>
      }
    >
      <div className="checks-list">
        {checks.results.map((result) => (
          <CheckRow key={result.id} result={result} output={output[result.id] ?? ''} />
        ))}
      </div>
    </Dialog>
  );
}
