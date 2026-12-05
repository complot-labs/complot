import {
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { countLines, leadingSpace, type Position, shiftLines } from './lines';

export interface EditViewHandle {
  focus(): void;
  /** The first line in sight (1-based). */
  topLine(): number;
  /** Where the caret is. */
  caret(): Position;
  /** Puts the caret on a line and brings it into sight. */
  goTo(line: number, column?: number): void;
}

export interface EditViewProps {
  readonly ref?: Ref<EditViewHandle>;
  /** Names the field for assistive technology. */
  readonly label: string;
  /** The text to start from. Read once: the field keeps its own text and its own undo. */
  readonly initialText: string;
  /** One level of indentation in this file. */
  readonly indent: string;
  readonly wrap: boolean;
  /** The line to show first (1-based). Read once. */
  readonly startLine: number;
  /** The line the caret starts on (1-based), or null for the first line in sight. Read once. */
  readonly caretLine: number | null;
  readonly onChange: (text: string) => void;
  /** Escape: back to reading. */
  readonly onLeave: () => void;
  readonly onSettled: (topLine: number) => void;
}

const SETTLE_MS = 400;

/** The offset where a 1-based line starts; the end of the text for a line past it. */
function lineStart(text: string, line: number): number {
  let at = 0;
  for (let current = 1; current < line; current++) {
    const next = text.indexOf('\n', at);
    if (next === -1) return text.length;
    at = next + 1;
  }
  return at;
}

function positionAt(text: string, offset: number): Position {
  let line = 1;
  let start = 0;
  for (let at = text.indexOf('\n'); at !== -1 && at < offset; at = text.indexOf('\n', at + 1)) {
    line++;
    start = at + 1;
  }
  return { line, column: offset - start + 1 };
}

/**
 * Types into the field as the person would, so the field's own undo takes it
 * back. Falls back to a plain replacement where that is not available.
 */
function insert(area: HTMLTextAreaElement, text: string): void {
  if (document.execCommand('insertText', false, text)) return;
  area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * The file as plain text in a field that shares the reading view's metrics:
 * same face, same line height, same numbers. Light on purpose: Tab indents
 * with the file's own indentation, Enter keeps it, the rest is the field's.
 */
export function EditView({
  ref,
  label,
  initialText,
  indent,
  wrap,
  startLine,
  caretLine,
  onChange,
  onLeave,
  onSettled,
}: EditViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  // The text the field starts from, kept: handing the field a new default on every key would cost a copy each time.
  const [initial] = useState(initialText);
  const [lines, setLines] = useState(() => countLines(initial));
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ onChange, onLeave, onSettled, wrap });
  latest.current = { onChange, onLeave, onSettled, wrap };

  const lineHeight = (): number => {
    const element = scroller.current;
    const height =
      element === null ? Number.NaN : Number.parseFloat(getComputedStyle(element).lineHeight);
    return Number.isFinite(height) && height > 0 ? height : 19;
  };

  const showLine = (line: number, where: 'top' | 'center'): void => {
    const element = scroller.current;
    const field = area.current;
    if (element === null || field === null) return;
    if (latest.current.wrap) {
      // Wrapped lines have no fixed height: the place is worked out from how far into the text it is.
      const share =
        field.value.length === 0 ? 0 : lineStart(field.value, line) / field.value.length;
      const top = share * element.scrollHeight;
      element.scrollTop = where === 'top' ? top : Math.max(0, top - element.clientHeight / 2);
      return;
    }
    const height = lineHeight();
    const top = (line - 1) * height;
    if (where === 'top') element.scrollTop = top;
    else if (top < element.scrollTop || top + height > element.scrollTop + element.clientHeight) {
      element.scrollTop = Math.max(0, top - (element.clientHeight - height) / 2);
    }
  };

  const topLine = (): number => {
    const element = scroller.current;
    const field = area.current;
    if (element === null || field === null) return 1;
    if (!latest.current.wrap) return Math.floor(element.scrollTop / lineHeight()) + 1;
    const share = element.scrollHeight === 0 ? 0 : element.scrollTop / element.scrollHeight;
    return positionAt(field.value, Math.floor(share * field.value.length)).line;
  };
  const topLineRef = useRef(topLine);
  topLineRef.current = topLine;

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus({ preventScroll: true }),
    topLine: () => topLineRef.current(),
    caret: () => {
      const field = area.current;
      return field === null
        ? { line: 1, column: 1 }
        : positionAt(field.value, field.selectionStart);
    },
    goTo: (line, column = 1) => {
      const field = area.current;
      if (field === null) return;
      const start = lineStart(field.value, line);
      const end = field.value.indexOf('\n', start);
      const offset = Math.min(end === -1 ? field.value.length : end, start + column - 1);
      field.setSelectionRange(offset, offset);
      field.focus({ preventScroll: true });
      showLine(line, 'center');
    },
  }));

  // Opens where the reading view was, with the caret on the line the person was on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed once, when the field mounts
  useLayoutEffect(() => {
    const field = area.current;
    const element = scroller.current;
    if (field === null || element === null) return;
    // A caret out of sight would make the first key jump there: it starts on a line that is shown.
    const inSight = Math.max(1, Math.floor(element.clientHeight / lineHeight()));
    const caret =
      caretLine !== null && caretLine >= startLine && caretLine < startLine + inSight
        ? caretLine
        : startLine;
    const offset = lineStart(field.value, caret);
    field.setSelectionRange(offset, offset);
    showLine(startLine, 'top');
    field.focus({ preventScroll: true });
  }, []);

  useEffect(() => () => clearTimeout(settle.current), []);

  const onInput = (): void => {
    const field = area.current;
    if (field === null) return;
    const value = field.value;
    latest.current.onChange(value);
    const next = countLines(value);
    setLines((previous) => (previous === next ? previous : next));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const field = event.currentTarget;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      latest.current.onLeave();
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const { selectionStart: from, selectionEnd: to, value } = field;
    if (event.key === 'Tab') {
      event.preventDefault();
      const several = value.slice(from, to).includes('\n');
      if (!several && !event.shiftKey) {
        insert(field, indent);
        return;
      }
      const edit = shiftLines(value, from, to, indent, event.shiftKey);
      if (edit.insert === value.slice(edit.from, edit.to)) return;
      field.setSelectionRange(edit.from, edit.to);
      insert(field, edit.insert);
      field.setSelectionRange(edit.selectFrom, edit.selectTo);
    } else if (event.key === 'Enter' && !event.shiftKey) {
      // A new line starts where the one above it does.
      const start = value.lastIndexOf('\n', from - 1) + 1;
      const lead = leadingSpace(value, start).slice(0, Math.max(0, from - start));
      if (lead === '') return;
      event.preventDefault();
      insert(field, `\n${lead}`);
    }
  };

  const numbers = useMemo(() => {
    let text = '';
    for (let line = 1; line <= lines; line++) text += line === lines ? `${line}` : `${line}\n`;
    return text;
  }, [lines]);

  return (
    <div
      ref={scroller}
      className="dv-scroll dv-edit"
      data-wrap={wrap ? '' : undefined}
      style={{ '--dv-digits': String(lines).length } as CSSProperties}
      onScroll={() => {
        clearTimeout(settle.current);
        settle.current = setTimeout(
          () => latest.current.onSettled(topLineRef.current()),
          SETTLE_MS,
        );
      }}
    >
      {/* Wrapped lines do not line up with one number each: the column stays, empty. */}
      <pre className="dv-edit-nums" aria-hidden="true">
        {wrap ? '' : numbers}
      </pre>
      <textarea
        ref={area}
        className="dv-edit-text"
        aria-label={label}
        defaultValue={initial}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap={wrap ? 'soft' : 'off'}
        onInput={onInput}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
