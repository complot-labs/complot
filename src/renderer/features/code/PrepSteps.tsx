import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Item, Thread } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { Icon } from '../../ui/Icon';
import { type TimelineRow, type TimelineRowInfo, WorkingRow } from '../thread';
import {
  HANDOVER_MS,
  handingOver,
  type StartLine,
  type StartLog,
  type StartStep,
  startingItems,
  startLines,
  unanswered,
} from './prep';
import { followStarts, noteWorkspace, startLogs } from './prep-store';
import { useCodeData } from './state';
import { codeStrings } from './strings';

type Strings = (typeof codeStrings)['en'];

/** A step in the person's words. `chosen`: the project names the files it copies itself. */
export function stepWords(s: Strings, step: StartStep, tool: string, chosen: boolean): string {
  switch (step) {
    case 'fetch':
      return s.stepFetch;
    case 'worktree':
      return s.stepWorktree;
    case 'files':
      return chosen ? s.stepFilesChosen : s.stepFiles;
    case 'changes':
      return s.stepChanges;
    case 'setup':
      return s.stepSetup;
    case 'tool':
      return s.stepTool(tool);
  }
}

/** Whether the thread's copy was just handed to its tool; drawn again when that moment is over. */
function useHandover(log: StartLog | null, busy: boolean): boolean {
  const [, draw] = useState(0);
  const readyAt = log?.readyAt ?? null;
  const open = handingOver(log, busy, Date.now());
  useEffect(() => {
    if (!open || readyAt === null) return;
    const left = readyAt + HANDOVER_MS - Date.now();
    const timer = window.setTimeout(() => draw((count) => count + 1), Math.max(0, left) + 16);
    return () => window.clearTimeout(timer);
  }, [open, readyAt]);
  return open;
}

/** What the thread's start is doing now, for the line above the composer. */
export function useStartLines(threadId: string): {
  readonly lines: readonly StartLine[];
  readonly words: (step: StartStep) => string;
} {
  const s = useStrings(codeStrings);
  const data = useCodeData();
  const logs = useStore(startLogs);
  const thread = data.threads.get(threadId);
  const workspace = data.workspaces.get(threadId);
  const busy = thread?.state === 'running' || thread?.state === 'waiting';
  const tool =
    data.providers.find((provider) => provider.id === thread?.providerId)?.name ??
    thread?.providerId ??
    '';
  const projectId = workspace?.projectId ?? null;
  const project =
    projectId === null ? undefined : data.projects.find((entry) => entry.id === projectId);
  const chosen = (project?.settings.copyFiles ?? []).some((pattern) => pattern.trim() !== '');
  const log = logs.get(threadId) ?? null;
  const handing = useHandover(log, busy);
  const lines = startLines(
    log,
    workspace,
    busy,
    workspace?.activeAt ?? thread?.createdAt ?? 0,
    handing,
  );
  return { lines, words: (step) => stepWords(s, step, tool, chosen) };
}

/**
 * Under the first message, from Send until the tool answers: what is being
 * done, one line a step, the ones done above the one running.
 */
export function StartSteps({ threadId }: { readonly threadId: string }) {
  const { lines, words } = useStartLines(threadId);
  if (lines.length === 0) return null;
  return (
    <div className="code-steps" role="status">
      {lines.map((line) =>
        line.state === 'running' ? (
          <div
            key={line.step}
            className="code-step"
            data-prep-step={line.step}
            data-state="running"
          >
            <WorkingRow since={line.since} activity={words(line.step)} />
          </div>
        ) : (
          <div key={line.step} className="code-step" data-prep-step={line.step} data-state="done">
            <div className="th-row">
              <span className="th-row-lead">
                <Icon name="check" size={14} />
              </span>
              <span className="th-row-name">{words(line.step)}</span>
            </div>
          </div>
        ),
      )}
    </div>
  );
}

/** What the thread's timeline takes while the thread starts; nothing once its tool answered. */
export interface StartRows {
  readonly items?: readonly Item[];
  readonly running?: boolean;
  readonly renderRow?: (row: TimelineRow, info: TimelineRowInfo) => ReactNode;
}

/**
 * From Send until the tool answers, the row under the first message lists the
 * steps of the start in place of the bare working line. Spread over the
 * timeline's own props; empty at every other moment, so the thread draws as
 * it always does.
 */
export function useStartRows(
  thread: Thread | undefined,
  workspace: ThreadWorkspace | undefined,
  items: readonly Item[],
  busy: boolean,
): StartRows {
  useEffect(followStarts, []);
  // The first report of a thread started here comes back from the call, not as an event.
  useEffect(() => {
    if (workspace !== undefined) noteWorkspace(workspace);
  }, [workspace]);
  const threadId = thread?.id ?? null;
  const renderRow = useCallback(
    (row: TimelineRow, info: TimelineRowInfo): ReactNode =>
      row.kind === 'working' && threadId !== null ? (
        <StartSteps threadId={threadId} />
      ) : (
        info.content
      ),
    [threadId],
  );
  const log = useStore(startLogs).get(threadId ?? '') ?? null;
  const handing = useHandover(log, busy);
  const starting =
    threadId !== null && unanswered(items) && (workspace?.state === 'preparing' || busy || handing);
  return useMemo(
    () =>
      starting && threadId !== null
        ? { items: startingItems(items, threadId), running: true, renderRow }
        : NOTHING,
    [starting, threadId, items, renderRow],
  );
}
const NOTHING: StartRows = {};
