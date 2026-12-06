import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { DiffHunk, DiffLine } from '../../../../shared/git';
import {
  Badge,
  Button,
  Checkbox,
  Icon,
  IconButton,
  Menu,
  MiddleTruncate,
  Spinner,
  Textarea,
} from '../../../ui';
import { type HighlightToken, highlight } from '../../thread/highlight';
import { Counts } from '../Counts';
import type { ShipWords } from '../strings';
import { statusGlyph } from './glyphs';
import {
  type FileModel,
  type FindMatch,
  type Layout,
  linesOf,
  MAX_COLUMNS,
  type Marks,
  type Metrics,
  type Row,
  type RowModel,
  rowAt,
  sameLines,
} from './rows';

/** Rows kept mounted above and below what is seen. */
const OVERSCAN = 14;

export interface LineSelection {
  /** Row indexes, in the order they were picked. */
  readonly anchor: number;
  readonly head: number;
  /** Side by side: which side the lines were picked on. */
  readonly side: 'old' | 'new' | null;
  /** The note field is open under the selection. */
  readonly writing: boolean;
}

export interface DiffHandle {
  /** Brings a file's header to the top. */
  scrollToFile(path: string): void;
  /** Brings a row into view, centered when it is outside. */
  revealRow(index: number): void;
  /** The scrolling element, for measurements. */
  scroller(): HTMLElement | null;
}

export interface DiffViewProps {
  readonly handle: RefObject<DiffHandle | null>;
  readonly model: RowModel;
  readonly files: readonly FileModel[];
  readonly layout: Layout;
  readonly metrics: Metrics;
  /** Width of one character cell of the code font, in px. */
  readonly charWidth: number;
  readonly words: ShipWords;
  readonly matches: readonly FindMatch[];
  /** Index into `matches` of the one the person is on; -1 for none. */
  readonly matchIndex: number;
  /** Lines can be picked and noted (the thread has a message to add to). */
  readonly canNote: boolean;
  readonly viewed: ReadonlySet<string>;
  /** Paths whose every change is staged. */
  readonly staged: ReadonlySet<string>;
  readonly fileMenu: (file: FileModel) => ReactNode;
  /** Null when no action applies to hunks here. */
  readonly hunkMenu: ((row: Extract<Row, { kind: 'hunk' }>) => ReactNode) | null;
  readonly onToggleFile: (path: string) => void;
  readonly onViewed: (path: string, viewed: boolean) => void;
  readonly onExpand: (path: string, hunkIndex: number) => void;
  readonly onLoad: (path: string) => void;
  readonly onNote: (path: string, lines: readonly DiffLine[], note: string) => void;
  /** The file at the top of what is seen. */
  readonly onTopFile?: (path: string | null) => void;
}

// ------------------------------------------------------------- highlighting

const tokenStore = new WeakMap<DiffLine, readonly HighlightToken[]>();
/** The expansions a file was last colored with: the same ones are not colored twice. */
const tokenized = new WeakMap<object, unknown>();

const LANGUAGE: Readonly<Record<string, string>> = {
  mts: 'typescript',
  cts: 'typescript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsonc: 'json',
  json5: 'json',
  htm: 'xml',
  vue: 'xml',
  svelte: 'xml',
  svg: 'xml',
  hpp: 'cpp',
  hh: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  pyi: 'python',
  zsh: 'bash',
  psm1: 'powershell',
  lock: 'yaml',
};

export function languageFor(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (name === 'makefile') return 'makefile';
  if (name === 'dockerfile') return 'dockerfile';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '';
  const extension = name.slice(dot + 1);
  return LANGUAGE[extension] ?? extension;
}

/** Colors a file's lines, each side read as the text it is. Resolves true when anything was colored. */
async function tokenize(model: FileModel): Promise<boolean> {
  const diff = model.diff;
  if (diff === null || tokenized.get(diff) === model.expanded) return false;
  tokenized.set(diff, model.expanded);
  const language = languageFor(model.file.path);
  if (language === '') return false;
  const newer: DiffLine[] = [];
  const older: DiffLine[] = [];
  diff.hunks.forEach((hunk, index) => {
    for (const line of [...(model.expanded.get(index) ?? []), ...hunk.lines]) {
      if (line.kind !== 'del') newer.push(line);
      if (line.kind !== 'add') older.push(line);
    }
  });
  const color = async (lines: DiffLine[], only: DiffLine['kind'] | null): Promise<boolean> => {
    const wanted = lines.filter(
      (line) => (only === null || line.kind === only) && !tokenStore.has(line),
    );
    if (wanted.length === 0) return false;
    const result = await highlight(language, lines.map((line) => line.text).join('\n'));
    if (result === null || result.length !== lines.length) return false;
    lines.forEach((line, index) => {
      if (only !== null && line.kind !== only) return;
      const tokens = result[index];
      if (tokens !== undefined) tokenStore.set(line, tokens);
    });
    return true;
  };
  const [a, b] = await Promise.all([color(newer, null), color(older, 'del')]);
  return a || b;
}

// ------------------------------------------------------------------- pieces

function clip(text: string): string {
  return text.length > MAX_COLUMNS ? `${text.slice(0, MAX_COLUMNS)}…` : text;
}

/** A line's text as spans: syntax scope, word emphasis and find marks, cut where any of them changes. */
function code(
  line: DiffLine,
  marks: Marks | null,
  finds: readonly FindMatch[] | undefined,
  current: FindMatch | null,
): ReactNode {
  const text = clip(line.text);
  const tokens = tokenStore.get(line);
  const plain = marks === null && finds === undefined;
  if (plain && tokens === undefined) return text;
  let length = 0;
  if (tokens !== undefined) for (const [part] of tokens) length += part.length;
  const scoped = tokens !== undefined && length === line.text.length ? tokens : undefined;
  if (plain) {
    if (scoped === undefined) return text;
    let at = 0;
    const out: ReactNode[] = [];
    for (let index = 0; index < scoped.length && at < text.length; index++) {
      const [part, scope] = scoped[index] as HighlightToken;
      const shown = at + part.length > MAX_COLUMNS ? part.slice(0, MAX_COLUMNS - at) : part;
      at += part.length;
      out.push(
        scope === '' ? (
          shown
        ) : (
          <span key={index} className={`syn-${scope}`}>
            {shown}
          </span>
        ),
      );
    }
    if (line.text.length > MAX_COLUMNS) out.push('…');
    return out;
  }

  const cuts = new Set<number>([0, text.length]);
  const scopes: [number, string][] = [];
  if (scoped !== undefined) {
    let at = 0;
    for (const [part, scope] of scoped) {
      scopes.push([at, scope]);
      at += part.length;
      if (at < text.length) cuts.add(at);
    }
  }
  const within = (value: number): number => Math.max(0, Math.min(text.length, value));
  for (const [start, end] of marks ?? []) {
    cuts.add(within(start));
    cuts.add(within(end));
  }
  for (const match of finds ?? []) {
    cuts.add(within(match.start));
    cuts.add(within(match.end));
  }
  const points = [...cuts].sort((a, b) => a - b);
  const out: ReactNode[] = [];
  let scopeAt = 0;
  for (let index = 0; index < points.length - 1; index++) {
    const start = points[index] as number;
    const end = points[index + 1] as number;
    if (end <= start) continue;
    while (scopeAt + 1 < scopes.length && (scopes[scopeAt + 1] as [number, string])[0] <= start) {
      scopeAt++;
    }
    const scope = scopes[scopeAt]?.[1] ?? '';
    const marked = (marks ?? []).some(([a, b]) => a <= start && end <= b);
    const found = (finds ?? []).find((match) => match.start <= start && end <= match.end);
    const classes =
      (scope === '' ? '' : `syn-${scope}`) +
      (marked ? ' ship-word' : '') +
      (found === undefined ? '' : found === current ? ' ship-find ship-find-on' : ' ship-find');
    out.push(
      classes === '' ? (
        text.slice(start, end)
      ) : (
        <span key={start} className={classes.trim()}>
          {text.slice(start, end)}
        </span>
      ),
    );
  }
  return out;
}

// --------------------------------------------------------------------- rows

const SIGN: Readonly<Record<DiffLine['kind'], string>> = { add: '+', del: '−', context: '' };

interface LineRowProps {
  readonly index: number;
  readonly top: number;
  readonly line: DiffLine;
  readonly marks: Marks | null;
  readonly finds: readonly FindMatch[] | undefined;
  readonly current: FindMatch | null;
  readonly selected: boolean;
  readonly cursor: boolean;
  readonly canNote: boolean;
  /** Changes when the line's colors arrive. */
  readonly tint: number;
}

const LineRow = memo(function LineRow({
  index,
  top,
  line,
  marks,
  finds,
  current,
  selected,
  cursor,
  canNote,
}: LineRowProps) {
  return (
    <div
      className="ship-row ship-line"
      data-row={index}
      data-kind={line.kind}
      data-sel={selected ? '' : undefined}
      data-cursor={cursor ? '' : undefined}
      style={{ top }}
    >
      <span className="ship-num" data-num={canNote ? 'old' : undefined}>
        {line.oldLine ?? ''}
      </span>
      <span className="ship-num" data-num={canNote ? 'new' : undefined}>
        {line.newLine ?? ''}
      </span>
      <span className="ship-sign">{SIGN[line.kind]}</span>
      <span className="ship-code">
        <span className="ship-code-in">{code(line, marks, finds, current)}</span>
      </span>
    </div>
  );
});

interface PairRowProps {
  readonly index: number;
  readonly top: number;
  readonly left: DiffLine | null;
  readonly right: DiffLine | null;
  readonly leftMarks: Marks | null;
  readonly rightMarks: Marks | null;
  readonly leftFinds: readonly FindMatch[] | undefined;
  readonly rightFinds: readonly FindMatch[] | undefined;
  readonly current: FindMatch | null;
  readonly selected: 'old' | 'new' | 'both' | null;
  readonly cursor: boolean;
  readonly canNote: boolean;
  readonly tint: number;
}

function Half({
  line,
  side,
  marks,
  finds,
  current,
  selected,
  canNote,
}: {
  readonly line: DiffLine | null;
  readonly side: 'old' | 'new';
  readonly marks: Marks | null;
  readonly finds: readonly FindMatch[] | undefined;
  readonly current: FindMatch | null;
  readonly selected: boolean;
  readonly canNote: boolean;
}) {
  if (line === null) return <span className="ship-half" data-kind="none" />;
  return (
    <span className="ship-half" data-kind={line.kind} data-sel={selected ? '' : undefined}>
      <span className="ship-num" data-num={canNote ? side : undefined}>
        {side === 'old' ? line.oldLine : line.newLine}
      </span>
      <span className="ship-sign">{SIGN[line.kind]}</span>
      <span className="ship-code">
        <span className="ship-code-in">{code(line, marks, finds, current)}</span>
      </span>
    </span>
  );
}

const PairRow = memo(function PairRow(props: PairRowProps) {
  const { index, top, left, right, selected, cursor, canNote, current } = props;
  return (
    <div
      className="ship-row ship-pair"
      data-row={index}
      data-cursor={cursor ? '' : undefined}
      style={{ top }}
    >
      <Half
        line={left}
        side="old"
        marks={props.leftMarks}
        finds={props.leftFinds}
        current={current}
        selected={selected === 'old' || selected === 'both'}
        canNote={canNote}
      />
      <Half
        line={right}
        side="new"
        marks={props.rightMarks}
        finds={props.rightFinds}
        current={current}
        selected={selected === 'new' || selected === 'both'}
        canNote={canNote}
      />
    </div>
  );
});

interface FileHeadProps {
  readonly model: FileModel;
  readonly top: number | null;
  /** The first file of the list: the panel's own line above it is its top line. */
  readonly first?: boolean;
  readonly words: ShipWords;
  readonly viewed: boolean;
  readonly staged: boolean;
  readonly menu: ReactNode;
  readonly onToggle: (path: string) => void;
  readonly onViewed: (path: string, viewed: boolean) => void;
}

const FileHead = memo(function FileHead({
  model,
  top,
  first = false,
  words: s,
  viewed,
  staged,
  menu,
  onToggle,
  onViewed,
}: FileHeadProps) {
  const { file } = model;
  const glyph = statusGlyph(file.status);
  // The cut falls on the last slash, however short the path: the folders give way, the name stays.
  const name = file.path.slice(file.path.lastIndexOf('/') + 1);
  const keep = Math.min(28, Math.ceil((name.length + 1) / 2));
  return (
    <div
      className="ship-row ship-file"
      data-file={file.path}
      data-stuck={top === null ? '' : undefined}
      data-first={first && top !== null ? '' : undefined}
      data-collapsed={model.collapsed ? '' : undefined}
      style={top === null ? undefined : { top }}
    >
      <button
        type="button"
        className="ship-file-main"
        aria-expanded={!model.collapsed}
        onClick={() => onToggle(file.path)}
      >
        <Icon name={model.collapsed ? 'chevron-right' : 'chevron-down'} size={12} />
        <span className="ship-glyph" data-kind={glyph.kind} aria-hidden>
          {glyph.letter}
        </span>
        <MiddleTruncate text={file.path} keep={keep} className="ship-file-path" />
        {file.oldPath !== null && file.oldPath !== file.path && (
          <span className="ship-file-from">{s.renamedFrom(file.oldPath)}</span>
        )}
      </button>
      {staged && <Badge>{s.staged}</Badge>}
      <Counts added={file.added} removed={file.removed} />
      <Checkbox
        checked={viewed}
        onCheckedChange={(checked) => onViewed(file.path, checked)}
        className="ship-viewed"
      >
        {s.viewed}
      </Checkbox>
      <Menu align="end" trigger={<IconButton label={s.fileActions} icon="ellipsis" size={24} />}>
        {menu}
      </Menu>
    </div>
  );
});

/** The air above and under the note box (its margin, twice). */
const NOTE_AIR = 8;

interface NoteBoxProps {
  readonly top: number;
  /** Its height, as it grows with the text: the rows under it move down by it. */
  readonly onSize: (height: number) => void;
  readonly label: string;
  readonly words: ShipWords;
  readonly onAdd: (note: string) => void;
  readonly onCancel: () => void;
}

function NoteBox({ top, label, words: s, onAdd, onCancel, onSize }: NoteBoxProps) {
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sized = useRef(onSize);
  sized.current = onSize;
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    sized.current(element.offsetHeight + NOTE_AIR);
    const observer = new ResizeObserver(() => sized.current(element.offsetHeight + NOTE_AIR));
    observer.observe(element);
    return () => {
      observer.disconnect();
      sized.current(0);
    };
  }, []);
  const add = (): void => {
    if (text.trim() !== '') onAdd(text.trim());
  };
  return (
    <div ref={box} className="ship-note" style={{ top }} data-ship="note">
      <span className="ship-note-on">{label}</span>
      <Textarea
        ref={field}
        className="ship-note-text"
        maxHeight="160px"
        aria-label={s.addNote}
        placeholder={s.notePlaceholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            add();
          }
        }}
      />
      <span className="ship-note-actions">
        <Button variant="quiet" size={28} onClick={onCancel}>
          {s.cancel}
        </Button>
        <Button
          variant="primary"
          size={28}
          disabled={text.trim() === ''}
          data-ship="note-add"
          onClick={add}
        >
          {s.noteAdd}
        </Button>
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ the view

/**
 * The diff, drawn as a window over rows of known height: only what is seen
 * (and a little around it) is in the document, whatever the size of the diff.
 * Long lines do not wrap; one bar at the bottom moves every line sideways.
 */
export function DiffView({
  handle,
  model,
  files,
  layout,
  metrics,
  charWidth,
  words: s,
  matches,
  matchIndex,
  canNote,
  viewed,
  staged,
  fileMenu,
  hunkMenu,
  onToggleFile,
  onViewed,
  onExpand,
  onLoad,
  onNote,
  onTopFile,
}: DiffViewProps) {
  const scroller = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0, width: 0 });
  const [selection, setSelection] = useState<LineSelection | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  // The height of the note being written: the rows under it stand that much lower.
  const [noteGap, setNoteGap] = useState(0);
  const [tint, setTint] = useState(0);
  const frame = useRef(0);
  const { rows, offsets } = model;
  const total = offsets[rows.length] ?? 0;

  // What is seen, in rows.
  const first = Math.max(0, rowAt(offsets, view.top) - OVERSCAN);
  const last = Math.min(rows.length - 1, rowAt(offsets, view.top + view.height) + OVERSCAN);

  const measure = useCallback(() => {
    const element = scroller.current;
    if (element === null) return;
    setView((previous) => {
      const next = {
        top: element.scrollTop,
        height: element.clientHeight,
        width: element.clientWidth,
      };
      return previous.top === next.top &&
        previous.height === next.height &&
        previous.width === next.width
        ? previous
        : next;
    });
  }, []);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure]);

  const onScroll = (): void => {
    if (frame.current !== 0) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      measure();
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // The rows changed under the person (a file arrived, lines were shown): what they were
  // reading stays where it was.
  const anchor = useRef<{ key: string; delta: number } | null>(null);
  const keyIndex = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row, index) => {
      map.set(row.key, index);
    });
    return map;
  }, [rows]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const held = anchor.current;
    if (held !== null) {
      const index = keyIndex.get(held.key);
      if (index !== undefined) {
        const wanted = (offsets[index] as number) + held.delta;
        if (Math.abs(element.scrollTop - wanted) > 0.5) element.scrollTop = wanted;
      }
    }
    measure();
  }, [keyIndex, offsets, measure]);
  useEffect(() => {
    const at = rowAt(offsets, view.top);
    const row = rows[at];
    anchor.current =
      row === undefined ? null : { key: row.key, delta: view.top - (offsets[at] as number) };
  }, [rows, offsets, view.top]);

  // The file at the top, for the header that stays and for the file list.
  const topRow = rows[rowAt(offsets, view.top)];
  const topFile = topRow === undefined ? null : (files[topRow.fileIndex] ?? null);
  const stuck = topRow !== undefined && topRow.kind !== 'file' && topRow.kind !== 'space';
  const topPath = topFile?.file.path ?? null;
  useEffect(() => onTopFile?.(topPath), [topPath, onTopFile]);

  // Colors for the files in view, a moment after they stop moving.
  useEffect(() => {
    const timer = setTimeout(() => {
      const seen = new Set<FileModel>();
      for (let index = first; index <= last; index++) {
        const row = rows[index];
        if (row === undefined || (row.kind !== 'line' && row.kind !== 'pair')) continue;
        const file = files[row.fileIndex];
        if (file !== undefined) seen.add(file);
      }
      for (const file of seen) {
        void tokenize(file).then((colored) => {
          if (colored) setTint((value) => value + 1);
        });
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [first, last, rows, files]);

  // Sideways: one offset for every line.
  const gutter =
    layout === 'unified'
      ? 2 * (model.digits * charWidth + 16) + charWidth * 2
      : model.digits * charWidth + 16 + charWidth * 2;
  const cell = Math.max(0, (layout === 'unified' ? view.width : view.width / 2) - gutter);
  const content = Math.min(model.columns, MAX_COLUMNS + 1) * charWidth + 24;
  const overflow = Math.max(0, Math.ceil(content - cell));
  const moveSideways = (): void => {
    list.current?.style.setProperty('--ship-sx', `${bar.current?.scrollLeft ?? 0}px`);
  };
  useEffect(() => {
    if (overflow === 0) list.current?.style.setProperty('--ship-sx', '0px');
  }, [overflow]);

  useImperativeHandle(
    handle,
    () => ({
      scrollToFile(path) {
        const index = model.fileRows.get(path);
        const element = scroller.current;
        if (index === undefined || element === null) return;
        element.scrollTop = offsets[index] as number;
      },
      revealRow(index) {
        const element = scroller.current;
        if (element === null || index < 0 || index >= rows.length) return;
        const top = offsets[index] as number;
        const bottom = offsets[index + 1] as number;
        const head = metrics.file;
        if (top < element.scrollTop + head || bottom > element.scrollTop + element.clientHeight) {
          element.scrollTop = Math.max(0, top - element.clientHeight / 2);
        }
      },
      scroller: () => scroller.current,
    }),
    [model.fileRows, offsets, rows.length, metrics.file],
  );

  // Find marks by row, so a row that has none keeps its props.
  const byRow = useMemo(() => {
    const map = new Map<number, { line?: FindMatch[]; left?: FindMatch[]; right?: FindMatch[] }>();
    for (const match of matches) {
      let entry = map.get(match.row);
      if (entry === undefined) {
        entry = {};
        map.set(match.row, entry);
      }
      const side = entry[match.side] ?? [];
      entry[match.side] = side;
      side.push(match);
    }
    return map;
  }, [matches]);
  const current = matches[matchIndex] ?? null;

  // -------------------------------------------------------------- selection

  const isLine = (index: number): boolean => {
    const kind = rows[index]?.kind;
    return kind === 'line' || kind === 'pair';
  };
  const sameFile = (a: number, b: number): boolean => rows[a]?.path === rows[b]?.path;

  const pick = (index: number, side: 'old' | 'new' | null, extend: boolean): void => {
    if (!canNote || !isLine(index)) return;
    setCursor(index);
    setSelection((previous) =>
      extend && previous !== null && sameFile(previous.anchor, index)
        ? { ...previous, head: index, writing: true }
        : { anchor: index, head: index, side, writing: true },
    );
  };

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-num]');
    if (target === null) return;
    const row = target.closest<HTMLElement>('[data-row]');
    if (row === null) return;
    const side = layout === 'split' ? (target.dataset.num as 'old' | 'new') : null;
    pick(Number(row.dataset.row), side, event.shiftKey);
  };

  /** Lines selected as text can be noted too. */
  const onMouseUp = (): void => {
    if (!canNote) return;
    const chosen = window.getSelection();
    if (chosen === null || chosen.isCollapsed || list.current === null) return;
    const rowOf = (node: Node | null): HTMLElement | null => {
      const element = node instanceof HTMLElement ? node : (node?.parentElement ?? null);
      return element?.closest<HTMLElement>('[data-row]') ?? null;
    };
    const a = rowOf(chosen.anchorNode);
    const b = rowOf(chosen.focusNode);
    if (a === null || b === null || !list.current.contains(a) || !list.current.contains(b)) return;
    const from = Number(a.dataset.row);
    const to = Number(b.dataset.row);
    if (!isLine(from) || !isLine(to) || !sameFile(from, to)) return;
    const half = (node: Node | null): 'old' | 'new' | null => {
      if (layout !== 'split') return null;
      const element = node instanceof HTMLElement ? node : (node?.parentElement ?? null);
      const cellOf = element?.closest('.ship-half');
      return cellOf === null || cellOf === undefined
        ? 'new'
        : cellOf === cellOf.parentElement?.firstElementChild
          ? 'old'
          : 'new';
    };
    setSelection({ anchor: from, head: to, side: half(chosen.focusNode), writing: false });
    setCursor(to);
  };

  const step = (from: number, by: 1 | -1): number | null => {
    for (let index = from + by; index >= 0 && index < rows.length; index += by) {
      if (isLine(index)) return index;
    }
    return null;
  };

  const jumpFile = (by: 1 | -1): void => {
    const at = topFile === null ? -1 : files.indexOf(topFile);
    const element = scroller.current;
    if (element === null) return;
    // Going back from the middle of a file first goes to its own header.
    const target = by === -1 && stuck ? at : at + by;
    const path = files[Math.max(0, Math.min(files.length - 1, target))]?.file.path;
    const index = path === undefined ? undefined : model.fileRows.get(path);
    if (index !== undefined) element.scrollTop = offsets[index] as number;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const key = event.key;
    if (key === 'j' || key === 'k') {
      event.preventDefault();
      jumpFile(key === 'j' ? 1 : -1);
    } else if (key === 'v' && topFile !== null) {
      event.preventDefault();
      onViewed(topFile.file.path, !viewed.has(topFile.file.path));
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const from = cursor ?? rowAt(offsets, view.top + metrics.file) - 1;
      const next = step(from, key === 'ArrowDown' ? 1 : -1);
      if (next === null) return;
      event.preventDefault();
      setCursor(next);
      if (event.shiftKey && canNote) {
        setSelection((previous) =>
          previous !== null && sameFile(previous.anchor, next)
            ? { ...previous, head: next, writing: false }
            : { anchor: cursor ?? next, head: next, side: null, writing: false },
        );
      } else setSelection(null);
      const element = scroller.current;
      if (element !== null) {
        const top = offsets[next] as number;
        const bottom = offsets[next + 1] as number;
        if (top < element.scrollTop + metrics.file) element.scrollTop = top - metrics.file;
        else if (bottom > element.scrollTop + element.clientHeight) {
          element.scrollTop = bottom - element.clientHeight;
        }
      }
    } else if (key === 'Enter' && canNote && cursor !== null && isLine(cursor)) {
      event.preventDefault();
      setSelection((previous) =>
        previous === null
          ? { anchor: cursor, head: cursor, side: null, writing: true }
          : { ...previous, writing: true },
      );
    } else if (key === 'Escape' && (selection !== null || cursor !== null)) {
      event.preventDefault();
      setSelection(null);
      setCursor(null);
    }
  };

  // A selection only means something for the lines it was made on. The diff is read again
  // whenever the tree is looked at: while the same lines are in the same rows, the selection
  // and the note being written on it stay; once they are not, both go.
  const drawn = useRef(rows);
  useEffect(() => {
    const before = drawn.current;
    drawn.current = rows;
    if (before === rows) return;
    setSelection((previous) =>
      previous !== null &&
      sameLines(
        before,
        rows,
        Math.min(previous.anchor, previous.head),
        Math.max(previous.anchor, previous.head),
      )
        ? previous
        : null,
    );
    setCursor((previous) =>
      previous !== null && sameLines(before, rows, previous, previous) ? previous : null,
    );
  }, [rows]);

  const low = selection === null ? -1 : Math.min(selection.anchor, selection.head);
  const high = selection === null ? -1 : Math.max(selection.anchor, selection.head);
  const selectedLines =
    selection === null ? [] : linesOf(rows, selection.anchor, selection.head, selection.side);
  const selectedRow = selection === null ? undefined : rows[high];

  const noteLabel = (): string => {
    const numbers = selectedLines
      .map((line) => line.newLine ?? line.oldLine)
      .filter((n): n is number => n !== null);
    if (selectedRow === undefined || numbers.length === 0) return '';
    return s.noteOn(selectedRow.path, Math.min(...numbers), Math.max(...numbers));
  };

  // ------------------------------------------------------------------ render

  const gap = selection?.writing ? noteGap : 0;
  const shown: ReactNode[] = [];
  for (let index = first; index <= last; index++) {
    const row = rows[index];
    if (row === undefined) continue;
    const top = (offsets[index] as number) + (index > high ? gap : 0);
    const inSelection = index >= low && index <= high;
    switch (row.kind) {
      case 'line': {
        const found = byRow.get(index);
        shown.push(
          <LineRow
            key={row.key}
            index={index}
            top={top}
            line={row.line}
            marks={row.marks}
            finds={found?.line}
            current={current !== null && current.row === index ? current : null}
            selected={inSelection}
            cursor={cursor === index}
            canNote={canNote}
            tint={tokenStore.has(row.line) ? tint : 0}
          />,
        );
        break;
      }
      case 'pair': {
        const found = byRow.get(index);
        const side = selection?.side ?? null;
        shown.push(
          <PairRow
            key={row.key}
            index={index}
            top={top}
            left={row.left}
            right={row.right}
            leftMarks={row.leftMarks}
            rightMarks={row.rightMarks}
            leftFinds={row.left === row.right ? undefined : found?.left}
            rightFinds={row.left === row.right ? found?.left : found?.right}
            current={current !== null && current.row === index ? current : null}
            selected={!inSelection ? null : side === null ? 'both' : side}
            cursor={cursor === index}
            canNote={canNote}
            tint={
              (row.left !== null && tokenStore.has(row.left)) ||
              (row.right !== null && tokenStore.has(row.right))
                ? tint
                : 0
            }
          />,
        );
        break;
      }
      case 'file': {
        const file = files[row.fileIndex];
        if (file === undefined) break;
        shown.push(
          <FileHead
            key={row.key}
            model={file}
            top={top}
            first={row.fileIndex === 0}
            words={s}
            viewed={viewed.has(row.path)}
            staged={staged.has(row.path)}
            menu={fileMenu(file)}
            onToggle={onToggleFile}
            onViewed={onViewed}
          />,
        );
        break;
      }
      case 'hunk': {
        const menu = hunkMenu?.(row) ?? null;
        shown.push(
          <div key={row.key} className="ship-row ship-hunk" style={{ top }}>
            {row.hidden > 0 ? (
              <button
                type="button"
                className="ship-expand"
                data-ship="expand"
                onClick={() => onExpand(row.path, row.hunkIndex)}
              >
                <Icon name="chevrons-up-down" size={12} />
                {s.unchangedLines(row.hidden)}
              </button>
            ) : (
              <span className="ship-hunk-lines">{hunkLines(row.hunk, s)}</span>
            )}
            {row.hunk.section !== null && row.hunk.section !== '' && (
              <span className="ship-hunk-section">{row.hunk.section}</span>
            )}
            <span className="ship-grow" />
            {menu !== null && (
              <Menu
                align="end"
                trigger={<IconButton label={s.hunkActions} icon="ellipsis" size={24} />}
              >
                {menu}
              </Menu>
            )}
          </div>,
        );
        break;
      }
      case 'note': {
        const file = files[row.fileIndex];
        shown.push(
          <div key={row.key} className="ship-row ship-notice" style={{ top }}>
            {row.note === 'loading' && <Spinner size={14} />}
            {row.note === 'binary' && s.binaryFile}
            {row.note === 'empty' && s.noTextChanges}
            {row.note === 'failed' && s.fileFailed}
            {(row.note === 'large' || row.note === 'deferred') && (
              <>
                {s.tooLarge(sizeText(file?.diff?.bytes ?? null, file ?? null, s))}
                <Button
                  variant="outline"
                  size={24}
                  data-ship="load-file"
                  onClick={() => onLoad(row.path)}
                >
                  {s.loadAnyway}
                </Button>
              </>
            )}
            {row.note === 'failed' && (
              <Button variant="outline" size={24} onClick={() => onLoad(row.path)}>
                {s.retry}
              </Button>
            )}
          </div>,
        );
        break;
      }
      default:
        break;
    }
  }

  const style = {
    height: total + gap,
    '--ship-line-h': `${metrics.line}px`,
    '--ship-num-w': `${model.digits * charWidth + 16}px`,
  } as CSSProperties;

  return (
    <div className="ship-diff" data-layout={layout} data-ship="diff">
      {stuck && topFile !== null && (
        <FileHead
          model={topFile}
          top={null}
          words={s}
          viewed={viewed.has(topFile.file.path)}
          staged={staged.has(topFile.file.path)}
          menu={fileMenu(topFile)}
          onToggle={onToggleFile}
          onViewed={onViewed}
        />
      )}
      <section
        ref={scroller}
        className="ship-scroll"
        aria-label={s.changes}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the diff is read with the keyboard (lines, files, notes)
        tabIndex={0}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onWheel={(event) => {
          if (overflow === 0 || bar.current === null) return;
          if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
            bar.current.scrollLeft += event.deltaX !== 0 ? event.deltaX : event.deltaY;
          }
        }}
      >
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard picks lines with the arrows and Enter on the region */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: one listener for every line number instead of one per row */}
        <div ref={list} className="ship-rows" style={style} onClick={onClick} onMouseUp={onMouseUp}>
          {shown}
          {selection !== null && !selection.writing && selectedRow !== undefined && (
            <Button
              variant="outline"
              size={24}
              icon="message-square-plus"
              className="ship-note-offer"
              style={{ top: offsets[high + 1] as number }}
              data-ship="note-offer"
              onClick={() => setSelection({ ...selection, writing: true })}
            >
              {s.addNote}
            </Button>
          )}
          {selection?.writing && selectedRow !== undefined && (
            <NoteBox
              key={`${low}:${high}`}
              top={offsets[high + 1] as number}
              onSize={setNoteGap}
              label={noteLabel()}
              words={s}
              onCancel={() => {
                setSelection(null);
                scroller.current?.focus({ preventScroll: true });
              }}
              onAdd={(note) => {
                onNote(selectedRow.path, selectedLines, note);
                setSelection(null);
                scroller.current?.focus({ preventScroll: true });
              }}
            />
          )}
        </div>
      </section>
      {overflow > 0 && (
        <div ref={bar} className="ship-hbar" onScroll={moveSideways} aria-hidden>
          <div style={{ width: view.width + overflow }} />
        </div>
      )}
    </div>
  );
}

/** The lines a hunk covers in the file as it is now (as it was, for a hunk that only removes). */
function hunkLines(hunk: DiffHunk, s: ShipWords): string {
  const now = hunk.newLines > 0;
  const start = now ? hunk.newStart : hunk.oldStart;
  const count = now ? hunk.newLines : hunk.oldLines;
  return s.hunkLines(start, start + Math.max(1, count) - 1);
}

function sizeText(bytes: number | null, model: FileModel | null, s: ShipWords): string {
  if (bytes !== null && bytes > 0) {
    return bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const lines = (model?.file.added ?? 0) + (model?.file.removed ?? 0);
  return s.linesCount(lines);
}
