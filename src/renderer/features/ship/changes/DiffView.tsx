import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  memo,
  type PointerEvent,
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
import type { DiffFile, DiffHunk, DiffLine } from '../../../../shared/git';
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
import { type LineNote, noteTarget } from './notes';
import {
  type FileModel,
  type FindMatch,
  gutterOf,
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
import type { Wrap } from './wrap';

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
  /** A changed picture, for the row that shows it. */
  readonly filePicture: (file: DiffFile) => ReactNode;
  /** Null when no action applies to hunks here. */
  readonly hunkMenu: ((row: Extract<Row, { kind: 'hunk' }>) => ReactNode) | null;
  readonly onToggleFile: (path: string) => void;
  readonly onViewed: (path: string, viewed: boolean) => void;
  readonly onExpand: (path: string, hunkIndex: number) => void;
  readonly onLoad: (path: string) => void;
  readonly onNote: (path: string, lines: readonly DiffLine[], note: string) => void;
  /** A note on a file that has no lines to pick (a picture, a binary file). */
  readonly onNoteFile: (path: string, note: string) => void;
  readonly onEditNote: (id: string, note: string) => void;
  readonly onRemoveNote: (id: string) => void;
  /** The file at the top of what is seen. */
  readonly onTopFile?: (path: string | null) => void;
  /** The room the lines have across, in px, whenever it changes: what long lines wrap in. */
  readonly onRoom?: (width: number) => void;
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

/**
 * A line's text as spans: syntax scope, word emphasis and find marks, cut where any of them
 * changes. `part`: only the characters from the first index up to the second (a wrapped line).
 */
function code(
  line: DiffLine,
  marks: Marks | null,
  finds: readonly FindMatch[] | undefined,
  current: FindMatch | null,
  part: readonly [number, number] | null = null,
): ReactNode {
  const text = clip(line.text);
  const tokens = tokenStore.get(line);
  const plain = marks === null && finds === undefined && part === null;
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

  const from = part?.[0] ?? 0;
  const to = Math.min(text.length, part?.[1] ?? text.length);
  const cuts = new Set<number>([from, to]);
  const scopes: [number, string][] = [];
  if (scoped !== undefined) {
    let at = 0;
    for (const [part, scope] of scoped) {
      scopes.push([at, scope]);
      at += part.length;
      if (at > from && at < to) cuts.add(at);
    }
  }
  const within = (value: number): number => Math.max(from, Math.min(to, value));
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

/** A line's code: one line on screen, or the lines it is cut into, the later ones set in. */
function lineCode(
  line: DiffLine,
  marks: Marks | null,
  finds: readonly FindMatch[] | undefined,
  current: FindMatch | null,
  wrap: Wrap | null,
): ReactNode {
  if (wrap === null) {
    return <span className="ship-code-in">{code(line, marks, finds, current)}</span>;
  }
  const starts = [0, ...wrap.breaks];
  return starts.map((start, index) => (
    <span
      key={start}
      className="ship-code-cut"
      style={index === 0 ? undefined : { paddingInlineStart: `${wrap.indent}ch` }}
    >
      {code(line, marks, finds, current, [start, starts[index + 1] ?? Number.POSITIVE_INFINITY])}
    </span>
  ));
}

// --------------------------------------------------------------------- rows

const SIGN: Readonly<Record<DiffLine['kind'], string>> = { add: '+', del: '−', context: '' };

/**
 * The quiet control at a line's edge that starts a note: shown while the
 * pointer is on the line. Pressed, it picks the line; dragged, the lines it
 * passes. The keyboard reaches the same with the arrows and Enter.
 */
function AddMark({ side }: { readonly side: 'old' | 'new' | '' }) {
  return (
    <span className="ship-add" data-add={side} aria-hidden>
      <Icon name="plus" size={12} />
    </span>
  );
}

/** Where a note points, in the words of the panel. */
function placeOf(note: LineNote, s: ShipWords): string {
  if (note.on === 'file') return note.path;
  return note.on === 'removed'
    ? s.noteOnRemoved(note.path, note.startLine, note.endLine)
    : s.noteOn(note.path, note.startLine, note.endLine);
}

interface KeptRowProps {
  readonly index: number;
  readonly top: number;
  readonly note: LineNote;
  readonly cursor: boolean;
  readonly words: ShipWords;
  readonly onEdit: (id: string) => void;
  readonly onRemove: (id: string) => void;
}

/** A kept note under its lines: its words on one line; pressed, it opens to be changed. */
const KeptRow = memo(function KeptRow({
  index,
  top,
  note,
  cursor,
  words: s,
  onEdit,
  onRemove,
}: KeptRowProps) {
  return (
    <div
      className="ship-row ship-kept"
      data-row={index}
      data-cursor={cursor ? '' : undefined}
      data-ship="kept-note"
      style={{ top }}
    >
      <button
        type="button"
        tabIndex={-1}
        className="ship-kept-main"
        title={note.note}
        onClick={() => onEdit(note.id)}
      >
        <Icon name="message-square-text" size={14} />
        <span className="ship-kept-text">{note.note}</span>
      </button>
      <IconButton label={s.editNote} icon="pencil" size={24} onClick={() => onEdit(note.id)} />
      <IconButton
        label={s.removeNote}
        icon="trash"
        size={24}
        data-ship="kept-remove"
        onClick={() => onRemove(note.id)}
      />
    </div>
  );
});

interface LineRowProps {
  readonly index: number;
  readonly top: number;
  /** Null for a line that takes one line on screen. */
  readonly height: number | null;
  readonly wrap: Wrap | null;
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
  height,
  wrap,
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
      style={height === null ? { top } : { top, height }}
    >
      <span className="ship-num" data-num={canNote ? 'old' : undefined}>
        {line.oldLine ?? ''}
      </span>
      <span className="ship-num" data-num={canNote ? 'new' : undefined}>
        {line.newLine ?? ''}
      </span>
      <span className="ship-sign">
        {SIGN[line.kind]}
        {canNote && <AddMark side="" />}
      </span>
      <span className="ship-code" data-cut={wrap === null ? undefined : ''}>
        {lineCode(line, marks, finds, current, wrap)}
      </span>
    </div>
  );
});

interface PairRowProps {
  readonly index: number;
  readonly top: number;
  readonly height: number | null;
  readonly leftWrap: Wrap | null;
  readonly rightWrap: Wrap | null;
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
  wrap,
}: {
  readonly wrap: Wrap | null;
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
      <span className="ship-sign">
        {SIGN[line.kind]}
        {canNote && <AddMark side={side} />}
      </span>
      <span className="ship-code" data-cut={wrap === null ? undefined : ''}>
        {lineCode(line, marks, finds, current, wrap)}
      </span>
    </span>
  );
}

const PairRow = memo(function PairRow(props: PairRowProps) {
  const { index, top, height, left, right, selected, cursor, canNote, current } = props;
  return (
    <div
      className="ship-row ship-pair"
      data-row={index}
      data-cursor={cursor ? '' : undefined}
      style={height === null ? { top } : { top, height }}
    >
      <Half
        line={left}
        wrap={props.leftWrap}
        side="old"
        marks={props.leftMarks}
        finds={props.leftFinds}
        current={current}
        selected={selected === 'old' || selected === 'both'}
        canNote={canNote}
      />
      <Half
        line={right}
        wrap={props.rightWrap}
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
  /** The words of a kept note being changed. */
  readonly initial?: string;
  readonly submit: string;
  readonly words: ShipWords;
  readonly onAdd: (note: string) => void;
  readonly onCancel: () => void;
}

function NoteBox({
  top,
  label,
  initial = '',
  submit,
  words: s,
  onAdd,
  onCancel,
  onSize,
}: NoteBoxProps) {
  const [text, setText] = useState(initial);
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sized = useRef(onSize);
  sized.current = onSize;
  useEffect(() => {
    const element = field.current;
    if (element === null) return;
    element.focus({ preventScroll: true });
    // A note being changed opens with the caret after its words.
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);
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
          {submit}
        </Button>
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ the view

/**
 * The diff, drawn as a window over rows of known height: only what is seen
 * (and a little around it) is in the document, whatever the size of the diff.
 * Long lines wrap where the panel says so, each row then as tall as it needs;
 * else one bar at the bottom moves every line sideways.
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
  filePicture,
  hunkMenu,
  onToggleFile,
  onViewed,
  onExpand,
  onLoad,
  onNote,
  onNoteFile,
  onEditNote,
  onRemoveNote,
  onTopFile,
  onRoom,
}: DiffViewProps) {
  const scroller = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0, width: 0 });
  const [selection, setSelection] = useState<LineSelection | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  /** The kept note being changed, by id. */
  const [editing, setEditing] = useState<string | null>(null);
  /** The file being noted as a whole, by path. */
  const [fileNote, setFileNote] = useState<string | null>(null);
  /** Lines being picked by dragging from a line's add control. */
  const drag = useRef<{ readonly anchor: number; readonly pointer: number } | null>(null);
  const [dragging, setDragging] = useState(false);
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

  const { width: room } = view;
  useEffect(() => {
    if (room > 0) onRoom?.(room);
  }, [room, onRoom]);

  // Sideways: one offset for every line.
  const gutter = gutterOf(layout, model.digits, charWidth);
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
  /** A file with no lines to pick: the note is on the file. */
  const isFileNotice = (index: number): boolean => {
    const row = rows[index];
    return row?.kind === 'note' && (row.note === 'binary' || row.note === 'picture');
  };
  /** Where the arrows stop: lines, kept notes, and a file that can only be noted whole. */
  const isStop = (index: number): boolean =>
    isLine(index) || rows[index]?.kind === 'kept' || (canNote && isFileNotice(index));

  /** The row of a kept note on exactly these lines, if there is one. */
  const twinOf = (picked: LineSelection): number | null => {
    const path = rows[picked.anchor]?.path;
    const target = noteTarget(linesOf(rows, picked.anchor, picked.head, picked.side));
    const start = path === undefined ? undefined : model.fileRows.get(path);
    if (target === null || start === undefined) return null;
    for (let index = start + 1; index < rows.length; index++) {
      const row = rows[index] as Row;
      if (row.path !== path) break;
      if (
        row.kind === 'kept' &&
        row.kept.on === target.on &&
        row.kept.startLine === target.startLine &&
        row.kept.endLine === target.endLine
      ) {
        return index;
      }
    }
    return null;
  };

  /** Opens the field on the picked lines; lines already noted open their note instead. */
  const write = (picked: LineSelection): void => {
    setFileNote(null);
    const twin = twinOf(picked);
    const row = twin === null ? undefined : rows[twin];
    if (row?.kind === 'kept') {
      setSelection(null);
      setEditing(row.kept.id);
      return;
    }
    setEditing(null);
    setSelection({ ...picked, writing: true });
  };

  const pick = (index: number, side: 'old' | 'new' | null, extend: boolean): void => {
    if (!canNote || !isLine(index)) return;
    setCursor(index);
    write(
      extend && selection !== null && sameFile(selection.anchor, index)
        ? { ...selection, head: index }
        : { anchor: index, head: index, side, writing: false },
    );
  };

  // ------------------------------------------------- picking by dragging

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (!canNote || event.button !== 0) return;
    const mark = (event.target as HTMLElement).closest<HTMLElement>('[data-add]');
    const row = mark?.closest<HTMLElement>('[data-row]');
    if (mark === null || mark === undefined || row === null || row === undefined) return;
    const index = Number(row.dataset.row);
    if (!isLine(index)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { anchor: index, pointer: event.pointerId };
    setDragging(true);
    setEditing(null);
    setFileNote(null);
    setCursor(index);
    const side = layout === 'split' ? (mark.dataset.add as 'old' | 'new') : null;
    setSelection({ anchor: index, head: index, side, writing: false });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const held = drag.current;
    const element = list.current;
    if (held === null || held.pointer !== event.pointerId || element === null) return;
    const index = rowAt(offsets, event.clientY - element.getBoundingClientRect().top);
    if (!isLine(index) || !sameFile(held.anchor, index)) return;
    setCursor(index);
    setSelection((previous) =>
      previous === null || previous.head === index ? previous : { ...previous, head: index },
    );
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>): void => {
    const held = drag.current;
    if (held === null || held.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (event.type === 'pointercancel') {
      setSelection(null);
      return;
    }
    if (selection !== null) write(selection);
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
      if (isStop(index)) return index;
    }
    return null;
  };

  const editKept = useCallback((id: string): void => {
    setSelection(null);
    setFileNote(null);
    setEditing(id);
  }, []);

  const focusDiff = (): void => scroller.current?.focus({ preventScroll: true });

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
        // Only lines are picked; a kept note or a file passed on the way is stepped over.
        if (isLine(next)) {
          setSelection((previous) =>
            previous !== null && sameFile(previous.anchor, next)
              ? { ...previous, head: next, writing: false }
              : {
                  anchor: cursor !== null && isLine(cursor) ? cursor : next,
                  head: next,
                  side: null,
                  writing: false,
                },
          );
        }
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
    } else if (key === 'Enter' && cursor !== null && rows[cursor]?.kind === 'kept') {
      event.preventDefault();
      const row = rows[cursor];
      if (row?.kind === 'kept') editKept(row.kept.id);
    } else if (key === 'Enter' && canNote && cursor !== null && isFileNotice(cursor)) {
      event.preventDefault();
      setSelection(null);
      setEditing(null);
      setFileNote(rows[cursor]?.path ?? null);
    } else if (key === 'Enter' && canNote && cursor !== null && isLine(cursor)) {
      event.preventDefault();
      write(selection ?? { anchor: cursor, head: cursor, side: null, writing: false });
    } else if (
      (key === 'Delete' || key === 'Backspace') &&
      cursor !== null &&
      rows[cursor]?.kind === 'kept'
    ) {
      event.preventDefault();
      const row = rows[cursor];
      if (row?.kind === 'kept') onRemoveNote(row.kept.id);
      setCursor(step(cursor, -1));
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
  // A note being changed or a file being noted goes with its row.
  useEffect(() => {
    setEditing((id) => (id !== null && keyIndex.has(`k:${id}`) ? id : null));
    setFileNote((path) => (path !== null && keyIndex.has(`n:${path}`) ? path : null));
  }, [keyIndex]);

  const low = selection === null ? -1 : Math.min(selection.anchor, selection.head);
  const high = selection === null ? -1 : Math.max(selection.anchor, selection.head);
  const selectedLines =
    selection === null ? [] : linesOf(rows, selection.anchor, selection.head, selection.side);
  const selectedRow = selection === null ? undefined : rows[high];

  const noteLabel = (): string => {
    const target = noteTarget(selectedLines);
    if (selectedRow === undefined || target === null) return '';
    return target.on === 'removed'
      ? s.noteOnRemoved(selectedRow.path, target.startLine, target.endLine)
      : s.noteOn(selectedRow.path, target.startLine, target.endLine);
  };

  // The one field open, if any: where it stands, the row it replaces, and the rows it pushes down.
  let field: ReactNode = null;
  let fieldTop = 0;
  let pushedFrom = -1;
  let hidden = -1;
  let replaced = 0;
  const closeField = (): void => {
    setSelection(null);
    setEditing(null);
    setFileNote(null);
    focusDiff();
  };
  const editingAt = editing === null ? undefined : keyIndex.get(`k:${editing}`);
  const editingRow = editingAt === undefined ? undefined : rows[editingAt];
  const fileAt = fileNote === null ? undefined : keyIndex.get(`n:${fileNote}`);
  if (selection?.writing && selectedRow !== undefined) {
    pushedFrom = high;
    fieldTop = offsets[high + 1] as number;
    field = (
      <NoteBox
        key={`${low}:${high}`}
        top={fieldTop}
        onSize={setNoteGap}
        label={noteLabel()}
        submit={s.noteKeep}
        words={s}
        onCancel={closeField}
        onAdd={(note) => {
          onNote(selectedRow.path, selectedLines, note);
          closeField();
        }}
      />
    );
  } else if (editingAt !== undefined && editingRow?.kind === 'kept') {
    // The note opens where it stands: the field takes its row's place.
    const kept = editingRow.kept;
    pushedFrom = editingAt;
    hidden = editingAt;
    replaced = (offsets[editingAt + 1] as number) - (offsets[editingAt] as number);
    fieldTop = offsets[editingAt] as number;
    field = (
      <NoteBox
        key={`e:${kept.id}`}
        top={fieldTop}
        onSize={setNoteGap}
        label={placeOf(kept, s)}
        initial={kept.note}
        submit={s.noteSave}
        words={s}
        onCancel={closeField}
        onAdd={(note) => {
          onEditNote(kept.id, note);
          closeField();
        }}
      />
    );
  } else if (fileNote !== null && fileAt !== undefined) {
    const path = fileNote;
    pushedFrom = fileAt;
    fieldTop = offsets[fileAt + 1] as number;
    field = (
      <NoteBox
        key={`f:${path}`}
        top={fieldTop}
        onSize={setNoteGap}
        label={path}
        submit={s.noteKeep}
        words={s}
        onCancel={closeField}
        onAdd={(note) => {
          onNoteFile(path, note);
          closeField();
        }}
      />
    );
  }

  // ------------------------------------------------------------------ render

  const gap = field === null ? 0 : noteGap - replaced;
  const shown: ReactNode[] = [];
  for (let index = first; index <= last; index++) {
    const row = rows[index];
    if (row === undefined || index === hidden) continue;
    const top = (offsets[index] as number) + (pushedFrom >= 0 && index > pushedFrom ? gap : 0);
    const inSelection = index >= low && index <= high;
    const tall = (offsets[index + 1] as number) - (offsets[index] as number);
    const height = tall > metrics.line ? tall : null;
    switch (row.kind) {
      case 'line': {
        const found = byRow.get(index);
        shown.push(
          <LineRow
            key={row.key}
            index={index}
            top={top}
            height={height}
            wrap={row.wrap}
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
            height={height}
            leftWrap={row.leftWrap}
            rightWrap={row.rightWrap}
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
          <div
            key={row.key}
            className="ship-row ship-notice"
            data-row={index}
            data-note={row.note}
            data-cursor={cursor === index ? '' : undefined}
            style={{ top, height: tall }}
          >
            {row.note === 'picture' && file !== undefined && filePicture(file.file)}
            {row.note === 'loading' && <Spinner size={14} />}
            {row.note === 'binary' && s.binaryFile}
            {(row.note === 'binary' || row.note === 'picture') && canNote && (
              <Button
                variant="quiet"
                size={24}
                icon="message-square-plus"
                data-ship="note-file"
                onClick={() => {
                  setSelection(null);
                  setEditing(null);
                  setFileNote(row.path);
                }}
              >
                {s.addNote}
              </Button>
            )}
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
      case 'kept':
        shown.push(
          <KeptRow
            key={row.key}
            index={index}
            top={top}
            note={row.kept}
            cursor={cursor === index}
            words={s}
            onEdit={editKept}
            onRemove={onRemoveNote}
          />,
        );
        break;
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
        <div
          ref={list}
          className="ship-rows"
          style={style}
          data-dragging={dragging ? '' : undefined}
          onClick={onClick}
          onMouseUp={onMouseUp}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          {shown}
          {selection !== null &&
            !selection.writing &&
            !dragging &&
            selectedRow !== undefined &&
            field === null && (
              <Button
                variant="outline"
                size={24}
                icon="message-square-plus"
                className="ship-note-offer"
                style={{ top: offsets[high + 1] as number }}
                data-ship="note-offer"
                onClick={() => write(selection)}
              >
                {s.addNote}
              </Button>
            )}
          {field}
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
