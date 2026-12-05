import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { copyText } from '../../../ui/CopyButton';
import type { HighlightToken } from '../../thread/highlight';
import {
  type Hit,
  hitsInLine,
  type LineIndex,
  type LineWindow,
  linesText,
  lineText,
  type Matches,
  paintLine,
  windowOf,
} from './lines';
import { useHighlight } from './useHighlight';

/** Lines picked for a message: 1-based, in the order they were picked. */
export interface LineSelection {
  readonly anchor: number;
  readonly head: number;
  /** Picked on the line numbers, or read from a selection of the text itself. */
  readonly origin: 'gutter' | 'text';
}

export interface CodeViewHandle {
  /** Brings a line (1-based) into view: to the middle unless it is already in sight, or to the top. */
  reveal(line: number, where?: 'center' | 'top'): void;
  /** The first line in sight (1-based). */
  topLine(): number;
  focus(): void;
}

export interface CodeViewProps {
  readonly ref?: Ref<CodeViewHandle>;
  /** Names the view for assistive technology. */
  readonly label: string;
  readonly index: LineIndex;
  /** The highlighter's name for the language; `''` stays plain. */
  readonly language: string;
  /** Long lines wrap. Only offered for files short enough to lay out whole. */
  readonly wrap: boolean;
  readonly matches: Matches;
  /** Index into `matches.starts` of the selected match, or -1. */
  readonly activeMatch: number;
  readonly selection: LineSelection | null;
  /** The line the person is on (1-based), or null. */
  readonly current: number | null;
  /** The line to open at (1-based). Read once, when the view mounts. */
  readonly startLine: number;
  /** Open with that line in the middle (a line that was asked for) instead of on top (where the view was left). */
  readonly startCentered?: boolean;
  readonly onSelection: (selection: LineSelection | null) => void;
  readonly onCurrent: (line: number) => void;
  /** The view stopped scrolling with this line on top. */
  readonly onSettled: (topLine: number) => void;
}

/** A line longer than this is cut on screen: one endless line must not stall the layout. */
const MAX_LINE = 5_000;
/** Lines per block when lines wrap; blocks out of sight are skipped by the layout. */
const BLOCK = 100;
/** How long the view rests before it reports where it stopped. */
const SETTLE_MS = 400;
/** While picking lines past an edge, the view scrolls this often… */
const DRAG_TICK_MS = 50;
/** …by this many lines. */
const DRAG_LINES = 3;

/** The height of a line when the styles do not say. */
const FALLBACK_LINE = 19;

const NO_WINDOW: LineWindow = { first: 0, last: 0 };

interface LineProps {
  /** 1-based. */
  readonly number: number;
  readonly text: string;
  readonly tokens: readonly HighlightToken[] | null;
  readonly hits: readonly Hit[];
  /** Picked on the line numbers: the whole row is marked. */
  readonly picked: boolean;
  /** Inside a selection of the text: only the number is marked. */
  readonly marked: boolean;
  readonly current: boolean;
}

function colored(tokens: readonly HighlightToken[]): ReactNode {
  return tokens.map(([text, scope], at) =>
    scope === '' ? (
      text
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the tokens of a line do not move
      <span key={at} className={`syn-${scope}`}>
        {text}
      </span>
    ),
  );
}

const Line = memo(function Line({
  number,
  text,
  tokens,
  hits,
  picked,
  marked,
  current,
}: LineProps) {
  let content: ReactNode;
  if (text.length > MAX_LINE) {
    content = (
      <>
        {text.slice(0, MAX_LINE)}
        <span className="dv-cut">…</span>
      </>
    );
  } else if (hits.length > 0) {
    content = paintLine(tokens ?? [[text, '']], hits).map((run, at) =>
      run.hit === 0 ? (
        run.scope === '' ? (
          run.text
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the runs of a line do not move
          <span key={at} className={`syn-${run.scope}`}>
            {run.text}
          </span>
        )
      ) : (
        <mark
          // biome-ignore lint/suspicious/noArrayIndexKey: the runs of a line do not move
          key={at}
          className={run.scope === '' ? 'dv-hit' : `dv-hit syn-${run.scope}`}
          data-active={run.hit === 2 ? '' : undefined}
        >
          {run.text}
        </mark>
      ),
    );
  } else {
    content = tokens === null ? text : colored(tokens);
  }
  return (
    <div
      className="dv-line"
      data-line={number}
      data-picked={picked ? '' : undefined}
      data-marked={marked ? '' : undefined}
      data-current={current ? '' : undefined}
    >
      <span className="dv-num">{number}</span>
      <span className="dv-code">{content}</span>
    </div>
  );
});

function lineOfNode(node: Node | null, within: HTMLElement): HTMLElement | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  const row = element?.closest<HTMLElement>('[data-line]') ?? null;
  return row !== null && within.contains(row) ? row : null;
}

/** The lines a selection of the text covers, or null when it is not inside the view. */
function linesOfSelection(within: HTMLElement): { from: number; to: number } | null {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const first = lineOfNode(range.startContainer, within);
  const last = lineOfNode(range.endContainer, within);
  if (first === null || last === null) return null;
  const from = Number(first.dataset.line);
  let to = Number(last.dataset.line);
  if (to > from) {
    // A selection dragged to the start of a line does not include that line.
    try {
      const probe = document.createRange();
      probe.selectNodeContents(last);
      probe.setEnd(range.endContainer, range.endOffset);
      if (probe.toString() === '' || probe.toString() === last.dataset.line) to--;
    } catch {
      // The end is not inside the row: keep the line.
    }
  }
  return { from, to };
}

/**
 * A file's text, read-only: line numbers, syntax colors, matches of a search,
 * lines picked for a message. Lines have one height, so only those in sight
 * (and a few around) are in the document however long the file is; when lines
 * wrap, every line is there and the layout skips the blocks out of sight.
 */
export function CodeView({
  ref,
  label,
  index,
  language,
  wrap,
  matches,
  activeMatch,
  selection,
  current,
  startLine,
  startCentered = false,
  onSelection,
  onCurrent,
  onSettled,
}: CodeViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  /** The height of a line in px, read from the styles; null until the view is in the document. */
  const [lineHeight, setLineHeight] = useState<number | null>(null);
  const [range, setRange] = useState<LineWindow>(NO_WINDOW);
  const placed = useRef(false);
  const widest = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ onSelection, onCurrent, onSettled, selection, index, wrap });
  latest.current = { onSelection, onCurrent, onSettled, selection, index, wrap };
  const count = index.count;

  const measure = (): void => {
    const element = scroller.current;
    if (element === null || lineHeight === null || wrap) return;
    const next = windowOf({
      scrollTop: element.scrollTop,
      viewport: element.clientHeight,
      lineHeight,
      count,
    });
    setRange((previous) =>
      previous.first === next.first && previous.last === next.last ? previous : next,
    );
  };
  const measureRef = useRef(measure);
  measureRef.current = measure;

  const topLine = (): number => {
    const element = scroller.current;
    if (element === null) return 1;
    if (!latest.current.wrap) {
      return lineHeight === null ? 1 : Math.floor(element.scrollTop / lineHeight) + 1;
    }
    const top = element.getBoundingClientRect().top;
    for (const block of element.querySelectorAll<HTMLElement>('.dv-block')) {
      if (block.getBoundingClientRect().bottom <= top) continue;
      for (const row of block.querySelectorAll<HTMLElement>('[data-line]')) {
        if (row.getBoundingClientRect().bottom > top + 1) return Number(row.dataset.line);
      }
    }
    return 1;
  };
  const topLineRef = useRef(topLine);
  topLineRef.current = topLine;

  const reveal = (line: number, where: 'center' | 'top' = 'center'): void => {
    const element = scroller.current;
    if (element === null) return;
    const target = Math.max(1, Math.min(count, line));
    if (latest.current.wrap) {
      element
        .querySelector(`[data-line="${target}"]`)
        ?.scrollIntoView({ block: where === 'top' ? 'start' : 'nearest' });
      return;
    }
    if (lineHeight === null) return;
    const top = (target - 1) * lineHeight;
    const viewport = element.clientHeight;
    if (where === 'top') element.scrollTop = top;
    else if (top < element.scrollTop || top + lineHeight > element.scrollTop + viewport) {
      element.scrollTop = Math.max(0, top - (viewport - lineHeight) / 2);
    }
    measureRef.current();
  };

  useImperativeHandle(ref, () => ({
    reveal,
    topLine: () => topLineRef.current(),
    focus: () => scroller.current?.focus({ preventScroll: true }),
  }));

  // The line height comes from the styles (it follows the text size setting).
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const read = (): void => {
      const height = Number.parseFloat(getComputedStyle(element).lineHeight);
      // Without the styles there is still a text to show: a usual height stands in.
      setLineHeight(Number.isFinite(height) && height > 0 ? height : FALLBACK_LINE);
    };
    read();
    const observer = new ResizeObserver(() => {
      read();
      measureRef.current();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Once the lines have a height, the view opens where it was left.
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed once, when the height is known
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || lineHeight === null || placed.current) return;
    placed.current = true;
    if (startLine > 1) {
      const top = (Math.min(count, startLine) - 1) * lineHeight;
      if (wrap) reveal(startLine, startCentered ? 'center' : 'top');
      else if (startCentered) {
        element.scrollTop = Math.max(0, top - (element.clientHeight - lineHeight) / 2);
      } else element.scrollTop = top;
    }
    measure();
  }, [lineHeight]);

  // Another text, or wrapping switched: what is in sight is worked out again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `measure` reads the latest values itself
  useLayoutEffect(() => {
    widest.current = 0;
    if (sizer.current !== null) sizer.current.style.minWidth = '';
    measure();
  }, [index, wrap, lineHeight]);

  // The widest line seen so far keeps the horizontal scrollbar from jumping as lines come and go.
  useLayoutEffect(() => {
    const element = sizer.current;
    if (element === null || wrap || range.last === 0) return;
    const width = element.scrollWidth;
    if (width > widest.current) {
      widest.current = width;
      element.style.minWidth = `${width}px`;
    }
  }, [range, wrap]);

  // The selected match is brought into sight sideways too, once.
  const shownMatch = useRef(-1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again when the lines in sight change, until the match is there
  useLayoutEffect(() => {
    if (activeMatch < 0) {
      shownMatch.current = -1;
      return;
    }
    if (shownMatch.current === activeMatch) return;
    const element = scroller.current;
    const mark = element?.querySelector<HTMLElement>('.dv-hit[data-active]');
    if (element == null || mark == null) return;
    shownMatch.current = activeMatch;
    const box = mark.getBoundingClientRect();
    const frame = element.getBoundingClientRect();
    const gutter = element.querySelector<HTMLElement>('.dv-num')?.offsetWidth ?? 0;
    if (box.left < frame.left + gutter) {
      element.scrollLeft -= frame.left + gutter - box.left + 24;
    } else if (box.right > frame.right) {
      element.scrollLeft += box.right - frame.right + 24;
    }
  }, [activeMatch, matches, range]);

  // A view that goes away mid-scroll still says where it was.
  const lastTop = useRef<number | null>(null);
  useEffect(
    () => () => {
      clearTimeout(settle.current);
      if (lastTop.current !== null) latest.current.onSettled(lastTop.current);
    },
    [],
  );

  const onScroll = (): void => {
    measure();
    const element = scroller.current;
    if (element !== null && lineHeight !== null && !wrap) {
      lastTop.current = Math.floor(element.scrollTop / lineHeight) + 1;
    }
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      lastTop.current = null;
      latest.current.onSettled(topLineRef.current());
    }, SETTLE_MS);
  };

  // ------------------------------------------------------------- picking lines

  const lineAt = (clientY: number): number | null => {
    const element = scroller.current;
    if (element === null) return null;
    const frame = element.getBoundingClientRect();
    const y = Math.max(frame.top + 1, Math.min(frame.bottom - 2, clientY));
    if (!latest.current.wrap && lineHeight !== null) {
      const line = Math.floor((y - frame.top + element.scrollTop) / lineHeight) + 1;
      return Math.max(1, Math.min(count, line));
    }
    const row = lineOfNode(document.elementFromPoint(frame.left + 4, y), element);
    return row === null ? null : Number(row.dataset.line);
  };

  const pickFromNumbers = (event: ReactPointerEvent<HTMLDivElement>, row: HTMLElement): void => {
    const element = scroller.current;
    if (element === null) return;
    // The press picks lines; it must not start a selection of the text as well.
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    element.focus({ preventScroll: true });
    const line = Number(row.dataset.line);
    const held = latest.current.selection;
    const anchor = event.shiftKey && held !== null ? held.anchor : line;
    let head = line;
    latest.current.onSelection({ anchor, head, origin: 'gutter' });
    latest.current.onCurrent(line);

    let pointerY = event.clientY;
    let timer: ReturnType<typeof setInterval> | undefined;
    const extend = (): void => {
      const next = lineAt(pointerY);
      if (next === null || next === head) return;
      head = next;
      latest.current.onSelection({ anchor, head, origin: 'gutter' });
    };
    const tick = (): void => {
      const frame = element.getBoundingClientRect();
      const step = (lineHeight ?? FALLBACK_LINE) * DRAG_LINES;
      if (pointerY < frame.top) element.scrollTop -= step;
      else if (pointerY > frame.bottom) element.scrollTop += step;
      extend();
    };
    const onMove = (move: PointerEvent): void => {
      pointerY = move.clientY;
      const frame = element.getBoundingClientRect();
      const outside = pointerY < frame.top || pointerY > frame.bottom;
      if (outside && timer === undefined) timer = setInterval(tick, DRAG_TICK_MS);
      if (!outside && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
      extend();
    };
    const end = (): void => {
      clearInterval(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const element = scroller.current;
    const target = event.target as HTMLElement;
    if (element === null) return;
    const number = target.closest<HTMLElement>('.dv-num');
    if (number !== null) {
      const row = number.closest<HTMLElement>('[data-line]');
      if (row !== null) pickFromNumbers(event, row);
      return;
    }
    // A selection of the text counts as its lines, read when the button comes up (wherever that is).
    const onUp = (): void => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setTimeout(() => {
        const lines = linesOfSelection(element);
        if (lines !== null) {
          latest.current.onSelection({ anchor: lines.from, head: lines.to, origin: 'text' });
        }
      }, 0);
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    const element = scroller.current;
    const target = event.target as HTMLElement;
    if (element === null || target.closest('.dv-num') !== null) return;
    const selected = window.getSelection();
    if (selected !== null && !selected.isCollapsed) return;
    const row = lineOfNode(target, element);
    if (row === null) return;
    // A plain press puts the person on that line and lets go of what was picked.
    latest.current.onCurrent(Number(row.dataset.line));
    if (latest.current.selection !== null) latest.current.onSelection(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const held = latest.current.selection;
    if (event.key === 'Escape' && held !== null) {
      event.preventDefault();
      event.stopPropagation();
      window.getSelection()?.removeAllRanges();
      latest.current.onSelection(null);
      return;
    }
    if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    if (event.key === 'a' || event.key === 'A') {
      // "Everything" is this file, not the whole window.
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      latest.current.onSelection({ anchor: 1, head: count, origin: 'gutter' });
    } else if (event.key === 'c' || event.key === 'C') {
      const selected = window.getSelection();
      if (held === null || held.origin !== 'gutter') return;
      if (selected !== null && !selected.isCollapsed) return;
      event.preventDefault();
      void copyText(linesText(latest.current.index, held.anchor, held.head));
    }
  };

  // ------------------------------------------------------------------ drawing

  const first = wrap ? 0 : range.first;
  const last = wrap ? count : Math.min(count, range.last);
  const tokensOf = useHighlight(index, language, first, last);
  const pickedFrom = selection === null ? 0 : Math.min(selection.anchor, selection.head);
  const pickedTo = selection === null ? -1 : Math.max(selection.anchor, selection.head);
  const byNumbers = selection?.origin === 'gutter';

  const line = (at: number): ReactNode => {
    const number = at + 1;
    const inside = number >= pickedFrom && number <= pickedTo;
    return (
      <Line
        key={at}
        number={number}
        text={lineText(index, at)}
        tokens={tokensOf(at)}
        hits={hitsInLine(index, at, matches, activeMatch)}
        picked={inside && byNumbers}
        marked={inside && !byNumbers}
        current={number === current}
      />
    );
  };

  let body: ReactNode;
  if (wrap) {
    const blocks: ReactNode[] = [];
    for (let start = 0; start < count; start += BLOCK) {
      const rows: ReactNode[] = [];
      for (let at = start; at < Math.min(count, start + BLOCK); at++) rows.push(line(at));
      blocks.push(
        <div key={start} className="dv-block">
          {rows}
        </div>,
      );
    }
    body = (
      <div ref={sizer} className="dv-sizer">
        {blocks}
      </div>
    );
  } else {
    const rows: ReactNode[] = [];
    for (let at = first; at < last; at++) rows.push(line(at));
    const height = lineHeight ?? 0;
    body = (
      <div
        ref={sizer}
        className="dv-sizer"
        style={{ height: count * height, paddingTop: first * height }}
      >
        {rows}
      </div>
    );
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a scrolling region of text, not a landmark section
    <div
      ref={scroller}
      className="dv-scroll"
      role="region"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must be reachable from the keyboard
      tabIndex={0}
      data-wrap={wrap ? '' : undefined}
      style={{ '--dv-digits': String(count).length } as CSSProperties}
      onScroll={onScroll}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {body}
    </div>
  );
}
