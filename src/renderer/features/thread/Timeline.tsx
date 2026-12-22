/**
 * The conversation: turns of a thread, top to bottom, in one centered column.
 *
 * Only the rows near the view are on the page; everything else is a spacer of
 * the right height, so a thread of thousands of items scrolls like a short
 * one. The view follows the newest content until the person moves up, and
 * then stays exactly where they put it: whatever changes size above, below or
 * inside the view, the row they are reading does not move.
 */
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type Item, requestStands } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { putAway } from '../../lib/on-screen';
import { MOTION } from '../../styles/motion';
import { cx } from '../../ui/cx';
import { Icon } from '../../ui/Icon';
import { Spinner } from '../../ui/Spinner';
import { Tooltip } from '../../ui/Tooltip';
import {
  type ThreadActions,
  ThreadContext,
  type ThreadContextValue,
  useStableActions,
} from './context';
import { registerTimeline } from './finding';
import { LapsedCard } from './LapsedCard';
import { LiveTextContext, type LiveTexts, useItemText } from './live';
import { unshownMedia } from './media/derive';
import { TurnMedia } from './media/Parts';
import { MediaViewerProvider } from './media/viewer-context';
import { buildRows, gapBefore, shareRows, type TextItem, type TimelineRow } from './model';
import { WorkingIndicator } from './motif';
import { NoticeGroup, NoticeLine } from './Notice';
import { Prose } from './Prose';
import {
  heightToKeep,
  layoutRows,
  mountedRows,
  nextPinned,
  type RowLayout,
  type RowRange,
  startsAt,
  visibleRange,
} from './pinning';
import { RequestCard, SettledRequest } from './RequestCard';
import { useStage } from './stage';
import { threadStrings } from './strings';
import { TurnFooter } from './TurnFooter';
import { taskProgress } from './tasks';
import {
  keepTicks,
  messageRows,
  type ScrollTick,
  scrollTicks,
  seenMessages,
  tickStep,
} from './ticks';
import { UserMessage } from './UserMessage';
import { WorkGroup, WorkingRow } from './Work';

export interface TimelineProps extends ThreadActions {
  /** Which thread this is: its scroll position is remembered under this id. */
  readonly threadId: string;
  /** Every loaded item of the thread, in order. */
  readonly items: readonly Item[];
  /**
   * The text of the items being written, when the caller keeps it beside the list (`live.ts`):
   * the list then stays the same one while an answer grows, and only that answer's row draws.
   * Left out, the one given around the timeline is used (`LiveTextContext`); with neither,
   * the list's own text is what shows.
   */
  readonly liveTexts?: LiveTexts | null;
  /** A turn is running. */
  readonly running: boolean;
  /** How many messages the person sent here: with each one the view goes to its end, wherever it was. */
  readonly sends?: number;
  /**
   * The view opens at the end each time, as an agent's conversation does. Off (the default), it
   * opens where the thread was left.
   */
  readonly opensAtEnd?: boolean;
  /** What the tool says it is doing right now, in its own words. */
  readonly activity?: string | null;
  /** Whether the text of the tool's thinking can be opened. */
  readonly showReasoning?: boolean;
  /**
   * A turn's steps are one line while it works and one closed line after it, every step on a
   * press. Off (the default), a running turn lists its steps.
   */
  readonly foldSteps?: boolean;
  /** The thread's working folder: paths under it are written from it, the whole path on hover. */
  readonly cwd?: string | null;
  /** There are earlier items that are not loaded yet. */
  readonly hasOlder?: boolean;
  readonly loadingOlder?: boolean;
  /** Asked once each time the view comes near the first loaded item. */
  readonly onLoadOlder?: () => void;
  /**
   * Another presentation of the rows (an agent's conversation draws bubbles).
   * It gets each row with its neighbors and what the timeline would draw, and
   * returns what to draw instead. Keep its identity stable: a new function
   * draws every row again.
   */
  readonly renderRow?: (row: TimelineRow, info: TimelineRowInfo) => ReactNode;
  readonly className?: string;
}

/** What `renderRow` is told about a row besides the row itself. */
export interface TimelineRowInfo {
  readonly previous: TimelineRow | null;
  readonly next: TimelineRow | null;
  /** The row as the timeline draws it by default. */
  readonly content: ReactNode;
  /** A message the person just sent: it rises into place. */
  readonly entering: boolean;
  /** The last turn's footer, at the end of the conversation. */
  readonly latest: boolean;
}

/** Pixels of rows kept on the page above and below the view. */
const OVERSCAN = 800;
/** The view is this close to the first loaded item: time to ask for earlier ones. */
const LOAD_NEAR = 600;
/** Further than this from the end, "Jump to latest" shows. */
const AWAY = 160;
/** The view's height before it was measured. */
const VIEW_GUESS = 1200;
/** After the person moves up, the view does not follow for this long, so the two never fight. */
const YIELD_MS = 160;
/** A row the person just pressed that grows within this time is being read: the view stays on it. */
const PRESS_MS = 2 * MOTION.slide;
/**
 * After the view's width changed (a side panel opened, the window narrowed), the browser lays the
 * rows out again for this long and may move the view itself (a clamp, its scroll anchoring).
 */
const REFLOW_MS = 2 * MOTION.slide;
/** Threads whose scroll position and row heights are remembered. */
const REMEMBERED = 24;
/** The band at the thread's right edge, in pixels, where the pointer brings the scrollbar out. */
const EDGE_PX = 24;
/** The share of the view's height the map of the scroll may take. */
const MAP_ROOM = 0.6;

interface Anchor {
  /** The first row in view… */
  readonly key: string;
  /** …how far its top is from the top of the view… */
  readonly offset: number;
  /** …and where the view was scrolled when that was read. */
  readonly top: number;
}

interface Memory {
  /** Measured height of each row, its gap included. */
  readonly heights: Map<string, number>;
  pinned: boolean;
  anchor: { readonly key: string; readonly offset: number } | null;
}

const memories = new Map<string, Memory>();

function memoryOf(threadId: string): Memory {
  let memory = memories.get(threadId);
  if (memory === undefined) memory = { heights: new Map(), pinned: true, anchor: null };
  memories.delete(threadId);
  memories.set(threadId, memory);
  if (memories.size > REMEMBERED) {
    const oldest = memories.keys().next();
    if (oldest.done !== true) memories.delete(oldest.value);
  }
  return memory;
}

/** Forgets where a thread was scrolled (when it is deleted, or in tests). */
export function forgetThreadScroll(threadId?: string): void {
  if (threadId === undefined) memories.clear();
  else memories.delete(threadId);
}

/** A row's height before it was ever measured. Close is enough: the view never depends on it. */
function estimate(row: TimelineRow): number {
  switch (row.kind) {
    case 'user': {
      const lines = Math.min(12, Math.max(1, Math.ceil(row.item.text.length / 48)));
      return 42 + lines * 22 + (row.item.attachments.length > 0 ? 54 : 0);
    }
    case 'text':
      return Math.max(22, Math.ceil(row.item.text.length / 84) * 26);
    case 'work':
      return row.live ? row.nodes.length * 24 : 24;
    case 'request':
      return requestStands(row.item.request) ? 168 : 24;
    default:
      return 24;
  }
}

function isSettled(row: TimelineRow): boolean {
  switch (row.kind) {
    case 'text':
      return !row.item.streaming;
    case 'work':
      return !row.live;
    case 'request':
      return !requestStands(row.item.request);
    case 'working':
      return false;
    default:
      return true;
  }
}

interface RowViewProps {
  readonly row: TimelineRow;
  readonly activity: string | null;
  readonly keyboard: boolean;
  readonly entering: boolean;
  readonly latest: boolean;
  readonly actions: ThreadActions;
}

/** An answer's text: the one row that draws while the answer grows. */
function AnswerText({ item }: { readonly item: TextItem }) {
  return <Prose text={useItemText(item)} streaming={item.streaming} />;
}

const RowView = memo(function RowView({
  row,
  activity,
  keyboard,
  entering,
  latest,
  actions,
}: RowViewProps) {
  switch (row.kind) {
    case 'user': {
      const { item } = row;
      // An agent wrote it: its own words, under its name (the tool got them with more around).
      const agent = item.origin?.kind === 'agent' ? item.origin : null;
      const edit =
        agent === null && item.origin?.kind !== 'code' ? actions.onEditMessage : undefined;
      return (
        <UserMessage
          text={agent?.said ?? item.text}
          from={agent?.name ?? (item.origin?.kind === 'code' ? 'Complot' : null)}
          attachments={item.attachments}
          at={item.at}
          entering={entering}
          {...(edit === undefined ? {} : { onEdit: () => edit(item.id) })}
        />
      );
    }
    case 'text':
      return <AnswerText item={row.item} />;
    case 'work':
      return (
        <WorkGroup
          nodes={row.nodes}
          live={row.live}
          activeId={row.activeId}
          durationMs={row.durationMs}
          tail={row.tail}
          activity={activity}
          groupKey={row.key}
          since={row.since}
        />
      );
    case 'request': {
      const answer = actions.onAnswer;
      const { request } = row.item;
      if (request.state === 'lapsed') {
        const settle = actions.onSettleLapsed;
        return (
          <LapsedCard
            request={request}
            {...(settle === undefined
              ? {}
              : { onAct: (act, value, via) => settle(request.id, act, value, via) })}
          />
        );
      }
      if (request.state !== 'pending') return <SettledRequest item={row.item} />;
      return (
        <RequestCard
          request={request}
          keyboard={keyboard}
          {...(answer === undefined
            ? {}
            : { onAnswer: (value, via) => answer(request.id, value, via) })}
        />
      );
    }
    case 'notice':
      return <NoticeLine item={row.item} />;
    case 'notices':
      return <NoticeGroup items={row.items} groupKey={row.key} />;
    case 'footer': {
      const { texts } = row;
      const made = unshownMedia(
        row.item.summary.media ?? [],
        texts.map((text) => text.text),
      );
      // A turn that ended before the tool said how long it ran is timed from its own items.
      const { summary } = row.item;
      const footer = (
        <TurnFooter
          summary={
            summary.durationMs > 0 || row.since === null
              ? summary
              : { ...summary, durationMs: Math.max(0, row.item.at - row.since) }
          }
          turnId={row.item.turnId}
          reason={row.reason}
          partly={row.partly}
          latest={latest}
          landing={entering}
          {...(texts.length === 0
            ? {}
            : { answer: () => texts.map((text) => text.text.trim()).join('\n\n') })}
        />
      );
      if (made.length === 0) return footer;
      return (
        <>
          <TurnMedia media={made} />
          {footer}
        </>
      );
    }
    case 'working':
      return <WorkingRow since={row.since} activity={activity} writing={row.writing} />;
  }
});

interface SlotProps extends RowViewProps {
  readonly gap: number;
  /** The height the row is expected to have, until it is drawn. */
  readonly size: number;
  readonly attach: (element: HTMLDivElement | null) => undefined | (() => void);
  /** The caller's presentation of the row, with the rows around it. */
  readonly render: TimelineProps['renderRow'];
  readonly previous: TimelineRow | null;
  readonly next: TimelineRow | null;
}

/** Whether the page draws the element at all: not in a section put away, nor inside something with no box. */
function drawn(element: Element): boolean {
  return !putAway(element) && element.getClientRects().length > 0;
}

/** One row of the list: the element that is measured, and the gap above it. */
const Slot = memo(
  function Slot({ gap, size, attach, render, previous, next, ...view }: SlotProps) {
    const { row } = view;
    const content = <RowView {...view} />;
    const settled = isSettled(row);
    return (
      <div
        ref={attach}
        className="th-item"
        data-key={row.key}
        data-kind={row.kind}
        data-gap={gap === 0 ? undefined : gap}
        data-settled={settled ? '' : undefined}
        // Only a settled row reads its size (thread.css). A row that is still growing does not
        // carry it: written as the row grew, it restyled the whole row and drew a picture of its
        // own between the reveal's.
        style={
          settled
            ? ({ '--th-size': `${Math.max(0, Math.round(size - gap))}px` } as CSSProperties)
            : undefined
        }
      >
        {render === undefined
          ? content
          : render(row, {
              previous,
              next,
              content,
              entering: view.entering,
              latest: view.latest,
            })}
      </div>
    );
  },
  // The expected height matters only until the row is drawn: a new one is no reason to draw again.
  (before, after) =>
    before.render === after.render &&
    before.previous === after.previous &&
    before.next === after.next &&
    before.row === after.row &&
    before.gap === after.gap &&
    before.activity === after.activity &&
    before.keyboard === after.keyboard &&
    before.entering === after.entering &&
    before.latest === after.latest &&
    before.actions === after.actions,
);

interface ScrollMapProps {
  readonly ticks: readonly ScrollTick[];
  /** The ordinals of the first and the last exchange on screen. */
  readonly seen: readonly [number, number];
  /** The height the map may take. */
  readonly room: number;
  readonly onTick: (key: string) => void;
}

/**
 * The map of the scroll. Its own component: a tick is a button under a tooltip, and a thread
 * has dozens, so the map is drawn when its ticks or what is on screen change, not each time
 * the timeline is.
 */
const ScrollMap = memo(function ScrollMap({ ticks, seen, room, onTick }: ScrollMapProps) {
  const s = useStrings(threadStrings);
  if (ticks.length === 0) return null;
  return (
    <nav
      className="th-map"
      aria-label={s.messagesMap}
      style={{ '--th-tick-step': `${tickStep(ticks.length, room)}px` } as CSSProperties}
    >
      {ticks.map((tick) => {
        const words = tick.words === '' ? s.yourMessage : tick.words;
        return (
          <Tooltip key={tick.key} label={words} side="right" align="center" offset={12}>
            <button
              type="button"
              className="th-map-tick"
              data-long={tick.long ? '' : undefined}
              data-seen={tick.to >= seen[0] && tick.from <= seen[1] ? '' : undefined}
              aria-label={words}
              tabIndex={-1}
              onClick={() => onTick(tick.key)}
            />
          </Tooltip>
        );
      })}
    </nav>
  );
});

interface RowWindow {
  readonly start: number;
  readonly end: number;
  /** The first row when this was computed: rows added before it move the window with them. */
  readonly origin: string | null;
}

function TimelineView({
  threadId,
  items,
  running,
  sends = 0,
  opensAtEnd = false,
  liveTexts,
  activity = null,
  showReasoning = true,
  foldSteps = false,
  cwd = null,
  hasOlder = false,
  loadingOlder = false,
  onLoadOlder,
  renderRow,
  className,
  ...callbacks
}: TimelineProps) {
  const s = useStrings(threadStrings);
  const around = useContext(LiveTextContext);
  const actions = useStableActions(callbacks);
  const context = useMemo<ThreadContextValue>(
    () => ({ actions, showReasoning, cwd, foldSteps }),
    [actions, showReasoning, cwd, foldSteps],
  );
  const memory = useMemo(() => memoryOf(threadId), [threadId]);

  const shared = useRef<readonly TimelineRow[]>([]);
  const rows = useMemo(() => {
    // The thread's own drawing never shows a row that opens nothing: a thought without text to
    // open (or hidden by the reasoning setting) is no step. One still marked as streaming after
    // its turn ended is finished too; only the running turn's thought under way stays, as
    // "Thinking". An agent's room reads its own rows.
    const liveTurn = running ? items.at(-1)?.turnId : undefined;
    const drawn =
      renderRow === undefined
        ? items.filter(
            (item) =>
              item.kind !== 'reasoning' ||
              (showReasoning && item.text.trim() !== '') ||
              (item.streaming && liveTurn !== undefined && item.turnId === liveTurn),
          )
        : items;
    const next = shareRows(shared.current, buildRows(drawn, { running, foldWork: foldSteps }));
    // Rows that are all as they were are the same list: what reads the list does not run again.
    const before = shared.current;
    if (next.length === before.length && next.every((row, index) => row === before[index])) {
      return before;
    }
    shared.current = next;
    return next;
  }, [items, running, foldSteps, showReasoning, renderRow]);
  const indexOf = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row, index) => {
      map.set(row.key, index);
    });
    return map;
  }, [rows]);
  // Where the person's messages are, for the map of the scroll.
  const messages = useMemo(() => messageRows(rows), [rows]);

  // The plan under way, for the chip the stage keeps above the composer.
  const stage = useStage();
  const progress = useMemo(() => taskProgress(items, running), [items, running]);
  useEffect(() => stage?.reportTasks(progress), [stage, progress]);
  useEffect(() => () => stage?.reportTasks(null), [stage]);

  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const state = useRef({
    pinned: true,
    /** A pointer is down in the thread: nothing moves under it. */
    holding: false,
    yieldUntil: 0,
    previousTop: 0,
    /** A position the timeline set itself; the scroll event that reports it is not the person's. */
    expected: Number.NaN,
    anchor: null as Anchor | null,
    pressedKey: null as string | null,
    pressedAt: 0,
    viewport: VIEW_GUESS,
    /** The view's width when the timeline last measured it, and when that width changed. */
    width: 0,
    widthAt: 0,
    askedOlderFor: null as string | null,
    started: false,
  });

  // The model: every row's height (measured, or a guess), and where that puts it.
  const model = useRef<{ rows: readonly TimelineRow[] | null; layout: RowLayout; stale: boolean }>({
    rows: null,
    layout: layoutRows([]),
    stale: true,
  });
  const layoutNow = (): RowLayout => {
    const current = model.current;
    if (current.rows === rows && !current.stale) return current.layout;
    const sizes = new Float64Array(rows.length);
    let previous: TimelineRow['kind'] | null = null;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index] as TimelineRow;
      sizes[index] = memory.heights.get(row.key) ?? estimate(row) + gapBefore(previous, row.kind);
      previous = row.kind;
    }
    current.rows = rows;
    current.layout = layoutRows(sizes);
    current.stale = false;
    return current.layout;
  };
  const layout = layoutNow();

  const [range, setRange] = useState<RowWindow>(() => {
    const saved = startsAt(memory, opensAtEnd);
    const at = saved === null ? undefined : indexOf.get(saved.key);
    const first = rows[0]?.key ?? null;
    if (saved !== null && at !== undefined) {
      const top = (layout.tops[at] as number) - saved.offset;
      return { ...visibleRange(layout, top, VIEW_GUESS, OVERSCAN), origin: first };
    }
    const from = Math.max(0, layout.total - VIEW_GUESS - OVERSCAN);
    return { ...visibleRange(layout, from, VIEW_GUESS + OVERSCAN, 0), origin: first };
  });
  const [selected, setSelected] = useState<{ from: string; to: string } | null>(null);
  const [away, setAway] = useState(false);
  // What is at its end is a question: "Waiting for you" is the way to it, and says more.
  const last = items.at(-1);
  const asks = last?.kind === 'request' && requestStands(last.request);
  const jumps = away && !asks;
  /** The person's messages whose exchanges are on screen, first and last (the map marks them). */
  const [seen, setSeen] = useState<readonly [number, number]>([-1, -1]);

  // Latest values for the listeners, which are attached once.
  const live = useRef({ rows, indexOf, messages, hasOlder, loadingOlder, onLoadOlder, layoutNow });
  live.current = { rows, indexOf, messages, hasOlder, loadingOlder, onLoadOlder, layoutNow };

  const captureAnchor = useCallback((): void => {
    const view = scroller.current;
    if (view === null) return;
    const edge = view.getBoundingClientRect().top;
    const { rows: list } = live.current;
    const first = list[0];
    if (first === undefined) {
      state.current.anchor = null;
      return;
    }
    // The first mounted row that reaches into the view.
    let found: Anchor | null = null;
    for (const [key, element] of elements.current) {
      const box = element.getBoundingClientRect();
      if (box.bottom <= edge + 1) continue;
      const offset = box.top - edge;
      if (found === null || offset < found.offset) found = { key, offset, top: view.scrollTop };
    }
    state.current.anchor = found;
  }, []);

  const moveTo = useCallback((top: number): void => {
    const view = scroller.current;
    if (view === null) return;
    view.scrollTop = top;
    state.current.expected = view.scrollTop;
    state.current.previousTop = view.scrollTop;
  }, []);

  const syncWindow = useCallback((): void => {
    const view = scroller.current;
    if (view === null) return;
    const { rows: list, messages: asked, layoutNow: measure } = live.current;
    const base = origin.current?.offsetTop ?? 0;
    const placed = measure();
    const next = visibleRange(placed, view.scrollTop - base, view.clientHeight, OVERSCAN);
    const first = list[0]?.key ?? null;
    setRange((current) =>
      current.start === next.start && current.end === next.end && current.origin === first
        ? current
        : { ...next, origin: first },
    );
    const inView = seenMessages(
      asked,
      visibleRange(placed, view.scrollTop - base, view.clientHeight, 0),
    );
    setSeen((current) => (current[0] === inView[0] && current[1] === inView[1] ? current : inView));
    const distance = view.scrollHeight - view.clientHeight - view.scrollTop;
    const far = !state.current.pinned && distance > AWAY;
    setAway((current) => (current === far ? current : far));
  }, []);

  const askForOlder = useCallback((): void => {
    const view = scroller.current;
    const now = live.current;
    const first = now.rows[0]?.key ?? null;
    if (view === null || !now.hasOlder || now.loadingOlder || now.onLoadOlder === undefined) return;
    if (first === null || state.current.askedOlderFor === first) return;
    if (view.scrollTop > LOAD_NEAR) return;
    state.current.askedOlderFor = first;
    now.onLoadOlder();
  }, []);

  /** After anything changed size: follow the end when pinned, otherwise keep the row in view still. */
  const settle = useCallback((): void => {
    const view = scroller.current;
    // Put away with its section there is nothing to place; what changed size is measured, and
    // the thread settles, in the frame it shows again.
    if (view === null || putAway(view)) return;
    const current = state.current;
    current.viewport = view.clientHeight;
    if (view.clientWidth !== current.width) {
      current.width = view.clientWidth;
      current.widthAt = performance.now();
    }
    const follow = current.pinned && !current.holding && performance.now() >= current.yieldUntil;
    if (follow) {
      const end = view.scrollHeight - view.clientHeight;
      if (Math.abs(view.scrollTop - end) > 0.5) moveTo(end);
      else {
        // Already there: what shrank (a group folding) left the view at its end. The scroll
        // event that reports it is not the person's, even when more text lands before it does.
        current.expected = view.scrollTop;
        current.previousTop = view.scrollTop;
      }
    }
    // Not following: a row that turns out taller or shorter than its guess is the browser's to
    // absorb (its scroll anchoring), because only the browser can do that without stopping a
    // scroll that is under way.
    captureAnchor();
    syncWindow();
    askForOlder();
  }, [askForOlder, captureAnchor, moveTo, syncWindow]);

  /** Following the end would take this row's top above where the thread's first row starts. */
  const leavesView = (element: HTMLElement): boolean => {
    const view = scroller.current;
    if (view === null) return false;
    const shift = view.scrollHeight - view.clientHeight - view.scrollTop;
    const top = element.getBoundingClientRect().top - view.getBoundingClientRect().top;
    return top - shift < (origin.current?.offsetTop ?? 0);
  };

  // One observer measures every row on the page.
  const onResize = useRef<(entries: readonly ResizeObserverEntry[]) => void>(() => undefined);
  onResize.current = (entries) => {
    const current = state.current;
    for (const entry of entries) {
      const element = entry.target as HTMLElement;
      const key = element.dataset.key;
      if (key === undefined) continue;
      const before = memory.heights.get(key);
      const height = heightToKeep(
        before,
        entry.borderBoxSize[0]?.blockSize ?? element.offsetHeight,
        drawn(element),
      );
      if (height === null) continue;
      memory.heights.set(key, height);
      model.current.stale = true;
      // The person opened something in this row: they are reading it, so a running turn stops
      // pulling the view. In a thread at rest the view keeps the end while the row's top stays
      // in view too: what was opened and what follows it are both on screen.
      if (
        current.pinned &&
        key === current.pressedKey &&
        before !== undefined &&
        height > before &&
        performance.now() - current.pressedAt < PRESS_MS &&
        (running || leavesView(element))
      ) {
        current.pinned = false;
      }
    }
    // A hidden thread has nothing to place; it settles when it shows again.
    if (scroller.current !== null && drawn(scroller.current)) settle();
  };
  const [observer] = useState(() => new ResizeObserver((entries) => onResize.current(entries)));
  useEffect(() => () => observer.disconnect(), [observer]);

  const attach = useCallback(
    (element: HTMLDivElement | null): undefined | (() => void) => {
      if (element === null) return undefined;
      const key = element.dataset.key ?? '';
      elements.current.set(key, element);
      observer.observe(element);
      return () => {
        if (elements.current.get(key) === element) elements.current.delete(key);
        observer.unobserve(element);
      };
    },
    [observer],
  );

  // Where the view starts: where it was left, or at the end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the thread appears
  useLayoutEffect(() => {
    const view = scroller.current;
    if (view === null) return;
    const current = state.current;
    const saved = startsAt(memory, opensAtEnd);
    const at = saved === null ? undefined : indexOf.get(saved.key);
    if (saved !== null && at !== undefined) {
      const base = origin.current?.offsetTop ?? 0;
      current.pinned = false;
      moveTo(base + (layoutNow().tops[at] as number) - saved.offset);
      current.anchor = { key: saved.key, offset: saved.offset, top: view.scrollTop };
    } else {
      current.pinned = true;
      moveTo(view.scrollHeight);
    }
    current.started = true;
    observer.observe(view);
    // The column too: its padding follows what floats over the thread's ends (the dock grows
    // when the text of the message wraps), and the view has to follow that like any other growth.
    const col = column.current;
    // Its border box: what changes there is the padding, which a content box never reports.
    if (col !== null) observer.observe(col, { box: 'border-box' });
    return () => {
      observer.unobserve(view);
      if (col !== null) observer.unobserve(col);
      memory.pinned = current.pinned;
      memory.anchor =
        current.anchor === null ? null : { key: current.anchor.key, offset: current.anchor.offset };
    };
  }, []);

  /**
   * Earlier messages arrived above: the row being read goes back to where it was. This one the
   * timeline does itself, with the browser's own anchoring switched off for the moment so the
   * two never both correct: it is a whole page of rows landing at once, the browser does not
   * anchor at the very top at all, and it has to be right every time.
   */
  const holdStill = useCallback((): void => {
    const view = scroller.current;
    const anchor = state.current.anchor;
    const element = anchor === null ? undefined : elements.current.get(anchor.key);
    if (view === null || anchor === null || element === undefined) return;
    view.style.overflowAnchor = 'none';
    const offset = element.getBoundingClientRect().top - view.getBoundingClientRect().top;
    // Where the row would be if only the person's own scrolling had moved it.
    const expected = anchor.offset - (view.scrollTop - anchor.top);
    const drift = offset - expected;
    if (Math.abs(drift) > 0.5) moveTo(view.scrollTop + drift);
    view.style.overflowAnchor = '';
  }, [moveTo]);

  // After every commit of the list itself. A commit that leaves the rows as they were (a dialog
  // closing above, the screen around drawn again) reads nothing: reading the view's geometry then
  // makes the browser lay out the whole window at once, mid-animation, for nothing. Whatever
  // changed size meanwhile is measured by the observer, after the browser's own layout.
  const firstKey = rows[0]?.key ?? null;
  const firstBefore = useRef(firstKey);
  const settledRows = useRef<readonly TimelineRow[] | null>(null);
  useLayoutEffect(() => {
    if (settledRows.current === rows) return;
    settledRows.current = rows;
    const was = firstBefore.current;
    firstBefore.current = firstKey;
    if (!state.current.started) return;
    const prepended = was !== null && was !== firstKey && (indexOf.get(was) ?? 0) > 0;
    const current = state.current;
    const following = current.pinned && !current.holding && performance.now() >= current.yieldUntil;
    if (prepended && !following) holdStill();
    settle();
  });

  useEffect(() => {
    const view = scroller.current;
    if (view === null) return;
    const current = state.current;
    const onScroll = (): void => {
      const top = view.scrollTop;
      const distance = view.scrollHeight - view.clientHeight - top;
      const programmatic = Math.abs(top - current.expected) < 1;
      current.expected = Number.NaN;
      current.pinned = nextPinned(current.pinned, {
        previousTop: current.previousTop,
        top,
        distance,
        programmatic,
        // A move made as the view narrowed or widened: the rows are being laid out again.
        reflowed:
          view.clientWidth !== current.width || performance.now() - current.widthAt < REFLOW_MS,
      });
      current.previousTop = top;
      captureAnchor();
      syncWindow();
      askForOlder();
    };
    let yielding: ReturnType<typeof setTimeout> | undefined;
    const yieldToPerson = (): void => {
      // The person is moving up: the view stops following at once, before the scroll event says so.
      current.yieldUntil = performance.now() + YIELD_MS;
      clearTimeout(yielding);
      yielding = setTimeout(settle, YIELD_MS + 10);
    };
    const onWheel = (event: WheelEvent): void => {
      if (event.deltaY < 0) yieldToPerson();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') {
        yieldToPerson();
      }
    };
    const onDown = (event: PointerEvent): void => {
      // A press on the scrollbar is a scroll, and its release is not always reported.
      // (The gutter is kept on both edges, so half of what is not content is the bar.)
      const bar = (view.offsetWidth - view.clientWidth) / 2;
      if (event.target === view && event.clientX >= view.getBoundingClientRect().right - bar) {
        return;
      }
      current.holding = true;
      const row = event.target instanceof Element ? event.target.closest('.th-item') : null;
      current.pressedKey = row instanceof HTMLElement ? (row.dataset.key ?? null) : null;
      current.pressedAt = performance.now();
    };
    const onUp = (): void => {
      if (!current.holding) return;
      current.holding = false;
      // A press that opens something starts counting when it ends.
      current.pressedAt = performance.now();
      settle();
    };
    const onSelection = (): void => {
      const selection = document.getSelection();
      const keyOf = (node: Node | null): string | null => {
        const element = node instanceof Element ? node : (node?.parentElement ?? null);
        const row = element?.closest('.th-item') ?? null;
        if (!(row instanceof HTMLElement) || !view.contains(row)) return null;
        return row.dataset.key ?? null;
      };
      const from = selection === null || selection.isCollapsed ? null : keyOf(selection.anchorNode);
      const to = selection === null || selection.isCollapsed ? null : keyOf(selection.focusNode);
      const next =
        from === null && to === null ? null : { from: from ?? to ?? '', to: to ?? from ?? '' };
      setSelected((before) =>
        before?.from === next?.from && before?.to === next?.to ? before : next,
      );
    };
    // A turn's actions show while the pointer is on its answer: the footer is the row after it.
    let near: Element | null = null;
    const markNear = (footer: Element | null): void => {
      if (footer === near) return;
      near?.removeAttribute('data-near');
      footer?.setAttribute('data-near', '');
      near = footer;
    };
    const onOver = (event: PointerEvent): void => {
      const row = event.target instanceof Element ? event.target.closest('.th-item') : null;
      const next = row?.nextElementSibling ?? null;
      const isFooter = next instanceof HTMLElement && next.dataset.kind === 'footer';
      markNear(isFooter ? next.firstElementChild : null);
    };
    // The scrollbar is no second map: it shows only while the pointer is at the thread's right
    // edge, where it can be taken and dragged (a drag in progress keeps it, see the sheet).
    let atEdge = false;
    const onMove = (event: PointerEvent): void => {
      const edge = event.clientX >= view.getBoundingClientRect().right - EDGE_PX;
      if (edge === atEdge) return;
      atEdge = edge;
      view.toggleAttribute('data-edge', edge);
    };
    const onLeave = (): void => {
      markNear(null);
      atEdge = false;
      view.removeAttribute('data-edge');
    };
    view.addEventListener('pointerover', onOver, { passive: true });
    view.addEventListener('pointermove', onMove, { passive: true });
    view.addEventListener('pointerleave', onLeave);
    view.addEventListener('scroll', onScroll, { passive: true });
    view.addEventListener('wheel', onWheel, { passive: true });
    view.addEventListener('keydown', onKey);
    view.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    document.addEventListener('selectionchange', onSelection);
    return () => {
      clearTimeout(yielding);
      view.removeEventListener('pointerover', onOver);
      view.removeEventListener('pointermove', onMove);
      view.removeEventListener('pointerleave', onLeave);
      view.removeEventListener('scroll', onScroll);
      view.removeEventListener('wheel', onWheel);
      view.removeEventListener('keydown', onKey);
      view.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, [askForOlder, captureAnchor, settle, syncWindow]);

  const jump = (): void => {
    const view = scroller.current;
    if (view === null) return;
    state.current.pinned = true;
    state.current.yieldUntil = 0;
    // Under something else (the room, behind its agent's computer) it goes there as it shows.
    if (!drawn(view)) return;
    moveTo(view.scrollHeight);
    settle();
  };
  const sentBefore = useRef(sends);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once a message, as it is drawn
  useLayoutEffect(() => {
    if (sentBefore.current === sends) return;
    sentBefore.current = sends;
    jump();
  }, [sends]);

  /** A tick of the map was pressed: its message comes to the top of the view. */
  const goTo = (key: string): void => {
    const view = scroller.current;
    const at = indexOf.get(key);
    if (view === null || at === undefined) return;
    state.current.pinned = false;
    state.current.yieldUntil = performance.now() + YIELD_MS;
    const pad = Number.parseFloat(getComputedStyle(view).scrollPaddingTop) || 0;
    const base = origin.current?.offsetTop ?? 0;
    moveTo(base + (layoutNow().tops[at] as number) - pad);
    settle();
    // The rows around it are on the page now, with their real heights: it is placed again.
    requestAnimationFrame(() => {
      const element = elements.current.get(key);
      if (element === undefined) return;
      const drift = element.getBoundingClientRect().top - view.getBoundingClientRect().top - pad;
      if (Math.abs(drift) > 0.5) moveTo(view.scrollTop + drift);
      settle();
    });
  };

  // Finding in the conversation goes to a message by its id and marks what is on the page.
  useEffect(() => {
    const view = scroller.current;
    if (view === null) return;
    return registerTimeline(threadId, {
      element: view,
      show: (itemId) => {
        const { indexOf: places } = live.current;
        const key = [`user:${itemId}`, `text:${itemId}`].find((row) => places.has(row));
        if (key === undefined) return false;
        // A row on the page stays where it is: the match itself is brought into view.
        if (elements.current.has(key)) state.current.pinned = false;
        else going.current(key);
        return true;
      },
      firstInView: () => {
        const edge = view.getBoundingClientRect().top;
        let first: number | null = null;
        for (const row of live.current.rows) {
          if (row.kind !== 'user' && row.kind !== 'text') continue;
          const box = elements.current.get(row.key)?.getBoundingClientRect();
          if (box === undefined || box.bottom <= edge) continue;
          first = row.item.seq;
          break;
        }
        return first;
      },
    });
  }, [threadId]);

  // The map of the scroll, in the room between what floats over the thread's ends. It is the
  // thread's own: another presentation of the rows (an agent's bubbles) has none.
  const viewport = state.current.viewport;
  const mapped = renderRow === undefined;
  const drawnTicks = useRef<readonly ScrollTick[]>([]);
  const ticks = useMemo<readonly ScrollTick[]>(() => {
    const next = mapped ? scrollTicks(rows, messages, layout, viewport, viewport * MAP_ROOM) : [];
    drawnTicks.current = keepTicks(drawnTicks.current, next);
    return drawnTicks.current;
  }, [mapped, rows, messages, layout, viewport]);
  const going = useRef(goTo);
  going.current = goTo;
  const onTick = useCallback((key: string) => going.current(key), []);

  // ── Which rows are on the page ──────────────────────────────────────────
  const count = rows.length;
  const moved = range.origin === null ? 0 : (indexOf.get(range.origin) ?? 0);
  const windowed: RowRange = {
    start: Math.min(count, range.start + moved),
    end: state.current.pinned && state.current.started ? count : Math.min(count, range.end + moved),
  };
  let chosen: RowRange | null = null;
  if (selected !== null) {
    const from = indexOf.get(selected.from);
    const to = indexOf.get(selected.to);
    if (from !== undefined && to !== undefined) {
      chosen = { start: Math.min(from, to), end: Math.max(from, to) + 1 };
    }
  }
  const mounted = new Set(mountedRows(windowed, chosen, count));
  // The row the view is anchored to, and every request that waits, stay on the page.
  const anchorAt =
    state.current.anchor === null ? undefined : indexOf.get(state.current.anchor.key);
  if (anchorAt !== undefined) mounted.add(anchorAt);
  let waiting: string | null = null;
  let lastFooter: string | null = null;
  rows.forEach((row, index) => {
    if (row.kind === 'request' && requestStands(row.item.request)) {
      mounted.add(index);
      // What the app closed on takes no key of the page.
      if (row.item.request.state === 'pending') waiting = row.key;
    } else if (row.kind === 'footer') {
      lastFooter = row.key;
    }
  });
  const order = [...mounted].sort((a, b) => a - b);

  // A message the person just sent rises into place; one that was already there does not.
  // Once: the host's own copy of a message the window drew takes its place without rising again.
  const sent = useRef<{ seen: number; fresh: Map<string, number>; came: Set<string> } | null>(null);
  sent.current ??= { seen: items.at(-1)?.seq ?? -1, fresh: new Map(), came: new Set() };
  const arrivals = sent.current;
  const stamp = performance.now();
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index] as Item;
    if (item.seq <= arrivals.seen) break;
    if ((item.kind === 'user' || item.kind === 'turnEnd') && !arrivals.came.has(item.id)) {
      arrivals.came.add(item.id);
      arrivals.fresh.set(item.id, stamp + PRESS_MS);
    }
  }
  arrivals.seen = Math.max(arrivals.seen, items.at(-1)?.seq ?? -1);
  for (const [id, until] of arrivals.fresh) if (until < stamp) arrivals.fresh.delete(id);

  const list: ReactNode[] = [];
  let cursor = 0;
  for (const index of order) {
    const row = rows[index] as TimelineRow;
    if (index > cursor) {
      const height = (layout.tops[index] as number) - (layout.tops[cursor] as number);
      list.push(
        <div
          key={cursor === 0 ? 'space-top' : `space-${(rows[cursor] as TimelineRow).key}`}
          className="th-spacer"
          style={{ height }}
        />,
      );
    }
    const ahead = index === 0 ? null : (rows[index - 1] as TimelineRow).kind;
    const lively = row.kind === 'working' || (row.kind === 'work' && row.live);
    list.push(
      <Slot
        key={row.key}
        row={row}
        gap={gapBefore(ahead, row.kind)}
        size={(layout.tops[index + 1] as number) - (layout.tops[index] as number)}
        attach={attach}
        activity={lively ? activity : null}
        keyboard={row.key === waiting}
        entering={(row.kind === 'user' || row.kind === 'footer') && arrivals.fresh.has(row.item.id)}
        latest={row.key === lastFooter && index === count - 1}
        actions={actions}
        render={renderRow}
        previous={renderRow === undefined ? null : (rows[index - 1] ?? null)}
        next={renderRow === undefined ? null : (rows[index + 1] ?? null)}
      />,
    );
    cursor = index + 1;
  }
  if (cursor < count) {
    list.push(
      <div
        key="space-end"
        className="th-spacer"
        style={{ height: layout.total - (layout.tops[cursor] as number) }}
      />,
    );
  }

  return (
    <div className={cx('th-root', className)} data-away={jumps ? '' : undefined}>
      <div
        ref={scroller}
        className="th-scroll"
        data-running={running ? '' : undefined}
        data-quiet-bar={mapped ? '' : undefined}
        role="log"
        aria-label={s.conversation}
        aria-relevant="additions"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region has to take the keyboard
        tabIndex={0}
      >
        <div ref={column} className="th-col">
          {(hasOlder || loadingOlder) && (
            <div className="th-older" role="status">
              {loadingOlder && (
                <>
                  <Spinner size={14} />
                  <span>{s.loadingEarlier}</span>
                </>
              )}
            </div>
          )}
          <div ref={origin} className="th-origin" />
          <ThreadContext.Provider value={context}>
            <LiveTextContext.Provider value={liveTexts === undefined ? around : liveTexts}>
              <MediaViewerProvider threadId={threadId} items={items}>
                {list}
              </MediaViewerProvider>
            </LiveTextContext.Provider>
          </ThreadContext.Provider>
        </div>
      </div>
      <ScrollMap ticks={ticks} seen={seen} room={viewport * MAP_ROOM} onTick={onTick} />
      <button
        type="button"
        className="th-jump ui-glass"
        data-weight="thick"
        data-hidden={jumps ? undefined : ''}
        tabIndex={jumps ? 0 : -1}
        aria-hidden={!jumps}
        onClick={jump}
      >
        {/* Away from the end of a turn that works, it carries the sign the end is showing. */}
        {jumps && running ? <WorkingIndicator size={12} /> : <Icon name="arrow-down" size={14} />}
        {s.jumpToLatest}
      </button>
    </div>
  );
}

/**
 * A thread's items as a conversation. Give it the items and the callbacks; it
 * groups them into turns and work, keeps the scroll where the person wants it,
 * and remembers that place per thread.
 */
export function Timeline(props: TimelineProps) {
  return <TimelineView key={props.threadId} {...props} />;
}
