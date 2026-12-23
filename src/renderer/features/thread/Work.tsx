/**
 * How the answer got there: one quiet gray line per action. A line opens to
 * its detail; when the turn is over, the lines of a group fold into one.
 */
import { Collapsible } from '@base-ui/react/collapsible';
import { memo, type ReactNode } from 'react';
import { pathsFromFolder } from '../../../shared/paths';
import type { ToolCall, ToolCategory } from '../../../shared/sessions';
import { actionName, repeatsAction } from '../../../shared/wording';
import { useStrings } from '../../lib/i18n';
import { Icon, type IconName } from '../../ui/Icon';
import { MiddleTruncate } from '../../ui/Row';
import { useCalm } from './calm';
import { useSeconds } from './clock';
import { type ThreadActions, type ToolWords, useThread } from './context';
import { PathText, ToolDetailView } from './Detail';
import { formatDuration, formatElapsed, MINUS } from './format';
import { useItemText } from './live';
import { asFileRef } from './markdown/paths';
import { CallMedia, GroupMedia } from './media/Parts';
import { type ReasoningItem, stepCount, type WorkItem, type WorkNode } from './model';
import { Shimmer, WorkingIndicator } from './motif';
import { useToggle } from './open-state';
import { PlanList } from './Plan';
import { signOf } from './phase';
import { askedOf, settledLine } from './request-line';
import { type ThreadStrings, threadStrings } from './strings';

const GLYPH: Readonly<Record<ToolCategory, IconName>> = {
  command: 'terminal',
  edit: 'pencil',
  read: 'file-text',
  search: 'search',
  fetch: 'globe',
  browser: 'app-window',
  agent: 'sub-agent',
  todo: 'list-checks',
  other: 'wrench',
};

type Strings = ThreadStrings;

/** Seconds since `since`, ticking once a second, in tabular numerals. */
export function Elapsed({ since }: { readonly since: number }) {
  const now = useSeconds(true);
  return <span className="th-row-result">{formatElapsed(now - since)}</span>;
}

/**
 * The clock of a running turn: right after the sign at the head of its line, where the turn's
 * own time stands once it has ended, so it is read in one place from the first second to the
 * last. In tabular figures, so nothing after it moves as it counts.
 */
export function TurnClock({ since }: { readonly since: number }) {
  const now = useSeconds(true);
  return (
    // Not read out: a clock in a status line would be said again every second.
    <span className="th-clock" aria-hidden="true">
      {formatElapsed(now - since)}
    </span>
  );
}

interface RowView {
  readonly icon: IconName;
  readonly name: string;
  readonly target: ReactNode;
  readonly mono: boolean;
  readonly result: ReactNode;
  readonly bad: boolean;
  /** What the person answered, after the target. */
  readonly said?: string | null;
  /**
   * A settled request: its verdict and what it was about are two things, set apart as its
   * answer is ("Started · Plan: Add a notes file", "Answered · Which color? · Blue").
   */
  readonly apart?: boolean;
}

function toolResult(
  tool: ToolCall,
  s: Strings,
  stopped: boolean,
): { result: ReactNode; bad: boolean } {
  const { detail } = tool;
  if (tool.status === 'denied') return { result: s.denied, bad: false };
  // Stopped by the person: said, but not as a failure.
  if (stopped) return { result: s.stopped, bad: false };
  if (detail?.type === 'command' && detail.exitCode !== null && detail.exitCode !== 0) {
    return { result: s.exitCode(detail.exitCode), bad: true };
  }
  if (tool.status === 'failed') return { result: s.failed, bad: true };
  if (tool.status === 'running') return { result: null, bad: false };
  if (detail?.type === 'edit' && (detail.added > 0 || detail.removed > 0)) {
    return {
      result: (
        <>
          <span className="th-add">+{detail.added}</span>{' '}
          <span className="th-del">
            {MINUS}
            {detail.removed}
          </span>
        </>
      ),
      bad: false,
    };
  }
  if (detail?.type === 'search' && detail.matches !== null) {
    return { result: s.matches(detail.matches), bad: false };
  }
  const took = tool.endedAt === null ? 0 : tool.endedAt - tool.startedAt;
  return { result: took >= 1000 ? formatDuration(took) : null, bad: false };
}

function describe(
  item: WorkItem,
  s: Strings,
  active: boolean,
  stopped: boolean,
  words: ToolWords | null,
  cwd: string | null,
): RowView {
  switch (item.kind) {
    case 'tool': {
      const { tool } = item;
      if (words !== null) {
        return {
          icon: GLYPH[tool.category],
          name: words.name,
          target: words.target,
          mono: false,
          ...(words.result === undefined
            ? toolResult(tool, s, stopped)
            : { result: words.result, bad: false }),
        };
      }
      const path =
        tool.detail?.type === 'edit' || tool.detail?.type === 'read' ? tool.detail.path : null;
      // A title that only repeats the action is not said a second time.
      const title = repeatsAction(tool.name, tool.title) ? '' : tool.title;
      return {
        icon: GLYPH[tool.category],
        name: actionName(tool.name),
        // A path is written from the thread's folder (the whole of it on hover).
        target:
          title === '' ? null : path !== null ? (
            <PathText path={path.trim() === '' ? title : path} />
          ) : (
            title
          ),
        mono: tool.category === 'command' || tool.detail?.type === 'search',
        ...toolResult(tool, s, stopped),
      };
    }
    case 'reasoning':
      return {
        icon: 'brain',
        name:
          item.streaming && active
            ? s.thinking
            : item.durationMs !== null && item.durationMs >= 1000
              ? s.thoughtFor(formatDuration(item.durationMs))
              : s.thought,
        target: null,
        mono: false,
        result: null,
        bad: false,
      };
    case 'plan': {
      const done = item.steps.filter((step) => step.status === 'done').length;
      const current = item.steps.find((step) => step.status === 'active');
      return {
        icon: 'list-checks',
        name: s.plan,
        target: current?.text ?? null,
        mono: false,
        result: item.steps.length === 0 ? null : s.planProgress(done, item.steps.length),
        bad: false,
      };
    }
    case 'request': {
      const line = settledLine(item.request, s);
      return {
        // An allowed ask keeps the ask's own mark, the shield, with a check in it.
        icon:
          line.outcome === 'allowed'
            ? item.request.type === 'approval'
              ? 'ask-allowed'
              : 'check'
            : line.outcome === 'answered'
              ? 'check'
              : 'x',
        name: line.verdict,
        target: line.whole
          ? null
          : pathsFromFolder(askedOf(item.request) ?? item.request.title, cwd),
        mono: false,
        result: null,
        bad: false,
        said: line.answer,
        apart: true,
      };
    }
  }
}

/** Where a step that only names a place goes on a press: the file it read, the page it fetched. */
function placeOf(tool: ToolCall, actions: ThreadActions): (() => void) | null {
  const { detail } = tool;
  if (detail?.type === 'read' && detail.path.trim() !== '' && actions.onOpenFile !== undefined) {
    const open = actions.onOpenFile;
    const ref = asFileRef(detail.path) ?? { path: detail.path, line: null, column: null };
    return () => open(ref);
  }
  if (
    detail?.type === 'fetch' &&
    /^https?:\/\//i.test(detail.url) &&
    actions.onOpenLink !== undefined
  ) {
    const open = actions.onOpenLink;
    return () => open(detail.url);
  }
  return null;
}

function holds(node: WorkNode, id: string): boolean {
  return node.children.some((child) => child.item.id === id || holds(child, id));
}

export interface WorkRowProps {
  readonly node: WorkNode;
  /** The turn this row belongs to is running. */
  readonly live?: boolean;
  /** The item that carries the working indicator, if it is this row or under it. */
  readonly activeId?: string | null;
  /** What the tool says it is doing right now; shown on the active row. */
  readonly activity?: string | null;
  /*
   * The variants below are for a conversation that folds its steps (an agent's). A thread in
   * Code passes none of them and draws every row as it always did.
   */
  /** In place of the glyph: what the row is about (a site's own icon). */
  readonly lead?: ReactNode;
  /** Right before the target: what it names (a site's own icon before the site's name). */
  readonly mark?: ReactNode;
  /** After the target, in the second ink: "3 times", "after 2 tries". */
  readonly note?: string | null;
  /** In place of the row's own outcome at its end; `null` says nothing there. */
  readonly result?: ReactNode;
  /**
   * Steps this row stands for besides its own: the same act done before it, tries that
   * failed before it worked, the asks before the one that settled. Opened, they come first.
   */
  readonly earlier?: readonly WorkNode[];
  /** A settled request: how it ended, in place of the verdict its choice gives ("No answer"). */
  readonly verdict?: string;
  /** A thought: its first line, in place of its name, in the second ink. */
  readonly line?: string;
  /**
   * What the row names gives way before its last character, never right after a stop
   * ("¿Abrir tickets…?"), and is said whole on hover when cut: a narrow column may cut it.
   */
  readonly titled?: boolean;
}

/** How much of a titled target's end always stays: its closing mark ("¿Abrir tickets…?"). */
const TARGET_KEEP = 1;

/** One action: glyph, the tool's own name, the target, a compact result. Opens to its detail. */
export const WorkRow = memo(function WorkRow({
  node,
  live = false,
  activeId = null,
  activity = null,
  lead,
  mark,
  note = null,
  result,
  earlier,
  verdict,
  line: thought,
  titled = false,
}: WorkRowProps) {
  const s = useStrings(threadStrings);
  const { showReasoning, actions, cwd = null, foldSteps = false } = useThread();
  const { item } = node;
  const words = item.kind === 'tool' ? (actions.toolWords?.(item.tool) ?? null) : null;
  const active = item.id === activeId && words?.waits !== true;
  const inside = activeId !== null && item.id !== activeId && holds(node, activeId);
  const [chosen, setChosen] = useToggle(item.id);
  const described = describe(item, s, active, node.stopped === true, words, cwd);
  const view: RowView = {
    ...described,
    ...(verdict !== undefined && item.kind === 'request' ? { name: verdict } : {}),
    ...(thought !== undefined && item.kind === 'reasoning' ? { name: thought } : {}),
    ...(result === undefined ? {} : { result }),
  };

  let panel: ReactNode = null;
  if (item.kind === 'tool') {
    const { tool } = item;
    const took = tool.endedAt === null ? null : tool.endedAt - tool.startedAt;
    const nested = node.children.length > 0 && (
      <div className="th-nested">
        {node.children.map((child) => (
          <WorkRow
            key={child.item.id}
            node={child}
            live={live}
            activeId={activeId}
            activity={activity}
          />
        ))}
      </div>
    );
    // A sub-agent's detail is often only its task again, which the row already says. So is a
    // search's, when the row carries its query and its count: there is nothing to open. A file
    // read and a page fetched are only their own address: a press goes there (`placeOf`).
    const repeats =
      (words === null && (tool.detail?.type === 'read' || tool.detail?.type === 'fetch')) ||
      (tool.detail?.type === 'generic' &&
        node.children.length > 0 &&
        tool.detail.output === null &&
        tool.detail.input.trim() === tool.title.trim()) ||
      (tool.detail?.type === 'search' &&
        words === null &&
        typeof view.target === 'string' &&
        view.target.trim() === tool.detail.query.trim() &&
        (tool.detail.matches === null || (tool.status === 'done' && node.stopped !== true)));
    // A step in the caller's words opens to words too: what was sent and what came back,
    // never the tool's identifier or its input as data. Nothing more to say: it does not open.
    const said = words?.said ?? [];
    const detail =
      words !== null
        ? said.length > 0 && (
            <div className="th-detail th-said">
              {said.map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one call never move
                <div key={index} className="th-said-line">
                  <span className="th-well-label">{line.label}</span>
                  <div className="th-said-text">{line.text}</div>
                </div>
              ))}
            </div>
          )
        : tool.detail !== null &&
          !repeats && (
            <div className="th-detail">
              <ToolDetailView
                detail={tool.detail}
                itemId={item.id}
                running={tool.status === 'running'}
                durationMs={took}
                asked={tool.status === 'denied'}
              />
            </div>
          );
    // What the call saw or made, larger than in the row under the group.
    const media = tool.media !== undefined && tool.media.length > 0 && (
      <div className="th-detail">
        <CallMedia media={tool.media} />
      </div>
    );
    if (nested !== false || detail !== false || media !== false) {
      panel = (
        <>
          {nested}
          {media}
          {detail}
        </>
      );
    }
  } else if (item.kind === 'reasoning') {
    // A thought whose first line is the row has nothing more to open when that is all of it.
    if (showReasoning && item.text.trim() !== '' && item.text.trim() !== thought?.trim()) {
      panel = (
        <div className="th-detail">
          <ThoughtText item={item} />
        </div>
      );
    }
  } else if (item.kind === 'plan') {
    if (item.steps.length > 0) panel = <PlanList steps={item.steps} />;
  } else if (item.request.detail !== null) {
    panel = (
      <div className="th-detail">
        <ToolDetailView detail={item.request.detail} asked />
      </div>
    );
  }

  // What it stands for besides itself comes first when it is opened.
  if (earlier !== undefined && earlier.length > 0) {
    const behind = (
      <div className="th-nested" data-earlier="">
        {earlier.map((before) => (
          <WorkRow key={before.item.id} node={before} />
        ))}
      </div>
    );
    panel = (
      <>
        {behind}
        {panel}
      </>
    );
  }

  // A call that started a sub-agent opens that sub-agent's own view, in the thread's place.
  const openAgent =
    words === null &&
    item.kind === 'tool' &&
    item.tool.category === 'agent' &&
    item.tool.parentItemId === null
      ? actions.onOpenAgent
      : undefined;
  // A file read or a page fetched has nothing under it but its own address: the row goes to it.
  const place =
    words === null && panel === null && item.kind === 'tool' ? placeOf(item.tool, actions) : null;
  const go = openAgent !== undefined ? () => openAgent(item.id) : place;

  const line = (
    <>
      <span className="th-row-lead">
        {active ? (
          <WorkingIndicator pattern={signOf(item)} />
        ) : (
          <>
            {lead === undefined ? (
              <Icon name={view.icon} size={14} className="th-glyph" />
            ) : (
              <span className="th-glyph th-lead">{lead}</span>
            )}
            {(panel !== null || go !== null) && (
              <Icon name="chevron-right" size={12} className="th-chevron" />
            )}
          </>
        )}
      </span>
      <span className="th-row-name">
        {active && item.kind === 'reasoning' ? <Shimmer>{view.name}</Shimmer> : view.name}
      </span>
      {view.target !== null && (
        <span className="th-row-target" data-mono={view.mono ? '' : undefined}>
          {view.apart === true && <i aria-hidden="true">·</i>}
          {mark !== undefined && <span className="th-mark">{mark}</span>}
          {titled && typeof view.target === 'string' ? (
            <MiddleTruncate text={view.target} keep={TARGET_KEEP} words className="th-row-mid" />
          ) : (
            view.target
          )}
        </span>
      )}
      {view.said !== undefined && view.said !== null && view.said !== '' && (
        // "Answered · Which color? · Blue": the answer is set apart from the question it answers.
        <span className="th-row-said">
          <i aria-hidden="true">·</i>
          {view.said}
        </span>
      )}
      {note !== null && note !== '' && <span className="th-row-note">{note}</span>}
      <span className="th-row-fill" />
      {active && activity !== null && activity !== '' && (
        <span className="th-row-text">{activity}</span>
      )}
      {active
        ? // Folded, the turn's seconds are the status chip's: they are not said twice.
          !foldSteps && <Elapsed since={item.kind === 'tool' ? item.tool.startedAt : item.at} />
        : view.result !== null && <span className="th-row-result">{view.result}</span>}
    </>
  );

  if (go !== null) {
    return (
      <button
        type="button"
        className="th-row"
        data-tone={view.bad ? 'bad' : undefined}
        data-opens=""
        onClick={go}
      >
        {line}
      </button>
    );
  }
  if (panel === null) {
    return (
      <div
        className="th-row"
        data-tone={view.bad ? 'bad' : undefined}
        data-thought={thought === undefined ? undefined : ''}
      >
        {line}
      </div>
    );
  }
  // A plan still under way is a checklist to watch; a finished one is one more line.
  const underWay = item.kind === 'plan' && item.steps.some((step) => step.status !== 'done');
  const open = chosen ?? (underWay || inside);
  return (
    <Collapsible.Root open={open} onOpenChange={setChosen} className="th-work-item">
      <Collapsible.Trigger
        className="th-row"
        data-tone={view.bad ? 'bad' : undefined}
        data-kind={item.kind === 'plan' ? 'plan' : undefined}
        data-thought={thought === undefined ? undefined : ''}
      >
        {line}
      </Collapsible.Trigger>
      <Collapsible.Panel className="th-panel">{panel}</Collapsible.Panel>
    </Collapsible.Root>
  );
});

export interface WorkGroupProps {
  readonly nodes: readonly WorkNode[];
  /** The turn is still running: the group is open and cannot be folded. */
  readonly live?: boolean;
  readonly activeId?: string | null;
  /** The time from the group's first action to its last. */
  readonly durationMs?: number;
  /** The running turn's newest row: nothing came after these steps yet. */
  readonly tail?: boolean;
  readonly activity?: string | null;
  /** Remembers whether the person opened the group, across unmounts. */
  readonly groupKey?: string;
  /** When the running turn began, when this is its newest row. */
  readonly since?: number | null;
}

/** The top-level step that holds the one under way, and that step itself. */
/** A thought, opened: all of it, as far as it is written. */
function ThoughtText({ item }: { readonly item: ReasoningItem }) {
  return <div className="th-reasoning">{useItemText(item).trim()}</div>;
}

/**
 * A finished thought in a folded thread says its first line, in the explaining ink, instead of a
 * bare "Thought": a row that names nothing reads as a stub. It opens to the rest, if there is more.
 */
function thoughtLine(node: WorkNode): { readonly line?: string } {
  const { item } = node;
  if (item.kind !== 'reasoning' || item.streaming) return {};
  // Some models write it as a heading of its own: its marks are not words.
  const first = (item.text.trim().split('\n')[0]?.trim() ?? '').replace(
    /^(?:#+\s+)?\*\*(.+)\*\*$/,
    '$1',
  );
  return first === '' ? {} : { line: first };
}

function activeIn(
  nodes: readonly WorkNode[],
  id: string | null,
): { readonly top: WorkNode; readonly node: WorkNode } | null {
  if (id === null) return null;
  const find = (list: readonly WorkNode[]): WorkNode | null => {
    for (const node of list) {
      if (node.item.id === id) return node;
      const inside = find(node.children);
      if (inside !== null) return inside;
    }
    return null;
  };
  for (const top of nodes) {
    const node = find([top]);
    if (node !== null) return { top, node };
  }
  return null;
}

/**
 * The turn under way, in one line: the sign of what it does, its clock, how many steps so far,
 * and what happens now in the step's own words ("Thinking" between two steps). What changes comes
 * last, so nothing on the line moves when it does. The steps already done open above it on a
 * press.
 */
function LiveSteps({
  nodes,
  activeId,
  activity,
  groupKey,
  since,
}: {
  readonly nodes: readonly WorkNode[];
  readonly activeId: string | null;
  readonly activity: string | null;
  readonly groupKey: string | undefined;
  readonly since: number | null;
}) {
  const s = useStrings(threadStrings);
  const { actions, cwd = null } = useThread();
  const [chosen, setChosen] = useToggle(groupKey);
  const active = activeIn(nodes, activeId);
  const finished = active === null ? nodes : nodes.filter((node) => node !== active.top);
  const said = activity !== null && activity !== '' ? activity : null;
  let view: Pick<RowView, 'name' | 'target' | 'mono'> = {
    name: said ?? s.thinking,
    target: null,
    mono: false,
  };
  if (active !== null) {
    const { item } = active.node;
    const words = item.kind === 'tool' ? (actions.toolWords?.(item.tool) ?? null) : null;
    view = describe(item, s, true, false, words, cwd);
  }
  const item = active?.node.item ?? null;
  const sign = signOf(item);
  // Steps that come and go in an instant are not each shown for theirs.
  const now = useCalm(
    { ...view, sign, more: active !== null ? said : null },
    item === null ? `:${said ?? ''}` : item.id,
  );
  const shown = now.value;
  const line = (
    <>
      <span className="th-row-lead">
        <WorkingIndicator pattern={shown.sign} />
      </span>
      {since !== null && (
        <>
          <TurnClock since={since} />
          <i aria-hidden="true">·</i>
        </>
      )}
      <span className="th-row-note">{s.steps(stepCount(nodes))}</span>
      <i aria-hidden="true">·</i>
      <span key={now.key} className="th-now">
        <span className="th-row-name">
          {shown.sign === 'think' ? <Shimmer>{shown.name}</Shimmer> : shown.name}
        </span>
        {shown.target !== null && (
          <span className="th-row-target" data-mono={shown.mono ? '' : undefined}>
            {shown.target}
          </span>
        )}
        {shown.more !== null && <span className="th-row-text">{shown.more}</span>}
      </span>
      <span className="th-row-fill" />
    </>
  );
  return (
    <Collapsible.Root
      open={chosen ?? false}
      onOpenChange={setChosen}
      className="th-work th-group"
      data-live=""
    >
      <Collapsible.Panel className="th-panel th-steps">
        {finished.map((node) => (
          <WorkRow key={node.item.id} node={node} live activeId={activeId} {...thoughtLine(node)} />
        ))}
      </Collapsible.Panel>
      {finished.length > 0 ? (
        <Collapsible.Trigger className="th-row" role="status" data-doing="">
          {line}
        </Collapsible.Trigger>
      ) : (
        <div className="th-row" role="status" data-doing="">
          {line}
        </div>
      )}
      <GroupMedia nodes={nodes} />
    </Collapsible.Root>
  );
}

/**
 * The actions between two pieces of the answer. Folded (the thread's way), the turn under way
 * says them in one line and a finished group is "6 steps · 1 min 12 s"; either opens on a press.
 * Not folded, a running turn lists them and they fold once it is over.
 */
export const WorkGroup = memo(function WorkGroup({
  nodes,
  live = false,
  activeId = null,
  durationMs = 0,
  tail = false,
  activity = null,
  groupKey,
  since = null,
}: WorkGroupProps) {
  const s = useStrings(threadStrings);
  const { foldSteps = false } = useThread();
  const [chosen, setChosen] = useToggle(groupKey);
  // What needs the person is never in here: a question or an ask that waits is a card of its own.
  if (foldSteps && live && (tail || activeId !== null)) {
    return (
      <LiveSteps
        nodes={nodes}
        activeId={activeId}
        activity={activity}
        groupKey={groupKey}
        since={since}
      />
    );
  }
  const listed = live && !foldSteps;
  const rows = nodes.map((node) => (
    <WorkRow
      key={node.item.id}
      node={node}
      live={live}
      activeId={activeId}
      activity={activity}
      {...(foldSteps ? thoughtLine(node) : {})}
    />
  ));
  // What the steps saw, in one row: under a single step, under a folded group, and under a
  // running group as its pictures arrive. An opened group shows them in its steps instead.
  if (nodes.length < 2) {
    return (
      <div className={foldSteps ? 'th-work th-group' : 'th-work'}>
        {rows}
        <GroupMedia nodes={nodes} />
      </div>
    );
  }
  const open = listed || (chosen ?? false);
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setChosen}
      className={foldSteps ? 'th-work th-group' : 'th-work'}
    >
      {!listed && (
        <Collapsible.Trigger className="th-row" data-group="">
          <span className="th-row-lead">
            <Icon name="chevron-right" size={12} className="th-chevron" />
          </span>
          <span className="th-row-name">{s.steps(stepCount(nodes))}</span>
          {/* Folded, the turn's time is its footer's alone: it is not said twice. */}
          {!foldSteps && durationMs >= 1000 && (
            <>
              <i aria-hidden="true">·</i>
              <span className="th-row-result">{formatDuration(durationMs)}</span>
            </>
          )}
        </Collapsible.Trigger>
      )}
      <Collapsible.Panel className={foldSteps ? 'th-panel th-steps' : 'th-panel'}>
        {rows}
      </Collapsible.Panel>
      {(listed || !open) && <GroupMedia nodes={nodes} />}
    </Collapsible.Root>
  );
});

export interface WorkingRowProps {
  /** When the turn started: the seconds count from here. */
  readonly since: number;
  readonly activity?: string | null;
  /** The answer is being written right above it. */
  readonly writing?: boolean;
}

/** The turn runs and no step of it is drawn: the sign, the clock, and one word. */
export function WorkingRow({ since, activity = null, writing = false }: WorkingRowProps) {
  const s = useStrings(threadStrings);
  const { foldSteps = false } = useThread();
  const own = activity !== null && activity !== '';
  const sign = writing ? 'write' : own ? 'work' : 'think';
  return (
    <div className="th-row" role="status" data-doing="">
      <span className="th-row-lead">
        <WorkingIndicator pattern={sign} />
      </span>
      {foldSteps && (
        <>
          <TurnClock since={since} />
          <i aria-hidden="true">·</i>
        </>
      )}
      <span key={sign} className="th-now">
        <span className="th-row-name">
          {own ? activity : writing ? s.writing : <Shimmer>{s.thinking}</Shimmer>}
        </span>
      </span>
      {!foldSteps && <Elapsed since={since} />}
    </div>
  );
}
