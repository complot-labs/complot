import './compare.css';
import { type MouseEvent, memo } from 'react';
import type { ThreadWorkspace } from '../../../../shared/code';
import type { RunGroup } from '../../../../shared/code-groups';
import type { ProviderStatus, Thread } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { Row } from '../../../ui/Row';
import { WorkingIndicator } from '../../motif/indicator/WorkingIndicator';
import { codeStrings } from '../strings';
import { groupTitle, isBusy, type RunState, runState } from './model';
import { useRunModelNames } from './names';
import { openGroup } from './store';
import { compareStrings } from './strings';

export interface GroupBlockProps {
  readonly group: RunGroup;
  /** The runs' threads the list shows, in the order they were chosen. */
  readonly threads: readonly Thread[];
  readonly allThreads: ReadonlyMap<string, Thread>;
  readonly workspaces: ReadonlyMap<string, ThreadWorkspace>;
  readonly providers: readonly ProviderStatus[];
  /** The group's compare screen is the one on screen. */
  readonly open: boolean;
  readonly openThreadId: string | null;
  readonly onPick: (threadId: string, event: MouseEvent) => void;
}

/** The 12 px state of one run, in the glyphs a thread row uses. */
export function RunGlyph({ state }: { readonly state: RunState }) {
  const s = useStrings(compareStrings);
  if (isBusy(state) && state !== 'needs') return <WorkingIndicator size={12} label={s.working} />;
  if (state === 'needs') {
    return <span className="code-dot" data-tone="warn" role="img" aria-label={s.needsYou} />;
  }
  if (state === 'failed' || state === 'notStarted') {
    return (
      <span
        className="code-dot"
        data-tone="bad"
        role="img"
        aria-label={state === 'failed' ? s.failed : s.notStarted}
      />
    );
  }
  if (state === 'done') {
    return (
      <span className="code-run-done" role="img" aria-label={s.done}>
        <Icon name="check" size={12} />
      </span>
    );
  }
  return null;
}

/**
 * One request on several tools, in its project's list: the request's row
 * opens the compare screen; under it one line per run, its tool's mark, its
 * model and its state, which opens that run's thread.
 */
export const GroupBlock = memo(function GroupBlock({
  group,
  threads,
  allThreads,
  workspaces,
  providers,
  open,
  openThreadId,
  onPick,
}: GroupBlockProps) {
  const s = useStrings(compareStrings);
  const c = useStrings(codeStrings);
  const title = groupTitle(group, allThreads, c.newThread);
  const listed = new Set(threads.map((thread) => thread.id));
  const models = useRunModelNames(group.runs, allThreads, providers);
  const name = (providerId: string): string =>
    providers.find((provider) => provider.id === providerId)?.name ?? providerId;
  return (
    <div className="code-run-group" data-group={group.id}>
      <div className="code-row">
        <Row
          leading={<Icon name="git-compare" size={12} />}
          title={title}
          trailing={<span className="code-row-meta">{s.runs(group.runs.length)}</span>}
          selected={open}
          onClick={() => openGroup(group.id)}
        />
      </div>
      {group.runs.map((run) => {
        if (run.threadId !== null && !listed.has(run.threadId)) return null;
        const thread = run.threadId === null ? undefined : allThreads.get(run.threadId);
        const state = runState(
          run,
          thread,
          run.threadId === null ? undefined : workspaces.get(run.threadId),
        );
        const label = models.get(run.id) ?? name(run.providerId);
        return (
          <div key={run.id} className="code-row code-run-row" data-run={run.id}>
            <Row
              leading={<ProviderMark id={run.providerId} size={14} label={name(run.providerId)} />}
              title={label}
              trailing={
                <span className="code-row-meta">
                  <RunGlyph state={state} />
                </span>
              }
              selected={run.threadId !== null && openThreadId === run.threadId}
              {...(run.threadId === null
                ? { onClick: () => openGroup(group.id) }
                : {
                    onClick: (event: MouseEvent) => onPick(run.threadId as string, event),
                  })}
            />
          </div>
        );
      })}
    </div>
  );
});
