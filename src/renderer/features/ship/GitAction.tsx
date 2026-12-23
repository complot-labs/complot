import { Counts } from './Counts';
import './ship.css';
import { useEffect, useRef, useState } from 'react';
import { appMessageStrings } from '../../../shared/app-message/message';
import { installOf } from '../../../shared/dependencies';
import type { CommitMessage, ShipPlan } from '../../../shared/git';
import { checksSettleIn } from '../../../shared/hosting';
import { RpcError } from '../../../shared/rpc/errors';
import type { DefaultBranchChoice } from '../../../shared/ship';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../lib/settings';
import {
  Button,
  ChevronControl,
  type ChevronControlProps,
  confirm,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
  Spinner,
  SplitButton,
  Tooltip,
  toast,
} from '../../ui';
import { mergeHome } from '../code/board/home';
import { useWork } from '../code/board/store';
import { boardStrings } from '../code/board/strings';
import { useCodeData } from '../code/state';
import { codeStrings } from '../code/strings';
import {
  activeThread,
  isDesk,
  messageTarget,
  panel,
  type ThreadContext,
  usePanelHost,
} from '../code/workbench';
import { useDeskData } from '../desk/state';
import { runInSight, showRun } from '../dock/run';
import { samePath } from '../dock/viewer/paths';
import { openSettings } from '../settings/dialog-store';
import { usePanelOpen } from '../shell';
import { Archive } from './Archive';
import { CommitDialog } from './CommitDialog';
import { ConnectDialog } from './ConnectDialog';
import { useChangesInFront, usePullInFront } from './changes-front';
import { DefaultBranchDialog, NewBranchDialog } from './dialogs';
import { installAndGoOn, stopInstall } from './install';
import {
  type Choice,
  describePlan,
  type FailureView,
  failureOf,
  goesByHost,
  menuOf,
  operationWord,
  outcomeText,
  phaseLabel,
  projectKey,
  type QuietState,
  type RunnableAction,
  resolveWords,
  withAction,
  withoutThread,
} from './labels';
import { dropPendingMerge, mergeWhenPassed, usePendingMerge } from './pr/merge';
import { hostFailure } from './pr/model';
import { setPrimary } from './primary';
import {
  cancelRun,
  clearOutcome,
  ensureSummary,
  linkThread,
  refresh,
  runShip,
  useFolder,
  useThreadPullRequest,
} from './store';
import { shipStrings } from './strings';

/** How long the result of a run stays beside the button. */
const OUTCOME_MS = 5000;

type DialogKind = 'commit' | 'branch' | 'defaultBranch' | 'connect' | null;

function needsHosting(action: RunnableAction): boolean {
  return (
    action === 'commitPushOpen' || action === 'pushOpen' || action === 'open' || action === 'merge'
  );
}

/**
 * The git action of a thread, for its header: the changes chip and one split
 * button whose label is the next real step. One press runs it; the button
 * becomes the progress, then the result, then the step after. Renders nothing
 * for a thread that does not work in a git repository.
 *
 * Beside a project's terminals the same action stands in the bar of Changes,
 * for the folder that tab shows. No thread works there: nothing is handed to
 * an agent, linked, or merged into its base as a thread's work.
 */
export function GitAction({
  context,
  compact = false,
}: {
  readonly context: ThreadContext;
  /** There is room for its glyph and not for its words: they are its tooltip. */
  readonly compact?: boolean;
}) {
  if (context.repository && context.cwd !== null) {
    return (
      <Action
        context={context}
        folder={context.cwd}
        projectId={context.projectId}
        compact={compact}
      />
    );
  }
  // The folder may be gone because its work is done: a merged pull request still says so.
  return isDesk(context) ? null : <Finished threadId={context.threadId} />;
}

function Finished({ threadId }: { readonly threadId: string }) {
  const s = useStrings(shipStrings);
  const pr = useThreadPullRequest(threadId);
  useEffect(() => {
    if (pr.link !== null && pr.summary === null) ensureSummary(threadId);
  }, [pr.link, pr.summary, threadId]);
  if (pr.summary?.state !== 'merged') return null;
  return (
    <div className="ship-head" data-ship="head">
      <Tooltip label={s.whyMerged(pr.summary.number)}>
        <button
          type="button"
          className="ship-quiet"
          data-tone="ok"
          data-ship="quiet"
          onClick={() => showPullRequest(pr.summary?.url)}
        >
          <Icon name="git-merge" size={14} />
          {s.merged}
        </button>
      </Tooltip>
      <Archive threadId={threadId} />
    </div>
  );
}

/**
 * A state with actions behind it: its words and the chevron are one control
 * that opens them. Usable as a menu trigger.
 */
function QuietControl({ quiet, ...rest }: ChevronControlProps & { readonly quiet: QuietState }) {
  return (
    <Tooltip label={quiet.why}>
      <ChevronControl
        {...rest}
        className="ship-state"
        data-ok={quiet.tone === 'ok' ? '' : undefined}
        icon={quiet.icon ?? undefined}
        label={<span data-ship="quiet">{quiet.text}</span>}
        tone={quiet.tone === 'warn' ? 'warn' : undefined}
      />
    </Tooltip>
  );
}

/** Shows the thread's pull request: in the side panel, or on its own page when no panel answers. */
function showPullRequest(url: string | null | undefined): void {
  if (panel.open({ kind: 'pull-request' })) return;
  if (url != null) window.open(url, '_blank', 'noopener');
}

/** Brings an install's terminal to the front, while its thread or its project is on screen. */
function showTerminal(context: ThreadContext, sessionId: string): void {
  if (activeThread.get()?.threadId === context.threadId) showRun(context, sessionId);
}

interface ActionProps {
  readonly context: ThreadContext;
  readonly folder: string;
  readonly projectId: string | null;
  readonly compact: boolean;
}

function Action({ context, folder, projectId, compact }: ActionProps) {
  /** Null beside a project's terminals. */
  const threadId = isDesk(context) ? null : context.threadId;
  const s = useStrings(shipStrings);
  const asked = useStrings(appMessageStrings);
  const state = useFolder(folder);
  const choices = useSetting('ship.defaultBranch');
  const pr = useThreadPullRequest(threadId);
  // The panel's Changes tab draws the counts of the scope it shows; the header's stay out then.
  const countedInPanel = useChangesInFront(context.threadId) || threadId === null;
  const pullInFront = usePullInFront(context.threadId);
  // While the agent works there is no news to act on yet: the button waits without its fill.
  const threadState = useCodeData().threads.get(context.threadId)?.state;
  const { terminals } = useDeskData();
  const toolWorks =
    threadId === null &&
    [...terminals.values()].some(
      (one) => one.tool !== null && one.state === 'working' && samePath(one.cwd, folder),
    );
  const working = threadState === 'running' || threadState === 'waiting' || toolWorks;
  const panelOpen = usePanelOpen();
  const pendingMerge = usePendingMerge(threadId);
  // Without a side panel the counts are only counts: there is nowhere to open them.
  const hasPanel = usePanelHost() !== null;
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [failOpen, setFailOpen] = useState(false);
  const [showOutput, setShowOutput] = useState(false);
  const [, tick] = useState(0);
  const afterConnect = useRef<(() => void) | null>(null);

  const plan = state?.plan ?? null;
  const status = state?.status ?? null;
  const run = state?.run ?? null;
  const outcome = state?.outcome ?? null;
  const install = state?.install ?? null;
  /** The dependencies a refused act waits for are being installed: the button is at work. */
  const installing = install !== null && install.state !== 'failed' ? install : null;
  const installFailed = install?.state === 'failed';
  const key = projectId ?? projectKey(plan?.facts.root ?? folder);
  const choice: Choice = choices[key] ?? null;
  const view = plan === null ? null : describePlan(plan, choice, s);
  const full = plan === null ? null : menuOf(plan);
  const menu = full !== null && threadId === null ? withoutThread(full) : full;
  const target = threadId === null ? null : messageTarget(threadId);
  const b = useStrings(boardStrings);
  const c = useStrings(codeStrings);
  const work = useWork(threadId);

  // Whether the thread's work can go home on this computer, and whether it did, goes by the
  // commit it stands at: read when that commit is another one.
  const head = plan?.facts.head ?? null;
  useEffect(() => {
    if (head === null || threadId === null) return;
    host.call('work.read', { threadIds: [threadId] }).catch(() => undefined);
  }, [head, threadId]);

  // The branch's own pull request belongs to the thread that works on it.
  const found = plan?.facts.pullRequest ?? null;
  const pullUrl = threadId === null ? found?.url : pr.summary?.url;
  useEffect(() => {
    if (threadId === null || found === null) return;
    if (found.state === 'open' && pr.known) linkThread(threadId, found);
  }, [found, pr.known, threadId]);

  // Just opened or pushed to, its checks are not known yet: read again once they had time to start.
  const wait = found === null ? 0 : checksSettleIn(found, Date.now());
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => void refresh(folder), wait + 200);
    return () => clearTimeout(timer);
  }, [wait, folder]);

  // A failure opens what failed, once; the result leaves by itself.
  const outcomeId = outcome?.result.operationId ?? null;
  const failed = outcome !== null && !outcome.result.ok;
  useEffect(() => {
    if (outcomeId === null) return;
    setShowOutput(false);
    setFailOpen(failed);
    if (failed) return;
    const timer = setTimeout(() => tick((n) => n + 1), OUTCOME_MS + 50);
    return () => clearTimeout(timer);
  }, [outcomeId, failed]);

  // So does an install that did not work: what waited for it still waits.
  useEffect(() => {
    if (installFailed) setFailOpen(true);
  }, [installFailed]);

  // A pull request just opened takes the front of a panel that is open: it is what came of the press.
  const opened =
    outcome?.result.ok === true &&
    outcome.result.steps.some((step) => step.phase === 'opening' && step.state === 'done')
      ? outcomeId
      : null;
  const openedAt = outcome?.at ?? 0;
  const shownFor = useRef(opened);
  // With no thread there is no tab for it to come to: it is said, and opens on a press.
  const openedPull = opened === null ? null : (outcome?.result.pullRequest ?? null);
  useEffect(() => {
    if (threadId !== null || openedPull === null || shownFor.current === opened) return;
    shownFor.current = opened;
    if (Date.now() - openedAt >= OUTCOME_MS) return;
    const { number, url } = openedPull;
    toast({
      text: s.didOpen(number),
      tone: 'ok',
      action: { label: s.openPull, run: () => void window.open(url, '_blank', 'noopener') },
    });
  }, [threadId, opened, openedAt, openedPull, s]);
  useEffect(() => {
    if (threadId === null) return;
    if (opened === null || shownFor.current === opened || pr.link === null) return;
    shownFor.current = opened;
    // Only as it happens: coming back to a thread that opened one earlier moves nothing.
    if (panelOpen && Date.now() - openedAt < OUTCOME_MS) panel.open({ kind: 'pull-request' });
  }, [threadId, opened, openedAt, pr.link, panelOpen]);

  const start = (
    next: ShipPlan,
    options: {
      newBranch?: boolean | null;
      commitMessage?: CommitMessage | null;
      paths?: readonly string[] | null;
    } = {},
  ): void => {
    void runShip(folder, next, { threadId, ...options });
  };

  /** Runs `then` once GitHub is connected: now, or after the person connects. */
  const connected = (then: () => void): void => {
    if (plan !== null && plan.facts.repo !== null && !plan.facts.connected) {
      afterConnect.current = then;
      setDialog('connect');
    } else then();
  };

  const merge = (target: ShipPlan): void => {
    const pull = target.facts.pullRequest;
    if (pull === null) return;
    const method = getSetting('hosting.mergeMethod');
    const word =
      method === 'merge' ? s.methodMerge : method === 'rebase' ? s.methodRebase : s.methodSquash;
    void confirm({
      title: s.mergeTitle(pull.number),
      body: s.mergeBody(
        word,
        pull.baseBranch,
        pull.headBranch,
        getSetting('hosting.deleteBranchOnMerge'),
      ),
      confirmLabel: s.merge,
    }).then((yes) => {
      if (yes) start(withAction(target, 'merge'));
    });
  };

  const press = (): void => {
    if (plan === null || view === null || view.action === null) return;
    if (run !== null || installing !== null) return;
    const action = view.action;
    if (action === 'view') {
      showPullRequest(pullUrl);
      return;
    }
    if (needsHosting(action) && plan.needsConnection) {
      // Once connected the plan is read again and the same press carries on.
      afterConnect.current = () => void refresh(folder).then(() => pressRef.current());
      setDialog('connect');
      return;
    }
    if (view.asksBranch) {
      setDialog('defaultBranch');
      return;
    }
    if (action === 'merge') {
      merge(plan);
      return;
    }
    start(withAction(plan, action, view.newBranch), {
      newBranch: plan.newBranch ? view.newBranch : null,
    });
  };
  const pressRef = useRef(press);
  pressRef.current = press;
  const labelRef = useRef<string | null>(null);
  labelRef.current = view?.label ?? null;
  const readyRef = useRef(false);
  readyRef.current =
    view !== null && view.action !== null && run === null && installing === null && dialog === null;

  // The key and the palette press the action of a thread's header; this one is pressed where it is.
  const headed = threadId !== null;
  useEffect(() => {
    if (!headed) return;
    return setPrimary({
      run: () => pressRef.current(),
      ready: () => readyRef.current,
      label: () => labelRef.current,
    });
  }, [headed]);

  const choose = (answer: DefaultBranchChoice, remember: boolean): void => {
    if (plan === null) return;
    if (remember) {
      void setSetting('ship.defaultBranch', { ...getSetting('ship.defaultBranch'), [key]: answer });
    }
    const branch = answer === 'branch';
    const action = !branch && plan.action === 'commitPushOpen' ? 'commitPush' : plan.action;
    if (action === 'nothing' || action === 'sync') return;
    start(withAction(plan, action, branch), { newBranch: branch });
  };

  const discardAll = (): void => {
    if (status === null) return;
    const created = status.files.filter(
      (file) => file.unstaged === 'untracked' || file.staged === 'added',
    ).length;
    void confirm({
      title: s.discardAllTitle(status.totals.files),
      body: s.discardAllBody(status.totals.added, status.totals.removed, created),
      confirmLabel: s.discard,
      danger: true,
    }).then((yes) => {
      if (!yes) return;
      host
        .call('git.discard', { folder, paths: status.files.map((file) => file.path), hunk: null })
        .then(() => toast({ text: s.discarded }))
        .catch(() => toast({ text: s.couldNot, tone: 'error' }));
    });
  };

  /** Merges it when its checks pass: read in full first, for how the repository lets it be merged. */
  const mergeLater = (): void => {
    if (found === null || threadId === null) return;
    host
      .call('hosting.pullRequest', { repo: found.repo, number: found.number })
      .then((detail) => mergeWhenPassed(threadId, detail, s))
      .catch((error: unknown) => toast({ text: hostFailure(error, s), tone: 'error' }));
  };

  const askSync = (): void => {
    if (plan === null) return;
    target?.send(asked.sync(plan.facts.branch ?? '', plan.facts.upstream ?? ''));
    toast({ text: s.sentToAgent });
  };

  const askAgent = (): void => {
    if (plan === null) return;
    target?.send(resolveWords(plan.facts, asked));
    toast({ text: s.sentToAgent });
  };

  /** Gives up the merge or rebase in progress, once the person has read what goes with it. */
  const abort = (): void => {
    const operation = menu?.abort ?? null;
    if (operation === null) return;
    const word = operationWord(operation);
    void confirm({
      title: s.abortTitle(word),
      body: s.abortBody(word, operation === 'rebase'),
      confirmLabel: s.abort,
      danger: true,
    }).then((yes) => {
      if (!yes) return;
      host
        // What it takes away is kept first, under the thread's name or the project's.
        .call('git.abortOperation', { folder, operation, threadId: threadId ?? key })
        .then(() => toast({ text: s.aborted(word) }))
        .catch((error: unknown) => {
          const held = error instanceof RpcError && error.code === 'git.folder_busy';
          toast({ text: held ? s.folderBusy : s.couldNot, tone: 'error' });
        })
        .finally(() => void refresh(folder));
    });
  };

  if (state === null || plan === null || view === null || menu === null) {
    // The folder cannot be read (removed after a merge): say what is known of its pull request.
    return state?.planError != null && threadId !== null ? <Finished threadId={threadId} /> : null;
  }

  const totals = status?.totals ?? plan.facts.changes;
  const settled = plan.facts.conflicts === 0 && plan.facts.operation === null;
  // Nothing here is the thread's yet: merged from it, what the project folder holds would be twice.
  const own = plan.reason !== 'brought';
  const known = own && work !== null && work.head === head ? work : null;
  const byHost = goesByHost(plan.facts);
  /** The branch its work can be merged into here, while there is something to merge. */
  const home =
    settled && !byHost && known !== null && (totals.files > 0 || (known.ahead ?? 0) > 0)
      ? known.base
      : null;
  /** Merged into its base here, with nothing added since. */
  const wentHome =
    settled && !byHost && totals.files === 0 && known?.ahead === 0 ? known.merged : null;
  const failure: FailureView | null =
    failed && outcome !== null ? failureOf(outcome.result, s) : null;
  const recent = outcome !== null && Date.now() - outcome.at < OUTCOME_MS;
  // "Merged" is both the result and the state that follows it: it is said once.
  const said =
    outcome === null || !recent || (outcome.result.ok && plan.reason === 'merged')
      ? null
      : outcome.result.ok
        ? outcomeText(outcome.result, s)
        : outcome.result.error?.code === 'git.cancelled'
          ? s.cancelled
          : null;

  const laterPossible =
    threadId !== null &&
    plan.reason === 'checksPending' &&
    plan.facts.pullRequest?.checks.state === 'pending' &&
    plan.facts.pullRequest.reviewDecision !== 'reviewRequired' &&
    pendingMerge === null;

  const items = (
    <>
      {menu.agent !== null && target !== null && (
        <MenuItem icon="send" onSelect={askAgent}>
          {menu.agent === 'resolve' ? s.resolveWithAgent : s.menuFinish}
        </MenuItem>
      )}
      {menu.commit && (
        <MenuItem icon="git-commit" onSelect={() => setDialog('commit')}>
          {s.menuCommit}
        </MenuItem>
      )}
      {menu.push && (
        <MenuItem icon="arrow-up" onSelect={() => start(withAction(plan, 'push'))}>
          {s.push}
        </MenuItem>
      )}
      {menu.pull && (
        <MenuItem icon="arrow-down" onSelect={() => start(withAction(plan, 'pull'))}>
          {s.pull}
        </MenuItem>
      )}
      {menu.open !== null && (
        <MenuItem
          icon="git-pull-request-arrow"
          onSelect={() => {
            const action = menu.open;
            if (action !== null) connected(() => start(withAction(plan, action)));
          }}
        >
          {s.open}
        </MenuItem>
      )}
      {home !== null && threadId !== null && (
        <MenuItem icon="git-merge" onSelect={() => void mergeHome(threadId)}>
          {b.mergeInto(home)}
        </MenuItem>
      )}
      {menu.view && !pullInFront && (
        <MenuItem icon="git-pull-request" onSelect={() => showPullRequest(pullUrl)}>
          {s.view}
        </MenuItem>
      )}
      {laterPossible && !pullInFront && (
        <MenuItem icon="git-merge" onSelect={mergeLater}>
          {s.mergeWhenPassed}
        </MenuItem>
      )}
      {pendingMerge !== null && threadId !== null && !pullInFront && (
        <MenuItem icon="x" onSelect={() => void dropPendingMerge(threadId)}>
          {s.keepOpen}
        </MenuItem>
      )}
      {menu.askSync && target !== null && (
        <MenuItem icon="send" onSelect={askSync}>
          {s.menuAskSync}
        </MenuItem>
      )}
      {menu.newBranch && (
        <MenuItem icon="git-branch-plus" onSelect={() => setDialog('branch')}>
          {s.menuNewBranch}
        </MenuItem>
      )}
      {menu.discardAll && (
        <>
          <MenuSeparator />
          <MenuItem icon="trash" tone="danger" onSelect={discardAll}>
            {s.menuDiscardAll}
          </MenuItem>
        </>
      )}
      {menu.abort !== null && (
        <>
          <MenuSeparator />
          <MenuItem icon="undo" tone="danger" onSelect={abort}>
            {s.menuAbort(operationWord(menu.abort))}
          </MenuItem>
        </>
      )}
    </>
  );
  const hasItems =
    (menu.agent !== null && target !== null) ||
    menu.abort !== null ||
    menu.commit ||
    menu.push ||
    menu.pull ||
    menu.open !== null ||
    home !== null ||
    ((menu.view || laterPossible || pendingMerge !== null) && !pullInFront) ||
    (menu.askSync && target !== null) ||
    menu.newBranch ||
    menu.discardAll;

  const fix = failure?.fix ?? null;
  const lacks = fix === 'install' ? installOf(outcome?.result.error?.data) : null;
  const again = outcome?.again ?? null;
  const goOn = (): void => {
    if (lacks === null) return;
    setFailOpen(false);
    void installAndGoOn({
      threadId,
      folder,
      install: lacks,
      ...(threadId === null
        ? {
            run: (root: string, command: string) =>
              runInSight(context, { root, what: { command, title: command } }, null),
          }
        : {}),
      show: (sessionId) => showTerminal(context, sessionId),
      // A push an agent asked for is the agent's to do again.
      again: again ?? (async () => clearOutcome(folder)),
    });
  };

  // With the pull request in front its card has this very step: what is left here is its menu.
  const pullNumber = plan.facts.pullRequest?.number ?? 0;
  const held: QuietState | null =
    pullInFront && (view.action === 'view' || view.action === 'merge')
      ? {
          text: `#${pullNumber}`,
          why: s.pullNumber(pullNumber),
          tone: 'neutral',
          icon: 'git-pull-request',
        }
      : null;
  const quiet = held ?? view.quiet;

  const chipText =
    totals.added + totals.removed === 0 ? (
      <span>{s.filesChip(totals.files)}</span>
    ) : (
      <Counts added={totals.added} removed={totals.removed} />
    );

  return (
    <div className="ship-head" data-ship="head" data-compact={compact ? '' : undefined}>
      {totals.files > 0 && hasPanel && !countedInPanel && (
        <Tooltip label={s.viewChanges}>
          <button
            type="button"
            className="ship-chip"
            data-ship="chip"
            onClick={() => panel.open({ kind: 'changes', scope: 'uncommitted' })}
          >
            {chipText}
          </button>
        </Tooltip>
      )}
      {totals.files > 0 && !hasPanel && (
        <span className="ship-chip" data-static="" data-ship="chip">
          {chipText}
        </span>
      )}

      {said !== null && run === null && (
        <span className="ship-said" role="status" data-ship="outcome">
          <Icon name={outcome?.result.ok ? 'check' : 'x'} size={14} />
          {said}
        </span>
      )}

      {failure !== null && run === null && installing === null && (
        <Popover
          open={failOpen}
          onOpenChange={setFailOpen}
          title={s.whatFailed}
          hideTitle
          align="end"
          trigger={
            <IconButton
              label={s.whatFailed}
              icon="circle-alert"
              size={28}
              className="ship-failed"
              data-ship="failure"
            />
          }
        >
          <div className="ship-failure" data-ship="failure-body">
            <p className="ship-failure-title">{installFailed ? c.installFailed : failure.title}</p>
            {failure.todo !== null && !installFailed && (
              <p className="ship-failure-todo">{failure.todo}</p>
            )}
            {failure.kept.map((line) => (
              <p key={line} className="ship-failure-kept">
                {line}
              </p>
            ))}
            {failure.output !== null && showOutput && (
              <pre className="ship-output" data-ship="output">
                {failure.output}
              </pre>
            )}
            <div className="ship-failure-actions">
              {failure.output !== null && (
                <Button
                  variant="quiet"
                  size={28}
                  data-ship="show-output"
                  onClick={() => setShowOutput((shown) => !shown)}
                >
                  {showOutput ? s.hideOutput : s.showOutput}
                </Button>
              )}
              {installFailed && install.sessionId !== null && (
                <IconButton
                  label={c.showInstall}
                  icon="terminal"
                  size={28}
                  data-ship="install-output"
                  onClick={() => {
                    setFailOpen(false);
                    if (install.sessionId !== null) showTerminal(context, install.sessionId);
                  }}
                />
              )}
              <span className="ship-grow" />
              {fix === 'pull' && menu.pull && (
                <Button
                  variant="outline"
                  size={28}
                  icon="arrow-down"
                  onClick={() => {
                    setFailOpen(false);
                    start(withAction(plan, 'pull'));
                  }}
                >
                  {s.pull}
                </Button>
              )}
              {fix === 'pull' && !menu.pull && menu.askSync && target !== null && (
                <Button
                  variant="outline"
                  size={28}
                  onClick={() => {
                    setFailOpen(false);
                    askSync();
                  }}
                >
                  {s.menuAskSync}
                </Button>
              )}
              {fix === 'connect' && plan.facts.repo !== null && (
                <Button
                  variant="outline"
                  size={28}
                  onClick={() => {
                    setFailOpen(false);
                    afterConnect.current = () => void refresh(folder);
                    setDialog('connect');
                  }}
                >
                  {s.connectGithub}
                </Button>
              )}
              {fix === 'settings' && (
                <Button
                  variant="outline"
                  size={28}
                  onClick={() => {
                    setFailOpen(false);
                    openSettings('git');
                  }}
                >
                  {s.openSettings}
                </Button>
              )}
              {fix === 'viewPullRequest' && (
                <Button
                  variant="outline"
                  size={28}
                  onClick={() => {
                    setFailOpen(false);
                    showPullRequest(pullUrl);
                  }}
                >
                  {s.view}
                </Button>
              )}
              <Button
                variant="quiet"
                size={28}
                onClick={() => {
                  setFailOpen(false);
                  clearOutcome(folder);
                }}
              >
                {s.dismiss}
              </Button>
              {lacks !== null && (
                <Tooltip label={lacks.command}>
                  <Button
                    variant="outline"
                    size={28}
                    icon="download"
                    data-ship="install-go-on"
                    onClick={goOn}
                  >
                    {again === null ? c.installPackages : s.installAndGoOn}
                  </Button>
                </Tooltip>
              )}
            </div>
          </div>
        </Popover>
      )}

      {run !== null ? (
        <span className="ui-split ship-run" role="status" data-ship="run">
          <span className="ui-btn ship-run-label" data-variant="outline" data-size="28">
            <span className="ship-run-in">
              <Spinner size={14} />
              <span data-ship="phase">
                {run.cancelling ? s.cancelling : phaseLabel(run.phase, s)}
              </span>
            </span>
          </span>
          <Tooltip label={s.cancel}>
            <Button
              variant="outline"
              size={28}
              aria-label={s.cancel}
              disabled={run.cancelling}
              data-ship="cancel"
              onClick={() => cancelRun(folder)}
            >
              <Icon name="x" size={12} />
            </Button>
          </Tooltip>
        </span>
      ) : installing !== null ? (
        <span className="ui-split ship-run" role="status" data-ship="install">
          <Tooltip label={c.showInstall}>
            <Button
              variant="outline"
              size={28}
              className="ship-run-label"
              data-press=""
              onClick={() => {
                if (installing.sessionId !== null) showTerminal(context, installing.sessionId);
              }}
            >
              <span className="ship-run-in">
                <Spinner size={14} />
                <span>{installing.state === 'done' ? s.working : s.installing}</span>
              </span>
            </Button>
          </Tooltip>
          <Tooltip label={s.cancel}>
            <Button
              variant="outline"
              size={28}
              aria-label={s.cancel}
              disabled={installing.state === 'done'}
              data-ship="install-stop"
              onClick={() => stopInstall(folder)}
            >
              <Icon name="x" size={12} />
            </Button>
          </Tooltip>
        </span>
      ) : wentHome !== null ? (
        <>
          <span className="ship-quiet" data-tone="ok" data-ship="quiet">
            <Icon name="git-merge" size={14} />
            {b.mergedInto(wentHome.base)}
          </span>
          {threadId !== null && <Archive threadId={threadId} />}
        </>
      ) : view.action === null && home !== null && threadId !== null ? (
        // Nowhere to push it to, or nothing left to push: into its base is the step that is left.
        <SplitButton
          variant="primary"
          size={28}
          icon="git-merge"
          menuLabel={s.moreActions}
          menu={items}
          data-ship="action"
          data-action="mergeHome"
          onClick={() => mergeHome(threadId)}
        >
          {b.mergeInto(home)}
        </SplitButton>
      ) : view.action !== null && held === null ? (
        <SplitButton
          variant={view.action === 'view' || working || pullInFront ? 'outline' : 'primary'}
          size={28}
          icon={view.icon ?? undefined}
          menuLabel={s.moreActions}
          menu={items}
          tip={
            view.tip ??
            (pendingMerge !== null && view.action === 'view'
              ? s.nextWaiting
              : compact
                ? (view.label ?? undefined)
                : undefined)
          }
          data-ship="action"
          data-action={view.action}
          onClick={press}
        >
          {view.label}
        </SplitButton>
      ) : quiet !== null ? (
        <>
          {hasItems ? (
            <Menu align="end" trigger={<QuietControl quiet={quiet} data-ship="more" />}>
              {items}
            </Menu>
          ) : (
            <Tooltip label={quiet.why}>
              <span className="ship-quiet" data-tone={quiet.tone} data-ship="quiet">
                {quiet.icon !== null && <Icon name={quiet.icon} size={14} />}
                {quiet.text}
              </span>
            </Tooltip>
          )}
          {plan.reason === 'merged' && threadId !== null && <Archive threadId={threadId} />}
        </>
      ) : null}

      <CommitDialog
        open={dialog === 'commit'}
        onOpenChange={(open) => setDialog(open ? 'commit' : null)}
        folder={folder}
        plan={plan}
        files={status?.files ?? []}
        onCommit={(next, options) => start(next, options)}
      />
      <NewBranchDialog
        open={dialog === 'branch'}
        onOpenChange={(open) => setDialog(open ? 'branch' : null)}
        folder={folder}
        carries={totals.files > 0}
        onCreated={() => void refresh(folder)}
      />
      <DefaultBranchDialog
        open={dialog === 'defaultBranch'}
        onOpenChange={(open) => setDialog(open ? 'defaultBranch' : null)}
        branch={plan.facts.branch ?? plan.facts.defaultBranch ?? ''}
        onChoose={choose}
      />
      <ConnectDialog
        open={dialog === 'connect'}
        onOpenChange={(open) => setDialog(open ? 'connect' : null)}
        onConnected={() => {
          const then = afterConnect.current;
          afterConnect.current = null;
          then?.();
        }}
      />
    </div>
  );
}
