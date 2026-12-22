import './compare.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TurnChecks } from '../../../../shared/checks';
import type { ThreadWorkspace } from '../../../../shared/code';
import {
  type GroupRun,
  type RunGroup,
  type RunResult,
  unionOfFiles,
} from '../../../../shared/code-groups';
import type { FileDiff } from '../../../../shared/git';
import type { ProviderStatus, Thread } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { Icon } from '../../../ui/Icon';
import { MiddleTruncate } from '../../../ui/Row';
import { ScrollArea } from '../../../ui/ScrollArea';
import { Select } from '../../../ui/Select';
import { Spinner } from '../../../ui/Spinner';
import { toast } from '../../../ui/Toast';
import { Composer } from '../../composer/Composer';
import { hostAttachSource } from '../../composer/host-attach';
import type { ComposerDraft, ComposerHandle, ComposerMessage } from '../../composer/types';
import { useHeaderNames, useSectionVisible } from '../../shell';
import { ThreadStage } from '../../thread';
import { formatDuration } from '../../thread/format';
import { MicButton } from '../../voice/MicButton';
import { RecorderStrip } from '../../voice/RecorderStrip';
import { useDictation } from '../../voice/useDictation';
import { openThread } from '../actions';
import { checksLine } from '../checks/model';
import { checksStrings } from '../checks/strings';
import { useCodeData } from '../state';
import { codeStrings } from '../strings';
import { RunGlyph } from './GroupBlock';
import { KeepDialog } from './KeepDialog';
import {
  answerLines,
  canKeep,
  groupTitle,
  isBusy,
  pairFor,
  type RunState,
  runState,
} from './model';
import { useRunModelNames } from './names';
import { useGroups } from './store';
import { compareStrings } from './strings';

const MINUS = '\u2212';
/** How long the results wait for a burst of changes to settle before they are read again. */
const SETTLE_MS = 400;

/**
 * One request on several tools, side by side: a card per run (its tool and
 * model, its state, the time it took, what it changed and the start of its
 * last answer), then every file any run changed, with a mark per run that
 * touched it; a file chosen shows its change in two runs next to each other.
 */
export function CompareScreen({ groupId }: { readonly groupId: string }) {
  const groups = useGroups();
  const group = groups.get(groupId);
  if (group === undefined) return null;
  return <Compare key={group.id} group={group} />;
}

function Compare({ group }: { readonly group: RunGroup }) {
  const s = useStrings(compareStrings);
  const c = useStrings(codeStrings);
  const data = useCodeData();
  const visible = useSectionVisible('code');
  useHeaderNames('code');
  const title = groupTitle(group, data.threads, c.newThread);
  const models = useRunModelNames(group.runs, data.threads, data.providers);
  const nameOf = useCallback(
    (runId: string): string =>
      runName(
        group.runs.find((run) => run.id === runId),
        data.providers,
        models,
      ),
    [group.runs, data.providers, models],
  );

  // ------------------------------------------------------------ results
  const started = group.runs.filter((run) => run.threadId !== null);
  // What the results depend on: each run's state and what its worktree holds, not every word it
  // streams (each reading runs Git in every worktree).
  const signature = started
    .map((run) => {
      const thread = data.threads.get(run.threadId as string);
      const workspace = data.workspaces.get(run.threadId as string);
      return [
        thread?.state,
        workspace?.state,
        workspace?.changes?.added,
        workspace?.changes?.removed,
        workspace?.changes?.files,
      ].join(':');
    })
    .join('|');
  const [results, setResults] = useState<readonly RunResult[] | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for every run's thread and worktree
  useEffect(() => {
    if (!visible) return;
    let live = true;
    const timer = window.setTimeout(() => {
      host.call('code.groupResults', { groupId: group.id }).then(
        (list) => {
          if (live) setResults(list);
        },
        () => undefined,
      );
    }, SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [group.id, signature, visible]);

  // The project's own checks of each run's latest turn, read again when the host says they moved.
  const threadIds = started.map((run) => run.threadId as string).join('|');
  const [checksRound, setChecksRound] = useState(0);
  useEffect(() => {
    const members = new Set(threadIds.split('|'));
    return host.on('checks.changed', ({ threadId }) => {
      if (members.has(threadId)) setChecksRound((round) => round + 1);
    });
  }, [threadIds]);
  const [checks, setChecks] = useState<ReadonlyMap<string, TurnChecks>>(new Map());
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature and the round are the triggers
  useEffect(() => {
    if (!visible || threadIds === '') return;
    let live = true;
    const timer = window.setTimeout(() => {
      Promise.all(
        threadIds.split('|').map((threadId) =>
          host.call('checks.turns', { threadId }).then(
            (turns) => [threadId, turns.at(-1) ?? null] as const,
            () => [threadId, null] as const,
          ),
        ),
      ).then((entries) => {
        if (!live) return;
        const next = new Map<string, TurnChecks>();
        for (const [threadId, latest] of entries) if (latest !== null) next.set(threadId, latest);
        setChecks(next);
      });
    }, SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [threadIds, signature, checksRound, visible]);

  // A run still at work: its time counts up once a second while the screen shows.
  const states = group.runs.map((run) => stateOf(run, data.threads, data.workspaces));
  const anyBusy = states.some(isBusy);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!anyBusy || !visible) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [anyBusy, visible]);

  /** The runs a message to all of them reaches. */
  const open = group.runs.flatMap((run, index) => {
    const state = states[index];
    return run.threadId === null || state === 'archived' || state === 'gone' ? [] : [run.threadId];
  });

  // The box takes files as this tool does: one that can take a message, when there is one.
  const isReady = (id: string): boolean =>
    data.providers.some((provider) => provider.id === id && provider.state === 'ready');
  const writer = (started.find((run) => isReady(run.providerId)) ?? started[0])?.providerId ?? null;

  // ------------------------------------------------------------ files
  const union = useMemo(() => unionOfFiles(results ?? []), [results]);
  const [chosenPath, setChosenPath] = useState<string | null>(null);
  const file = union.find((entry) => entry.path === chosenPath) ?? union[0] ?? null;
  const runIds = started.map((run) => run.id);
  const [picked, setPicked] = useState<readonly [string, string] | null>(null);
  const pair = pairFor(runIds, file, picked);
  const [keeping, setKeeping] = useState<string | null>(null);
  const closeKeep = useCallback(() => setKeeping(null), []);

  return (
    <div className="code-main">
      <header className="code-head ui-glass" data-weight="bar">
        <div className="code-head-title">
          <h1 className="code-title">{title}</h1>
          {group.baseRef !== '' && (
            <span className="code-compare-from">
              <Icon name="git-branch" size={12} />
              <MiddleTruncate text={s.from(group.baseRef)} />
            </span>
          )}
        </div>
      </header>
      <ThreadStage
        empty={false}
        composer={<MessageAll groupId={group.id} providerId={writer} threadIds={open} />}
      >
        <div className="code-compare-view">
          <ScrollArea className="code-compare" label={title}>
            <div className="code-compare-body">
              <div className="code-compare-cards" data-count={group.runs.length}>
                {group.runs.map((run, index) => (
                  <RunCard
                    key={run.id}
                    run={run}
                    state={states[index] ?? 'gone'}
                    result={results?.find((entry) => entry.runId === run.id)}
                    model={models.get(run.id) ?? null}
                    checks={run.threadId === null ? null : (checks.get(run.threadId) ?? null)}
                    providers={data.providers}
                    now={now}
                    onKeep={() => setKeeping(run.id)}
                  />
                ))}
              </div>
              <section className="code-compare-changes" aria-label={s.changes}>
                <h2 className="code-compare-label">{s.changes}</h2>
                {union.length === 0 ? (
                  <EmptyState size="sm" line={results === null ? s.loading : s.noChanges} />
                ) : (
                  <>
                    <ul className="code-compare-files">
                      {union.map((entry) => (
                        <li key={entry.path}>
                          <button
                            type="button"
                            className="code-compare-file"
                            data-selected={entry.path === file?.path ? '' : undefined}
                            onClick={() => setChosenPath(entry.path)}
                          >
                            <MiddleTruncate text={entry.path} words />
                            <span className="code-compare-marks">
                              {started.map((run) => (
                                <span
                                  key={run.id}
                                  className="code-compare-mark"
                                  data-touched={entry.byRun[run.id] === undefined ? undefined : ''}
                                >
                                  <ProviderMark
                                    id={run.providerId}
                                    size={14}
                                    label={
                                      entry.byRun[run.id] === undefined
                                        ? `${nameOf(run.id)} · ${s.notInRun}`
                                        : nameOf(run.id)
                                    }
                                  />
                                </span>
                              ))}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {file !== null && pair !== null && (
                      <div className="code-compare-pair">
                        {([0, 1] as const).map((side) => {
                          const runId = pair[side];
                          return (
                            <DiffColumn
                              key={side === 0 ? 'left' : 'right'}
                              path={file.path}
                              runId={runId}
                              runIds={runIds}
                              other={pair[side === 0 ? 1 : 0]}
                              nameOf={nameOf}
                              folder={folderOfRun(group, runId, data.workspaces)}
                              baseCommit={group.baseCommit}
                              touched={file.byRun[runId] !== undefined}
                              stamp={results}
                              onPick={(next) =>
                                setPicked(side === 0 ? [next, pair[1]] : [pair[0], next])
                              }
                            />
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          </ScrollArea>
        </div>
      </ThreadStage>
      <KeepDialog group={group} runId={keeping} nameOf={nameOf} onClose={closeKeep} />
    </div>
  );
}

function stateOf(
  run: GroupRun,
  threads: ReadonlyMap<string, Thread>,
  workspaces: ReadonlyMap<string, ThreadWorkspace>,
): RunState {
  return runState(
    run,
    run.threadId === null ? undefined : threads.get(run.threadId),
    run.threadId === null ? undefined : workspaces.get(run.threadId),
  );
}

function toolName(providerId: string, providers: readonly ProviderStatus[]): string {
  return providers.find((provider) => provider.id === providerId)?.name ?? providerId;
}

/** "Tool · model": two runs of one tool are told apart by their models. */
function runName(
  run: GroupRun | undefined,
  providers: readonly ProviderStatus[],
  models: ReadonlyMap<string, string>,
): string {
  if (run === undefined) return '';
  const tool = toolName(run.providerId, providers);
  const model = models.get(run.id);
  return model === undefined ? tool : `${tool} · ${model}`;
}

function folderOfRun(
  group: RunGroup,
  runId: string,
  workspaces: ReadonlyMap<string, ThreadWorkspace>,
): string | null {
  const threadId = group.runs.find((run) => run.id === runId)?.threadId ?? null;
  return threadId === null ? null : (workspaces.get(threadId)?.folder ?? null);
}

function stateWords(state: RunState, s: (typeof compareStrings)['en']): string {
  switch (state) {
    case 'preparing':
      return s.preparing;
    case 'working':
      return s.working;
    case 'needs':
      return s.needsYou;
    case 'done':
      return s.done;
    case 'failed':
      return s.failed;
    case 'stopped':
      return s.stopped;
    case 'archived':
    case 'gone':
      return s.archived;
    case 'notStarted':
      return s.notStarted;
  }
}

function RunCard({
  run,
  state,
  result,
  model,
  checks,
  providers,
  now,
  onKeep,
}: {
  readonly run: GroupRun;
  readonly state: RunState;
  readonly result: RunResult | undefined;
  /** The model's name as the run's thread names it; null: the run is named by its tool. */
  readonly model: string | null;
  /** The project's own checks of its latest turn; null when none ran. */
  readonly checks: TurnChecks | null;
  readonly providers: readonly ProviderStatus[];
  readonly now: number;
  readonly onKeep: () => void;
}) {
  const s = useStrings(compareStrings);
  const tool = toolName(run.providerId, providers);
  const worked =
    result === undefined
      ? null
      : result.workedMs +
        (result.runningSince === null ? 0 : Math.max(0, now - result.runningSince));
  const answer = result?.answer == null ? null : answerLines(result.answer);
  const failure =
    run.failure === null
      ? null
      : run.failure.code === 'notReady'
        ? s.notReady(tool)
        : run.failure.code === 'limit'
          ? run.failure.message === ''
            ? s.atLimit(tool)
            : run.failure.message
          : s.couldNotStart(run.failure.message);
  const totals = result?.totals ?? null;
  return (
    <article className="code-run-card" data-state={state} data-run={run.id}>
      <header className="code-run-card-head">
        <ProviderMark id={run.providerId} size={14} />
        <span className="code-run-card-name">
          <span className="code-run-card-model">{model ?? tool}</span>
          {model !== null && <span className="code-run-card-tool">{tool}</span>}
        </span>
        <RunGlyph state={state} />
      </header>
      <p className="code-run-card-facts">
        <span>{stateWords(state, s)}</span>
        {worked !== null && worked > 0 && <span>{formatDuration(worked)}</span>}
        {totals !== null &&
          state !== 'preparing' &&
          (totals.files === 0 ? (
            // While it works nothing is known of it, and a run with no answer says both at once.
            !isBusy(state) && answer !== null && <span>{s.nothingChanged}</span>
          ) : (
            <>
              <span>{s.filesChanged(totals.files)}</span>
              <span className="code-counts">
                <span className="code-add">+{totals.added}</span>
                <span className="code-del">
                  {MINUS}
                  {totals.removed}
                </span>
              </span>
            </>
          ))}
        <ChecksFact checks={checks} />
      </p>
      {failure !== null ? (
        <p className="code-run-card-answer" data-tone="bad">
          {failure}
        </p>
      ) : result?.unreadable === true ? (
        <p className="code-run-card-answer" data-tone="quiet">
          {s.unreadable}
        </p>
      ) : (
        <p className="code-run-card-answer" data-tone={answer === null ? 'quiet' : undefined}>
          {answer ??
            // At work its state has said it; at rest without a word is news.
            (isBusy(state) || result === undefined
              ? ''
              : totals?.files === 0
                ? s.cameToNothing
                : s.noAnswer)}
        </p>
      )}
      {run.threadId !== null && (
        <footer className="code-run-card-foot">
          <Button size={28} variant="quiet" onClick={() => openThread(run.threadId as string)}>
            {s.open}
          </Button>
          {canKeep(state, result) && (
            <Button size={28} variant="outline" data-action="keep" onClick={onKeep}>
              {s.keep}
            </Button>
          )}
        </footer>
      )}
    </article>
  );
}

/** The project's own checks of a run's latest turn, in the words of a turn's footer. */
function ChecksFact({ checks }: { readonly checks: TurnChecks | null }) {
  const s = useStrings(checksStrings);
  const line = checksLine(checks, false);
  switch (line.kind) {
    case 'running':
      return (
        <span className="code-run-card-checks">
          <Spinner size={12} />
          {s.checking}
        </span>
      );
    case 'passed':
      return (
        <span className="code-run-card-checks">
          <Icon name="check" size={12} />
          {s.passed}
        </span>
      );
    case 'failed':
    case 'slow':
      return (
        <span className="code-run-card-checks" data-tone="bad">
          <Icon name={line.kind === 'failed' ? 'circle-x' : 'hourglass'} size={12} />
          {line.kind === 'failed' ? s.failed(line.count) : s.slow(line.count)}
        </span>
      );
    default:
      return null;
  }
}

/** What was typed to all the runs of a group and not sent: still there on the way back from one. */
const drafts = new Map<string, ComposerDraft>();

/**
 * One message to every run still in the group, each in its own thread, from the message box every
 * conversation has, at the foot: a run at work takes it after its turn. A message written in one
 * run's thread goes to that run only.
 */
function MessageAll({
  groupId,
  providerId,
  threadIds,
}: {
  readonly groupId: string;
  readonly providerId: string | null;
  readonly threadIds: readonly string[];
}) {
  const s = useStrings(compareStrings);
  const { providers } = useCodeData();
  const box = useRef<ComposerHandle>(null);
  const dictation = useDictation({ onText: (text) => box.current?.insertText(text) });
  if (threadIds.length === 0) return null;
  const send = async ({ text, attachments }: ComposerMessage): Promise<void> => {
    const settled = await Promise.allSettled(
      threadIds.map((threadId) =>
        host.call('sessions.send', {
          threadId,
          text,
          attachments: [...attachments],
          whenBusy: 'queue',
        }),
      ),
    );
    const failed = settled.find((entry) => entry.status === 'rejected');
    if (failed === undefined) {
      toast({ text: s.sentToAll(settled.length), tone: 'ok' });
      return;
    }
    const why = failed.reason instanceof Error ? failed.reason.message : String(failed.reason);
    toast({ text: s.sendFailed(why), tone: 'error' });
    // Nobody has it: the box takes the words back.
    if (settled.every((entry) => entry.status === 'rejected')) throw failed.reason;
  };
  return (
    <Composer
      ref={box}
      presentation="pill"
      threadId={`group:${groupId}`}
      providers={providers}
      providerId={providerId}
      controls={[]}
      onControlChange={() => undefined}
      attach={hostAttachSource}
      initialDraft={drafts.get(groupId)}
      onDraftChange={(draft) => {
        if (draft === null) drafts.delete(groupId);
        else drafts.set(groupId, draft);
      }}
      sendsAtOnce
      onSend={send}
      placeholder={s.messageAll(threadIds.length)}
      microphone={<MicButton dictation={dictation} />}
      recording={dictation.active ? <RecorderStrip dictation={dictation} /> : undefined}
    />
  );
}

type Loaded =
  | { readonly key: string; readonly diff: FileDiff }
  | { readonly key: string; readonly error: true };

/** One run's change to the file, under a picker of which run it is. */
function DiffColumn({
  path,
  runId,
  runIds,
  other,
  nameOf,
  folder,
  baseCommit,
  touched,
  stamp,
  onPick,
}: {
  readonly path: string;
  readonly runId: string;
  readonly runIds: readonly string[];
  readonly other: string;
  readonly nameOf: (runId: string) => string;
  readonly folder: string | null;
  readonly baseCommit: string;
  readonly touched: boolean;
  /** The results the list was drawn from: new results read the change again. */
  readonly stamp: unknown;
  readonly onPick: (runId: string) => void;
}) {
  const s = useStrings(compareStrings);
  const key = `${folder ?? ''}\u0000${path}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stamp` is the trigger: the run may have changed the file again
  useEffect(() => {
    if (folder === null || !touched) return;
    let live = true;
    host
      .call('git.fileDiff', {
        folder,
        scope: { kind: 'snapshots', from: baseCommit, to: null },
        path,
        force: false,
        context: 3,
        ignoreWhitespace: false,
      })
      .then(
        (diff) => {
          if (live) setLoaded({ key, diff });
        },
        () => {
          if (live) setLoaded({ key, error: true });
        },
      );
    return () => {
      live = false;
    };
  }, [key, folder, path, baseCommit, touched, stamp]);
  const shown = loaded !== null && loaded.key === key ? loaded : null;
  const options = runIds
    .filter((id) => id !== other)
    .map((id) => ({ value: id, label: nameOf(id) }));

  return (
    <div className="code-compare-side" data-run={runId}>
      <div className="code-compare-side-head">
        <Select
          value={runId}
          onValueChange={onPick}
          options={options}
          label={s.pickRun}
          look="chevron"
        />
      </div>
      <div className="code-compare-diff">
        {!touched || folder === null ? (
          <p className="code-compare-note">{s.notInRun}</p>
        ) : shown === null ? (
          <p className="code-compare-note">{s.loading}</p>
        ) : 'error' in shown ? (
          <p className="code-compare-note">{s.readFailed}</p>
        ) : shown.diff.binary ? (
          <p className="code-compare-note">{s.binary}</p>
        ) : shown.diff.tooLarge ? (
          <p className="code-compare-note">{s.tooLarge}</p>
        ) : (
          shown.diff.hunks.map((hunk) => (
            <div key={hunk.header} className="code-compare-hunk">
              <div className="code-compare-hunk-head">{hunk.section ?? hunk.header}</div>
              {hunk.lines.map((line, at) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: a hunk's lines are fixed once read
                  key={at}
                  className="code-compare-line"
                  data-kind={line.kind}
                >
                  <span className="code-compare-num">
                    {line.kind === 'del' ? line.oldLine : line.newLine}
                  </span>
                  <span className="code-compare-sign">
                    {line.kind === 'add' ? '+' : line.kind === 'del' ? MINUS : ' '}
                  </span>
                  <span className="code-compare-text">{line.text}</span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
