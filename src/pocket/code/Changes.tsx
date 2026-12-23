import { useEffect, useRef, useState } from 'react';
import { folderOf, projectIdOf } from '../../renderer/features/code/derive';
import { useCodeData } from '../../renderer/features/code/state';
import {
  describePlan,
  type FailureView,
  failureOf,
  outcomeText,
  phaseLabel,
  projectKey,
  withAction,
} from '../../renderer/features/ship/labels';
import { runShip, useFolder } from '../../renderer/features/ship/store';
import { type ShipWords, shipStrings } from '../../renderer/features/ship/strings';
import { MINUS } from '../../renderer/features/thread/format';
import { useStrings } from '../../renderer/lib/i18n';
import { getSetting, useSetting } from '../../renderer/lib/settings';
import { Icon } from '../../renderer/ui/Icon';
import { Spinner } from '../../renderer/ui/Spinner';
import type { DiffFile, DiffScope, DiffSummary, FileDiff, ShipPlan } from '../../shared/git';
import type { MergeMethod, PullRequestSummary } from '../../shared/hosting';
import type { Thread } from '../../shared/sessions';
import { host } from '../host';
import { projectName } from '../now/Now';
import { Head, Wide } from '../parts/bits';
import { question } from '../parts/Question';
import { say, sayWhy } from '../parts/toast';
import { pocketStrings } from '../strings';
import { letMergeGo, mergeLater, readMerge, usePendingMerge } from './later';

/** What a thread changed, file by file, and the one step that takes it on from here. */
export function ChangesScreen({ id }: { readonly id: string }) {
  const data = useCodeData();
  const thread = data.threads.get(id);
  const folder = thread === undefined ? null : folderOf(thread, data.workspaces.get(id));
  return thread === undefined ? null : <Changes thread={thread} folder={folder} />;
}

function Changes({ thread, folder }: { readonly thread: Thread; readonly folder: string | null }) {
  const s = useStrings(pocketStrings);
  const data = useCodeData();
  const state = useFolder(folder);
  const plan = state?.plan ?? null;
  // What is not committed yet; once it all is, what its branch has that the base does not.
  const loose = (state?.status?.files.length ?? plan?.facts.changes.files ?? 0) > 0;
  const known = state?.status != null || plan !== null;
  const summary = useSummary(folder, known ? loose : null, state?.status?.updatedAt ?? 0);
  const files = summary.value?.files ?? [];
  const project = projectName(data, thread);
  return (
    <>
      <Head
        title={s.changes}
        under={[project, files.length > 0 ? s.files(files.length) : null]
          .filter((one) => one !== null)
          .join(' · ')}
      />
      <div className="pk-scroll pk-diffs">
        {summary.value === null ? (
          <p className="pk-none">{summary.failed ?? <Spinner size={14} />}</p>
        ) : files.length === 0 ? (
          <p className="pk-none">{s.noChanges}</p>
        ) : (
          files.map((file) => (
            <File
              key={file.path}
              folder={folder ?? ''}
              scope={(summary.value as DiffSummary).scope}
              file={file}
              stamp={state?.status?.updatedAt ?? 0}
              first={files.length <= OPEN_UP_TO}
            />
          ))
        )}
      </div>
      {folder !== null && plan !== null && (
        <Step
          thread={thread}
          folder={folder}
          plan={plan}
          projectId={projectIdOf(thread, data.workspaces.get(thread.id))}
        />
      )}
    </>
  );
}

/** With more files than this, each is opened by a press. */
const OPEN_UP_TO = 12;

function useSummary(
  folder: string | null,
  loose: boolean | null,
  stamp: number,
): { readonly value: DiffSummary | null; readonly failed: string | null } {
  const [value, setValue] = useState<DiffSummary | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder written again is read again
  useEffect(() => {
    if (folder === null || loose === null) return;
    let live = true;
    const scope: DiffScope = loose ? { kind: 'uncommitted' } : { kind: 'branch', base: null };
    host.call('git.diff', { folder, scope }).then(
      (summary) => {
        if (!live) return;
        setValue(summary);
        setFailed(null);
      },
      (error: unknown) => {
        if (live) setFailed(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      live = false;
    };
  }, [folder, loose, stamp]);
  return { value, failed };
}

// ---------------------------------------------------------------------- a file

/** A file with more changed lines than this waits for a press. */
const BY_ITSELF = 600;
/** The most lines of one file a phone draws. */
const MOST_LINES = 3000;
const CONTEXT = 3;

interface FileProps {
  readonly folder: string;
  readonly scope: DiffScope;
  readonly file: DiffFile;
  readonly stamp: number;
  readonly first: boolean;
}

/** The end of a path is what tells files apart: it is the part that stays when there is no room. */
function Path({ path }: { readonly path: string }) {
  const at = path.lastIndexOf('/') + 1;
  return (
    <span className="pk-path">
      {at > 0 && <span>{path.slice(0, at)}</span>}
      <b>{path.slice(at)}</b>
    </span>
  );
}

function File({ folder, scope, file, stamp, first }: FileProps) {
  const s = useStrings(pocketStrings);
  const small = (file.added ?? 0) + (file.removed ?? 0) <= BY_ITSELF;
  const [open, setOpen] = useState(first && small && !file.binary);
  const [near, setNear] = useState(false);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);

  // Read as it comes near the screen: a phone's network pays for what is looked at.
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          watch.disconnect();
        }
      },
      { root: element.closest('.pk-scroll'), rootMargin: '600px 0px' },
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  const { path } = file;
  const scopeKey = JSON.stringify(scope);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scope by what it says, not by its object
  useEffect(() => {
    if (!open || !near) return;
    let live = true;
    host
      .call('git.fileDiff', {
        folder,
        scope,
        path,
        force: true,
        context: CONTEXT,
        ignoreWhitespace: false,
      })
      .then(
        (read) => {
          if (live) setDiff(read);
        },
        (error: unknown) => {
          if (live) setFailed(error instanceof Error ? error.message : String(error));
        },
      );
    return () => {
      live = false;
    };
  }, [open, near, folder, scopeKey, path, stamp]);

  return (
    <section ref={box} className="pk-diff">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
        <Path path={path} />
        {(file.added ?? 0) > 0 && <b data-add="">+{file.added}</b>}
        {(file.removed ?? 0) > 0 && (
          <b data-del="">
            {MINUS}
            {file.removed}
          </b>
        )}
      </button>
      {open && <Lines diff={diff} failed={failed} binary={file.binary} />}
      {open && file.binary && <p className="pk-none">{s.notText}</p>}
    </section>
  );
}

const SIGN = { add: '+', del: '-', context: ' ' } as const;

function Lines({
  diff,
  failed,
  binary,
}: {
  readonly diff: FileDiff | null;
  readonly failed: string | null;
  readonly binary: boolean;
}) {
  const s = useStrings(pocketStrings);
  if (binary) return null;
  if (failed !== null) return <p className="pk-none">{failed}</p>;
  if (diff === null) return <div className="pk-diff-waits" />;
  let left = MOST_LINES;
  return (
    <div className="pk-lines">
      <div>
        {diff.hunks.map((hunk, index) => {
          if (left <= 0) return null;
          const lines = hunk.lines.slice(0, left);
          left -= lines.length;
          return (
            <div key={hunk.header} className="pk-hunk" data-first={index === 0 ? '' : undefined}>
              {lines.map((line, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one reading never move
                <pre key={at} data-sign={SIGN[line.kind]}>
                  {line.text === '' ? ' ' : line.text}
                </pre>
              ))}
            </div>
          );
        })}
      </div>
      {left <= 0 && <p className="pk-none">{s.tooLong}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------- the one step

const CHECKS = {
  none: 'noChecks',
  pending: 'checksRunning',
  passed: 'checksPassed',
  failed: 'checksFailed',
} as const;

function PullLine({ pull }: { readonly pull: PullRequestSummary }) {
  const s = useStrings(pocketStrings);
  const { state } = pull.checks;
  return (
    <a className="pk-pull" href={pull.url} target="_blank" rel="noopener noreferrer">
      <Icon
        name={
          state === 'passed' ? 'circle-check' : state === 'failed' ? 'circle-x' : 'git-pull-request'
        }
        size={16}
      />
      <span data-tone={state === 'passed' ? 'ok' : state === 'failed' ? 'bad' : undefined}>
        {s.pullRequest(pull.number)} · {s[CHECKS[state]]}
      </span>
    </a>
  );
}

const methodWord = (method: MergeMethod, w: ShipWords): string =>
  method === 'merge' ? w.methodMerge : method === 'rebase' ? w.methodRebase : w.methodSquash;
const deletes = (): boolean => getSetting('hosting.deleteBranchOnMerge');

function Step({
  thread,
  folder,
  plan,
  projectId,
}: {
  readonly thread: Thread;
  readonly folder: string;
  readonly plan: ShipPlan;
  readonly projectId: string | null;
}) {
  const w = useStrings(shipStrings);
  const state = useFolder(folder);
  const run = state?.run ?? null;
  const outcome = state?.outcome ?? null;
  const choices = useSetting('ship.defaultBranch');
  const choice = choices[projectId ?? projectKey(plan.facts.root ?? folder)] ?? null;
  const view = describePlan(plan, choice, w);
  const works = thread.state === 'running' || thread.state === 'waiting';
  const pull = plan.facts.pullRequest;
  const pending = usePendingMerge(thread.id);
  const [asking, setAsking] = useState(false);

  // How a run that was pressed here ended is said once.
  const said = useRef(outcome?.result.operationId ?? null);
  useEffect(() => {
    if (outcome === null || said.current === outcome.result.operationId) return;
    said.current = outcome.result.operationId;
    const words = outcome.result.ok ? outcomeText(outcome.result, w) : null;
    if (words !== null) say(words);
  }, [outcome, w]);
  const failure: FailureView | null =
    outcome !== null && !outcome.result.ok ? failureOf(outcome.result, w) : null;

  const start = (next: ShipPlan, newBranch: boolean | null): void => {
    void runShip(folder, next, { threadId: thread.id, newBranch });
  };
  const press = async (): Promise<void> => {
    const { action } = view;
    if (action === null || run !== null) return;
    if (action === 'merge') {
      if (pull === null) return;
      const how = methodWord(getSetting('hosting.mergeMethod'), w);
      const yes = await question({
        title: w.mergeTitle(pull.number),
        body: w.mergeBody(how, pull.baseBranch, pull.headBranch, deletes()),
        choices: [{ id: 'merge', label: w.merge, main: true }],
      });
      if (yes !== null) start(withAction(plan, 'merge'), null);
      return;
    }
    if (view.asksBranch) {
      const branch = plan.facts.branch ?? '';
      const where = await question({
        title: w.toDefaultTitle(branch),
        body: w.toDefaultBody(branch),
        choices: [
          { id: 'branch', label: w.newBranch, main: true },
          { id: 'direct', label: w.commitTo(branch) },
        ],
      });
      if (where === null) return;
      const direct = where === 'direct';
      const next = direct && plan.action === 'commitPushOpen' ? 'commitPush' : action;
      start(withAction(plan, next, !direct), !direct);
      return;
    }
    start(withAction(plan, action, view.newBranch), plan.newBranch ? view.newBranch : null);
  };

  // Its checks still run: it can be merged by itself when they pass, once the person says so.
  const checking =
    plan.reason === 'checksPending' &&
    pull?.checks.state === 'pending' &&
    pull.reviewDecision !== 'reviewRequired';
  const later = async (): Promise<void> => {
    if (pull === null) return;
    setAsking(true);
    try {
      const merge = await readMerge(pull);
      if (merge === null) return;
      const { baseBranch, headBranch, number } = merge.pull;
      const yes = await question({
        title: w.mergeWhenTitle(number),
        body: w.mergeWhenBody(methodWord(merge.method, w), baseBranch, headBranch, deletes()),
        choices: [{ id: 'merge', label: w.mergeWhenPassed, main: true }],
      });
      if (yes !== null) await mergeLater(thread.id, merge);
    } catch (error) {
      sayWhy(error);
    } finally {
      setAsking(false);
    }
  };

  // Where only the computer can go on (nobody is signed in to the code host), it says so.
  const signIn = plan.needsConnection && view.action !== null && view.action !== 'commit';
  const { quiet } = view;
  return (
    <div className="pk-foot pk-act">
      {pull !== null && <PullLine pull={pull} />}
      {failure !== null && run === null && (
        <p className="pk-ended" data-tone="bad" role="alert">
          <Icon name="circle-alert" size={16} />
          <span>
            {failure.title}
            {failure.todo !== null && <small>{failure.todo}</small>}
          </span>
        </p>
      )}
      {run !== null ? (
        <Wide main busy onPress={() => undefined}>
          {phaseLabel(run.phase, w)}
        </Wide>
      ) : signIn ? (
        <p className="pk-why">
          {w.failNotConnected}. {w.failNotConnectedDo}
        </p>
      ) : view.action !== null && view.action !== 'view' && view.label !== null ? (
        // While the agent works the step can be taken, and nothing calls for it.
        <Wide main={!works} onPress={() => void press()}>
          {view.icon !== null && <Icon name={view.icon} size={16} />}
          {view.label}
        </Wide>
      ) : checking && pending === null ? (
        <Wide main={!works} busy={asking} onPress={() => void later()}>
          <Icon name="git-merge" size={16} />
          {w.mergeWhenPassed}
        </Wide>
      ) : pending != null ? (
        <>
          <p className="pk-quiet">{w.nextWaiting}</p>
          <Wide onPress={() => void letMergeGo(thread.id).catch(sayWhy)}>{w.keepOpen}</Wide>
        </>
      ) : (
        quiet !== null && (
          <p className="pk-quiet" data-tone={quiet.tone}>
            {quiet.icon !== null && <Icon name={quiet.icon} size={16} />}
            {quiet.text}
          </p>
        )
      )}
    </div>
  );
}
