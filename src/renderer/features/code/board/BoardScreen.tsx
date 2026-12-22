import './board.css';
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { isBeingMade } from '../../../../shared/code';
import { blockedReason, type PullRequestSummary } from '../../../../shared/hosting';
import type { Language } from '../../../../shared/i18n';
import { plainLine } from '../../../../shared/plain';
import type { Project } from '../../../../shared/projects';
import type { PersonRequest, ProviderLimits } from '../../../../shared/sessions';
import type { WaitingTask } from '../../../../shared/work';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { useAsked } from '../../../ui/asked';
import { Button } from '../../../ui/Button';
import { ContextMenu } from '../../../ui/ContextMenu';
import { EmptyState } from '../../../ui/EmptyState';
import { Icon, type IconName } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { MenuItem } from '../../../ui/Menu';
import { RelativeTime } from '../../../ui/RelativeTime';
import { ScrollArea } from '../../../ui/ScrollArea';
import { SplitButton } from '../../../ui/SplitButton';
import { StateMark } from '../../../ui/StateMark';
import { dismissToast, toast } from '../../../ui/Toast';
import { continueAt } from '../../limits';
import { limitStrings } from '../../limits/strings';
import { toastIdOf } from '../../notify/client';
import { clockText } from '../../settings/data/usage-model';
import { useHeaderNames, useSectionVisible } from '../../shell';
import { ConnectDialog } from '../../ship/ConnectDialog';
import { usePendingMerge } from '../../ship/pr/merge';
import { blockedWord } from '../../ship/pr/model';
import { fixLabel, type NextStep } from '../../ship/pr/next';
import { useSent } from '../../ship/pr/sent';
import { type ShipWords, shipStrings } from '../../ship/strings';
import { LapsedCard, RequestCard, ThreadScope } from '../../thread';
import { Elapsed } from '../../thread/Work';
import { useUsage } from '../../usage';
import { archiveThreads, openNew, openThread } from '../actions';
import { checksStrings } from '../checks/strings';
import { groupTitle } from '../compare/model';
import { openGroup } from '../compare/store';
import { projectIdOf, pullRequestGlyph, titleOf } from '../derive';
import { ThreadMenuItems } from '../sidebar/menus';
import { ThreadGlyph } from '../sidebar/ThreadRow';
import { useCodeData } from '../state';
import { codeStrings } from '../strings';
import {
  finishMerge,
  makeFolderAgain,
  movePull,
  reviewThread,
  sendChecks,
  shipThread,
  showPull,
  tryAgain,
} from './actions';
import { mergeHome, undoMerge } from './home';
import { type GroupLine, type Home, type Line, markOf, waysHome } from './model';
import { boardAim, putTasks, useAsk, useBoard, useFreshWork, useTasks } from './store';
import { boardStrings } from './strings';

type Words = (typeof boardStrings)['en'];

const NONE: readonly string[] = [];
const MINUS = '\u2212';

/**
 * Everything in progress, over all projects: what waits for the person first, then what is ready
 * to look at, what is on the code host, what works, and what went home today. Each line does the
 * one thing it needs next; pressing the line opens its thread.
 */
export function BoardScreen() {
  const s = useStrings(boardStrings);
  const c = useStrings(codeStrings);
  const data = useCodeData();
  const board = useBoard();
  const tasks = useTasks();
  const visible = useSectionVisible('code');
  useHeaderNames('code');
  useFreshWork(visible);
  const [connecting, setConnecting] = useState<string | null>(null);
  // The question open under its line. Undefined: the first one that waits, so the next opens as
  // one is answered; null: the person closed it.
  // A list was just started: no question stands open over what it started.
  const [chosen, setChosen] = useState<string | null | undefined>(() =>
    boardAim.get() ? null : undefined,
  );
  const firstAsk = board.needs.find((line) => line.need === 'ask')?.thread.id ?? null;
  const open = chosen === undefined ? firstAsk : chosen;

  const projects = useMemo(
    () => new Map(data.projects.map((project) => [project.id, project])),
    [data.projects],
  );
  const projectOf = (line: Line): Project | undefined =>
    projects.get(projectIdOf(line.thread, line.workspace) ?? '');

  // One function for every line and every drawing, so a line draws for what is its own.
  const onAsk = useCallback((threadId: string, on: boolean) => setChosen(on ? threadId : null), []);
  const onAnswered = useCallback(() => setChosen(undefined), []);
  const line = (entry: Line): ReactNode => (
    <ThreadLine
      key={entry.thread.id}
      line={entry}
      project={projectOf(entry)}
      title={titleOf(entry.thread, entry.workspace, c.newThread)}
      asking={entry.need === 'ask' && open === entry.thread.id}
      // Keys answer only the question the person opened themselves.
      keyboard={chosen === entry.thread.id}
      onAsk={onAsk}
      onAnswered={onAnswered}
      onConnect={setConnecting}
    />
  );
  useEffect(() => boardAim.set(false), []);
  const group = (label: string, lines: readonly Line[], trailing?: ReactNode): ReactNode =>
    lines.length === 0 ? null : (
      <Group label={label} count={lines.length} trailing={trailing}>
        {lines.map(line)}
      </Group>
    );
  const readyCount = board.ready.length + board.compare.length;
  const archivable = board.merged.filter((entry) => entry.thread.archivedAt === null);
  const nothing =
    board.needs.length +
      readyCount +
      board.pull.length +
      board.working.length +
      board.merged.length +
      tasks.waiting.length ===
    0;

  return (
    <div className="code-main">
      <header className="code-head ui-glass" data-weight="bar">
        <div className="code-head-title">
          <h1 className="code-title">{s.needsYou}</h1>
          <span className="board-count">{board.needs.length}</span>
        </div>
      </header>
      {nothing && data.ready ? (
        <EmptyState
          icon="list-checks"
          line={s.empty}
          action={
            <Button size={28} variant="outline" icon="square-pen" onClick={() => openNew()}>
              {s.newThread}
            </Button>
          }
        />
      ) : (
        <ScrollArea className="board" fade>
          <LineMenu>
            {/* The screen's own title is theirs: they stand right under it, unlabelled. */}
            <section className="board-group" aria-label={s.needsYou}>
              {board.needs.length === 0 ? (
                <p className="board-none">{s.nothingWaits}</p>
              ) : (
                board.needs.map(line)
              )}
            </section>
            {readyCount > 0 && (
              <Group label={s.ready} count={readyCount}>
                {board.compare.map((entry) => (
                  <CompareLine
                    key={entry.group.id}
                    entry={entry}
                    title={groupTitle(entry.group, data.threads, c.newThread)}
                    project={projects.get(entry.group.projectId)}
                  />
                ))}
                {board.ready.map(line)}
              </Group>
            )}
            {group(s.pulls, board.pull)}
            {group(s.working, board.working)}
            <Waiting projects={projects} />
            {group(
              s.mergedToday,
              board.merged,
              archivable.length > 1 ? (
                <Button
                  size={24}
                  onClick={() =>
                    archiveThreads(
                      archivable.map((entry) => entry.thread.id),
                      true,
                    )
                  }
                >
                  {s.archiveAll}
                </Button>
              ) : undefined,
            )}
          </LineMenu>
        </ScrollArea>
      )}
      <ConnectDialog
        open={connecting !== null}
        onOpenChange={(on) => {
          if (!on) setConnecting(null);
        }}
        onConnected={() => {
          const threadId = connecting;
          setConnecting(null);
          if (threadId !== null) void shipThread(threadId, () => setConnecting(threadId));
        }}
      />
    </div>
  );
}

/**
 * The lines, with one menu for all of them: it is the menu of the thread whose line was pressed.
 * One per line cost more to make than the line itself.
 */
function LineMenu({ children }: { readonly children: ReactNode }) {
  const [threadId, setThreadId] = useState<string | null>(null);
  const data = useCodeData();
  const thread = threadId === null ? undefined : data.threads.get(threadId);
  /** What is pressed is known before the menu opens; where no thread stands, none does. */
  const aim = (event: SyntheticEvent<HTMLDivElement>): void => {
    const target = event.target as Element;
    const line = event.currentTarget.contains(target)
      ? target.closest<HTMLElement>('.board-item[data-thread]')
      : null;
    if (line?.dataset.thread === undefined) event.stopPropagation();
    else setThreadId(line.dataset.thread);
  };
  return (
    <ContextMenu
      menu={
        thread !== undefined && (
          <ThreadMenuItems
            thread={thread}
            workspace={data.workspaces.get(thread.id)}
            together={NONE}
          />
        )
      }
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only carries the arrow keys from line to line, and the menu */}
      <div
        className="board-grid"
        onKeyDown={onArrows}
        onContextMenuCapture={aim}
        onTouchStartCapture={aim}
      >
        {children}
      </div>
    </ContextMenu>
  );
}

/** Up and Down go from line to line, as in every list. */
function onArrows(event: KeyboardEvent<HTMLDivElement>): void {
  const { key } = event;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
  const target = event.target as HTMLElement;
  if (!target.classList.contains('board-hit')) return;
  const hits = [...event.currentTarget.querySelectorAll<HTMLElement>('.board-hit')];
  const next = hits[hits.indexOf(target) + (key === 'ArrowDown' ? 1 : -1)];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

function Group({
  label,
  count,
  trailing,
  children,
}: {
  readonly label: string;
  readonly count: number;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="board-group" aria-label={label}>
      <h2 className="board-label">
        <span>{label}</span>
        <span className="board-count">{count}</span>
        {trailing !== undefined && <span className="board-label-end">{trailing}</span>}
      </h2>
      {children}
    </section>
  );
}

interface RowProps {
  readonly lead: ReactNode;
  readonly title: string;
  readonly note: ReactNode;
  readonly place: string | undefined;
  readonly counts?: { readonly added: number; readonly removed: number } | null;
  readonly time: ReactNode;
  readonly acts: ReactNode;
  readonly onOpen?: () => void;
  readonly quiet?: boolean;
}

/** One line, in the columns every line of the board shares. */
function BoardRow({ lead, title, note, place, counts, time, acts, onOpen, quiet }: RowProps) {
  const words = (
    <>
      <span className="board-lead">{lead}</span>
      <span className="board-title">{title}</span>
      <span className="board-note">{note}</span>
      <span className="board-place">{place}</span>
    </>
  );
  return (
    <div className="board-row" data-quiet={quiet ? '' : undefined}>
      {onOpen === undefined ? (
        <span className="board-hit" data-static="">
          {words}
        </span>
      ) : (
        <button type="button" className="board-hit" onClick={onOpen}>
          {words}
        </button>
      )}
      <span className="board-counts">
        {counts != null && counts.added > 0 && <span className="code-add">+{counts.added}</span>}
        {counts != null && counts.removed > 0 && (
          <span className="code-del">
            {MINUS}
            {counts.removed}
          </span>
        )}
      </span>
      <span className="board-time">{time}</span>
      <span className="board-acts">{acts}</span>
    </div>
  );
}

/**
 * The mark of a line: the thread's own, as its row in the sidebar has it. What only this screen
 * knows (failed checks here, a merge left half done, work that went home) has its own.
 */
function Lead({ line }: { readonly line: Line }) {
  const { thread, workspace, work, need, stage } = line;
  if (need === 'checks' || need === 'unfinished') return <StateMark state={markOf(need)} />;
  if (stage === 'merged') return <Icon name="git-merge" size={12} />;
  // Work to look at, committed or not, in a pull request already or not: one mark for the group.
  if (stage === 'ready') return <Icon name="file-diff" size={12} />;
  return (
    <ThreadGlyph
      thread={thread}
      workspace={workspace}
      pullRequest={work?.pull == null ? undefined : pullRequestGlyph(work.pull)}
    />
  );
}

/** Where a pull request stands, in the words of its own card. */
function pullWords(step: NextStep, pull: PullRequestSummary, s: ShipWords): string {
  switch (step.kind) {
    case 'fix':
      return step.work.conflicts
        ? s.nextConflicts(pull.baseBranch)
        : step.work.checks.length > 0
          ? s.nextChecksFailed(step.work.checks.length)
          : s.blockedChangesRequested;
    case 'ready':
      return s.blockedDraft;
    case 'update':
      return s.nextBehind(pull.baseBranch);
    case 'whenPassed':
      return s.nextChecksRunning;
    case 'waiting':
      return s.nextWaiting;
    case 'merge':
      return s.nextReady;
    default:
      return blockedWord(blockedReason(pull) ?? 'blocked', s);
  }
}

/** What presses it on; null when the next step is someone else's. */
function pullAct(step: NextStep, s: ShipWords): string | null {
  switch (step.kind) {
    case 'fix':
      return fixLabel(step.work, false, s);
    case 'ready':
      return s.readyForReview;
    case 'update':
      return s.updateBranch;
    case 'whenPassed':
      return s.mergeWhenPassed;
    case 'merge':
      return s.merge;
    default:
      return null;
  }
}

type ChecksStrings = (typeof checksStrings)['en'];

const failedWords = (names: readonly string[], c: ChecksStrings): string =>
  `${c.failed(names.length)} · ${names.join(', ')}`;

/** What is asked, in the tool's own words: a question's own, not the name it gives the asking. */
function askedWords(ask: PersonRequest | null): string | null {
  if (ask === null) return null;
  const prompt = ask.type === 'question' ? ask.questions[0]?.prompt.trim() : undefined;
  return prompt === undefined || prompt === '' ? ask.title : prompt;
}

/** What a line says after its title: why it is where it is. */
function noteOf(
  line: Line,
  asked: string | null,
  atLimit: boolean,
  s: Words,
  c: ChecksStrings,
  ship: ShipWords,
): string {
  const { thread, work, workspace, need, stage, step } = line;
  const pull = work?.pull ?? null;
  const base = pull?.baseBranch ?? work?.base ?? '';
  switch (need) {
    case 'ask':
      return asked ?? s.asks;
    case 'failed':
      return atLimit ? s.atLimit : s.lastTurnFailed;
    case 'folder':
      return s.folderNotMade;
    case 'unfinished':
      return s.halfMerged;
    case 'checks':
      return failedWords(work?.checks?.failed ?? [], c);
    default:
      break;
  }
  if (pull !== null && step !== null && step.kind !== 'ship') {
    return s.pull(pull.number, pullWords(step, pull, ship));
  }
  if (stage === 'merged') {
    if (pull?.state === 'merged') return s.pull(pull.number, s.mergedInto(pull.baseBranch));
    return s.mergedInto(work?.merged?.base ?? base);
  }
  if (stage === 'working' && workspace !== undefined && isBeingMade(workspace)) return s.preparing;
  if (stage === 'working' && thread.state !== 'running') return s.goesOnAtReset;
  const said = plainLine(thread.preview ?? '');
  if (stage === 'working') return said;
  const checks = work?.checks ?? null;
  if (checks?.state === 'running') return s.checking;
  if (checks !== null && checks.state === 'done') {
    return checks.failed.length === 0 ? c.passed : failedWords(checks.failed, c);
  }
  return said;
}

interface ThreadLineProps {
  readonly line: Line;
  readonly title: string;
  readonly project: Project | undefined;
  /** Its question is open under it. */
  readonly asking: boolean;
  readonly keyboard: boolean;
  readonly onAsk: (threadId: string, open: boolean) => void;
  readonly onAnswered: () => void;
  readonly onConnect: (threadId: string) => void;
}

const ThreadLine = memo(function ThreadLine({
  line,
  title,
  project,
  asking,
  keyboard,
  onAsk,
  onAnswered,
  onConnect,
}: ThreadLineProps) {
  const s = useStrings(boardStrings);
  const c = useStrings(codeStrings);
  const { thread, workspace, work, need, stage } = line;
  const checksWords = useStrings(checksStrings);
  const ship = useStrings(shipStrings);
  // Told already to go in once its checks pass: nothing more to press here.
  const later = usePendingMerge(line.step?.kind === 'whenPassed' ? thread.id : null);
  const shown: Line = later === null ? line : { ...line, step: { kind: 'waiting' } };
  // What it was asking when the app closed is asked again or answered here too, on its own card.
  const lapsed = thread.lapsed?.requestId ?? null;
  const ask = useAsk(thread.id, need === 'ask' ? (thread.pendingRequestId ?? lapsed) : null);
  const couldNot = (error: unknown): void => {
    const text = s.couldNot(error instanceof Error ? error.message : String(error));
    toast({ text, tone: 'error' });
  };
  const { limits } = useUsage();
  const usage = limits?.find((entry) => entry.providerId === thread.providerId);
  const atLimit = usage?.state === 'reached' || usage?.refusal != null;
  const lifts = atLimit ? Math.max(0, ...fullWindows(usage)) : 0;
  const pull = work?.pull ?? null;
  const counts = workspace?.changes ?? work?.folder ?? null;
  // Its tips and the menu of its chevron are made as the person comes to it.
  const asked = useAsked<HTMLDivElement>();

  return (
    <div
      {...asked.line}
      className="board-item"
      data-thread={thread.id}
      data-stage={stage}
      data-need={need ?? undefined}
    >
      <BoardRow
        lead={<Lead line={line} />}
        title={title}
        // Open under the line, the question is said there and not twice.
        note={
          asking && ask !== null
            ? ''
            : noteOf(shown, askedWords(ask), atLimit, s, checksWords, ship)
        }
        place={project?.name ?? (thread.scope.kind === 'scratch' ? c.noProject : undefined)}
        counts={counts}
        time={
          stage === 'working' && thread.state === 'running' ? (
            <Elapsed since={line.at} />
          ) : (
            <RelativeTime date={line.at} tip={asked.made} />
          )
        }
        onOpen={() =>
          stage === 'pull' && pull !== null ? showPull(thread.id) : openThread(thread.id)
        }
        acts={
          <Acts
            line={shown}
            title={title}
            hosted={project?.git.repo != null}
            asking={asking}
            lifts={lifts > Date.now() ? lifts : null}
            made={asked.made}
            onAsk={(on) => onAsk(thread.id, on)}
            onConnect={() => onConnect(thread.id)}
          />
        }
      />
      {asking && ask !== null && <Quiet threadId={thread.id} />}
      {asking && ask !== null && (
        <div className="board-ask">
          <ThreadScope cwd={workspace?.folder ?? thread.cwd}>
            {ask.id === lapsed ? (
              <LapsedCard
                key={ask.id}
                request={ask}
                onAct={(act, answer, via) => {
                  const settled = { threadId: thread.id, requestId: ask.id, act, answer, via };
                  host.call('sessions.settleLapsed', settled).then(onAnswered, couldNot);
                }}
              />
            ) : (
              <RequestCard
                key={ask.id}
                request={ask}
                keyboard={keyboard}
                autoFocus={keyboard}
                onAnswer={(answer, via) => {
                  const given = { threadId: thread.id, requestId: ask.id, answer, via };
                  host.call('sessions.answer', given).then(onAnswered, couldNot);
                }}
              />
            )}
          </ThreadScope>
        </div>
      )}
    </div>
  );
});

interface ActsProps {
  readonly line: Line;
  readonly title: string;
  /** The project's repository is on the code host the app talks to. */
  readonly hosted: boolean;
  readonly asking: boolean;
  /** What works behind its buttons is there (`useAsked`). */
  readonly made: boolean;
  /** When the plan's limit that stopped it resets; null when none did, or nobody knows. */
  readonly lifts: number | null;
  readonly onAsk: (open: boolean) => void;
  readonly onConnect: () => void;
}

/** While a question is open here, the notice that says the same thread waits steps aside. */
function Quiet({ threadId }: { readonly threadId: string }) {
  const visible = useSectionVisible('code');
  useEffect(() => {
    if (!visible) return;
    const id = toastIdOf({ kind: 'thread', threadId });
    dismissToast(id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = host.on('notify.shown', ({ target }) => {
      if (target?.kind === 'thread' && target.threadId === threadId) {
        timer = setTimeout(() => dismissToast(id));
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [threadId, visible]);
  return null;
}

/** When each window that is used up resets. */
const fullWindows = (usage: ProviderLimits | undefined): number[] =>
  (usage?.windows ?? []).flatMap((window) =>
    window.usedPercent >= 100 && window.resetsAt !== null ? [window.resetsAt] : [],
  );

const HOME_ICON: Readonly<Record<Home, IconName>> = {
  open: 'git-pull-request-arrow',
  push: 'arrow-up',
  merge: 'git-merge',
};

/** The one thing the line needs next, by its name; what else moves it on is behind the chevron. */
function Acts({ line, title, hosted, asking, made, lifts, onAsk, onConnect }: ActsProps) {
  const s = useStrings(boardStrings);
  const limits = useStrings(limitStrings);
  const language = useLanguage();
  const ship = useStrings(shipStrings);
  const { thread, work, need, stage, step } = line;
  const id = thread.id;
  const pull = work?.pull ?? null;
  const sent = useSent(`${id}#${pull?.number ?? ''}`);
  const act = (label: string, run: () => unknown): ReactNode => (
    <Button size={28} variant="outline" onClick={run}>
      {label}
    </Button>
  );

  switch (need) {
    case 'ask':
      return (
        <Button
          size={28}
          variant={asking ? 'quiet' : 'outline'}
          aria-expanded={asking}
          onClick={() => onAsk(!asking)}
        >
          {asking ? s.close : s.answer}
        </Button>
      );
    case 'failed':
      // At its plan's limit the same message would fail again: it goes on when the limit lifts.
      return lifts === null
        ? act(s.tryAgain, () => tryAgain(id))
        : act(limits.continueAt(clockText(lifts, Date.now(), language)), () =>
            continueAt(id, lifts),
          );
    case 'folder':
      return act(s.tryAgain, () => makeFolderAgain(id));
    case 'unfinished':
      return act(s.resolveWithAgent, () => finishMerge(id));
    case 'checks':
      return act(s.sendToAgent, () => sendChecks(id, work?.checks?.turnId ?? ''));
    default:
      break;
  }
  if (stage === 'pull' && pull === null) {
    return (
      <Button size={28} onClick={() => showPull(id)}>
        {s.view}
      </Button>
    );
  }
  if (pull !== null && step !== null && step.kind !== 'ship') {
    // Handed to the agent, and the pull request stands where it stood then.
    const again = step.kind === 'fix' && sent !== null && sent.head === pull.headSha;
    const label = again ? ship.sendAgain : pullAct(step, ship);
    return label !== null ? (
      act(label, () => movePull(id, pull, step.kind))
    ) : (
      <Button size={28} onClick={() => showPull(id)}>
        {s.view}
      </Button>
    );
  }
  if (stage === 'merged') {
    const merged = work?.merged ?? null;
    return (
      <>
        {merged !== null && pull?.state !== 'merged' && (
          <span className="board-aside">
            <IconButton
              size={28}
              icon="undo"
              label={s.undoMerge}
              tip={made}
              data-later="undo"
              onClick={() => undoMerge(merged.id, merged.base)}
            />
          </span>
        )}
        {thread.archivedAt === null && (
          <Button size={28} onClick={() => archiveThreads([id], true)}>
            {s.archive}
          </Button>
        )}
      </>
    );
  }
  if (stage !== 'ready') return null;

  const label = (way: Home): string =>
    way === 'open' ? s.openPull : way === 'push' ? s.push : s.mergeInto(work?.base ?? '');
  const run = (way: Home): unknown => (way === 'merge' ? mergeHome(id) : shipThread(id, onConnect));
  const [first, ...rest] = waysHome(line, hosted);
  return (
    <>
      <span className="board-aside">
        <Button size={28} onClick={() => reviewThread(line)}>
          {s.review}
        </Button>
      </span>
      {first === undefined ? null : rest.length === 0 ? (
        act(label(first), () => run(first))
      ) : (
        <SplitButton
          variant="outline"
          size={28}
          later={!made}
          menuLabel={s.moreFor(title)}
          menu={rest.map((way) => (
            <MenuItem key={way} icon={HOME_ICON[way]} onSelect={() => void run(way)}>
              {label(way)}
            </MenuItem>
          ))}
          onClick={() => run(first)}
        >
          {label(first)}
        </SplitButton>
      )}
    </>
  );
}

/** One request on several tools, all its runs at rest: they are looked at side by side. */
function CompareLine({
  entry,
  title,
  project,
}: {
  readonly entry: GroupLine;
  readonly title: string;
  readonly project: Project | undefined;
}) {
  const s = useStrings(boardStrings);
  const { group, at } = entry;
  const open = (): void => openGroup(group.id);
  const asked = useAsked<HTMLDivElement>();
  return (
    <div {...asked.line} className="board-item" data-group={group.id}>
      <BoardRow
        lead={<Icon name="git-compare" size={12} />}
        title={title}
        note={s.compareRuns(group.runs.length)}
        place={project?.name}
        time={<RelativeTime date={at} tip={asked.made} />}
        onOpen={open}
        acts={
          <Button size={28} variant="outline" onClick={open}>
            {s.compare}
          </Button>
        }
      />
    </div>
  );
}

const drop = (ids: readonly string[]): Promise<void> =>
  host.call('work.dropTasks', { ids }).then(putTasks, () => undefined);

function holdWords(
  hold: NonNullable<ReturnType<typeof useTasks>['hold']>,
  tool: string,
  language: Language,
  s: Words,
): string {
  if (hold.kind === 'failures') return s.listStopped;
  if (hold.kind === 'notReady') return s.listNotReady(tool);
  return s.listAtLimit(
    tool,
    hold.resetsAt === null ? null : clockText(hold.resetsAt, Date.now(), language),
  );
}

/** The tasks of a list that have no thread yet, and why none of them starts when none does. */
function Waiting({ projects }: { readonly projects: ReadonlyMap<string, Project> }) {
  const s = useStrings(boardStrings);
  const language = useLanguage();
  const { waiting, hold } = useTasks();
  const { providers } = useCodeData();
  if (waiting.length === 0) return null;
  const toolId = hold === null || hold.kind === 'failures' ? null : hold.providerId;
  const tool = providers.find((provider) => provider.id === toolId)?.name ?? '';
  return (
    <Group
      label={s.waiting}
      count={waiting.length}
      trailing={
        <>
          {hold !== null && (
            <span className="board-hold">{holdWords(hold, tool, language, s)}</span>
          )}
          {hold?.kind === 'failures' && (
            <Button
              size={24}
              onClick={() => host.call('work.resumeTasks').then(putTasks, () => undefined)}
            >
              {s.goOn}
            </Button>
          )}
          {waiting.length > 1 && (
            <Button size={24} onClick={() => drop(waiting.map((task) => task.id))}>
              {s.clearList}
            </Button>
          )}
        </>
      }
    >
      {waiting.map((task, index) => (
        <TaskLine
          key={task.id}
          task={task}
          note={index === 0 && hold === null ? s.startsNext : ''}
          place={projects.get(task.projectId)?.name}
        />
      ))}
    </Group>
  );
}

function TaskLine({
  task,
  note,
  place,
}: {
  readonly task: WaitingTask;
  readonly note: string;
  readonly place: string | undefined;
}) {
  const s = useStrings(boardStrings);
  const asked = useAsked<HTMLDivElement>();
  return (
    <div {...asked.line} className="board-item" data-task={task.id}>
      <BoardRow
        quiet
        lead={<StateMark state="waiting" />}
        title={task.title}
        note={note}
        place={place}
        time={null}
        acts={
          <IconButton
            size={28}
            icon="x"
            label={s.takeOff}
            tip={asked.made}
            data-later="drop"
            onClick={() => drop([task.id])}
          />
        }
      />
    </div>
  );
}
