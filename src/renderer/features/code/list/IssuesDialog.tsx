import './list.css';
import { useEffect, useMemo, useState } from 'react';
import { matchesIn } from '../../../../shared/find';
import { type Issue, MAX_TASKS } from '../../../../shared/work';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { Dialog } from '../../../ui/Dialog';
import { SearchField } from '../../../ui/SearchField';
import { Spinner } from '../../../ui/Spinner';
import { toast } from '../../../ui/Toast';
import { ConnectDialog } from '../../ship/ConnectDialog';
import { hostFailure, signedOut } from '../../ship/pr/model';
import { shipStrings } from '../../ship/strings';
import { Together } from './ListRow';
import { closeIssues, type IssuesAsked, startIssues, useIssuesAsked } from './store';
import { listStrings } from './strings';

/** The project's open issues, ticked as a list: one thread each. */
export function IssuesDialog() {
  const asked = useIssuesAsked();
  return asked === null ? null : <Issues key={asked.projectId} asked={asked} />;
}

type Reading =
  | { readonly kind: 'reading' }
  /** `connect`: nobody is signed in to GitHub here, which is what there is to do about it. */
  | { readonly kind: 'failed'; readonly why: string; readonly connect: boolean }
  | { readonly kind: 'read'; readonly issues: readonly Issue[] };

/** Above this many, there is a field to find one. */
const FIND_ABOVE = 8;

function Issues({ asked }: { readonly asked: IssuesAsked }) {
  const s = useStrings(listStrings);
  const ship = useStrings(shipStrings);
  const [reading, setReading] = useState<Reading>({ kind: 'reading' });
  const [round, setRound] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const readAgain = (): void => setRound((n) => n + 1);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [query, setQuery] = useState('');

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round is what reads again
  useEffect(() => {
    let live = true;
    setReading({ kind: 'reading' });
    host.call('work.issues', { projectId: asked.projectId }, { timeoutMs: 30_000 }).then(
      (issues) => {
        if (live) setReading({ kind: 'read', issues });
      },
      (error: unknown) => {
        if (live) {
          setReading({ kind: 'failed', why: hostFailure(error, ship), connect: signedOut(error) });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [asked.projectId, round]);

  const issues = reading.kind === 'read' ? reading.issues : [];
  const shown = useMemo(
    () =>
      query.trim() === ''
        ? issues
        : issues.filter(
            (issue) =>
              matchesIn(
                `#${issue.number} ${issue.title} ${issue.labels.join(' ')}`,
                query.trim(),
                1,
              ).length > 0,
          ),
    [issues, query],
  );
  const tick = (number: number, on: boolean): void =>
    setTicked((before) => {
      const next = new Set(before);
      if (on) next.add(number);
      else next.delete(number);
      return next;
    });
  const chosen = issues.filter((issue) => ticked.has(issue.number));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeIssues();
      }}
      title={s.issuesTitle(asked.project)}
      size="md"
      actions={
        <>
          {chosen.length > 1 && (
            <span className="code-issues-together">
              <Together />
            </span>
          )}
          <Button size={36} onClick={closeIssues}>
            {s.cancel}
          </Button>
          {reading.kind === 'failed' ? (
            reading.connect ? (
              <Button
                size={36}
                variant="primary"
                data-issues="connect"
                onClick={() => setConnecting(true)}
              >
                {ship.connectGithub}
              </Button>
            ) : (
              <Button size={36} variant="primary" onClick={readAgain}>
                {s.tryAgain}
              </Button>
            )
          ) : (
            <Button
              size={36}
              variant="primary"
              disabled={chosen.length === 0}
              onClick={() =>
                startIssues(chosen, asked.controls).then(closeIssues, (error: unknown) =>
                  toast({
                    text: s.startFailed(error instanceof Error ? error.message : String(error)),
                    tone: 'error',
                  }),
                )
              }
            >
              {chosen.length === 0 ? s.startThreads : s.start(chosen.length)}
            </Button>
          )}
        </>
      }
    >
      {issues.length > FIND_ABOVE && (
        <SearchField
          placeholder={s.findIssue}
          aria-label={s.findIssue}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {reading.kind === 'reading' && (
        <div className="code-earlier-wait">
          <Spinner size={16} />
        </div>
      )}
      {reading.kind === 'failed' && <p className="code-earlier-none">{reading.why}</p>}
      {reading.kind === 'read' && shown.length === 0 && (
        <p className="code-earlier-none">{issues.length === 0 ? s.noIssues : s.noneMatch}</p>
      )}
      <ConnectDialog open={connecting} onOpenChange={setConnecting} onConnected={readAgain} />
      {shown.length > 0 && (
        <ul className="code-issues">
          {shown.map((issue) => {
            const on = ticked.has(issue.number);
            return (
              <li key={issue.number}>
                <Checkbox
                  checked={on}
                  disabled={!on && ticked.size >= MAX_TASKS}
                  onCheckedChange={(next) => tick(issue.number, next)}
                  className="code-issue"
                >
                  <span className="code-issue-number">#{issue.number}</span>
                  <span className="code-issue-title">{issue.title}</span>
                </Checkbox>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
