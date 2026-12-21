import type { DiffLine } from '../../../../shared/git';
import { cutQuote, type SelectionAttachment } from '../../../../shared/line-notes';

/**
 * A note the person wrote on lines of a change, for the thread's agent. It
 * keeps its own copy of the lines: when the file changes after, the note
 * still says what it was written on. Pure, so the rules are tested alone.
 */

/** Where a note was written. A note made on a turn's changes remembers the turn. */
export type NoteScope =
  | { readonly kind: 'turn'; readonly turnId: string }
  | { readonly kind: 'uncommitted' }
  | { readonly kind: 'branch' };

export interface LineNote {
  readonly id: string;
  /** The file as the diff names it: what the rows are matched on. */
  readonly path: string;
  /** The file as the agent is given it: relative to the thread's folder, or whole. */
  readonly toolPath: string;
  /**
   * `new`: lines of the file as it is now (added or unchanged). `removed`:
   * lines the change took away, numbered as the file was before it. `file`:
   * the file as a whole, which has no lines to point at (a picture, a binary file).
   */
  readonly on: 'new' | 'removed' | 'file';
  readonly startLine: number;
  readonly endLine: number;
  /** The lines as they stood, each with `+` or `-` when the change touched any of them. */
  readonly quote: string;
  readonly note: string;
  /**
   * The last line picked. The note is drawn under it while a line with the
   * same number on the same side and the same text is shown.
   */
  readonly anchor: {
    readonly oldLine: number | null;
    readonly newLine: number | null;
    readonly text: string;
  } | null;
  readonly scope: NoteScope;
  readonly at: number;
}

export interface NoteTarget {
  readonly on: 'new' | 'removed';
  readonly startLine: number;
  readonly endLine: number;
  readonly text: string;
}

/**
 * What a note on these lines points at: line numbers of the file as it is
 * now where there are any, the old ones for lines that were only removed,
 * and the lines themselves. Changed lines keep their `+` / `-` so the reader
 * sees what was done.
 */
export function noteTarget(lines: readonly DiffLine[]): NoteTarget | null {
  if (lines.length === 0) return null;
  const current = lines.map((line) => line.newLine).filter((n): n is number => n !== null);
  const before = lines.map((line) => line.oldLine).filter((n): n is number => n !== null);
  const used = current.length > 0 ? current : before;
  if (used.length === 0) return null;
  const changed = lines.some((line) => line.kind !== 'context');
  const mark = (line: DiffLine): string =>
    !changed ? '' : line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
  return {
    on: current.length > 0 ? 'new' : 'removed',
    startLine: Math.min(...used),
    endLine: Math.max(...used),
    text: lines.map((line) => `${mark(line)}${line.text}`).join('\n'),
  };
}

/** The longest note one message takes. */
const MAX_NOTE = 20_000;
/** A kept quote is already cut; this only bounds what is read back. */
const MAX_QUOTE = 200_000;
/** The longest line a note is drawn under. */
const MAX_ANCHOR = 2_000;

let counter = 0;

function newId(now: number): string {
  counter = (counter + 1) % 1_000_000;
  return `n${now.toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export interface NoteFields {
  readonly path: string;
  readonly toolPath: string;
  readonly note: string;
  readonly scope: NoteScope;
  readonly now: number;
}

/** A note on picked lines; `null` when the lines have no number to point at. */
export function noteOnLines(lines: readonly DiffLine[], fields: NoteFields): LineNote | null {
  const target = noteTarget(lines);
  const last = lines.at(-1);
  if (target === null || last === undefined) return null;
  return {
    id: newId(fields.now),
    path: fields.path,
    toolPath: fields.toolPath,
    on: target.on,
    startLine: target.startLine,
    endLine: target.endLine,
    // Kept as the agent will read it: a long quote is cut in its middle once, here.
    quote: cutQuote(target.text),
    note: fields.note.slice(0, MAX_NOTE),
    // A line too long to compare is not looked for: the note is still in the list.
    anchor:
      last.text.length > MAX_ANCHOR
        ? null
        : { oldLine: last.oldLine, newLine: last.newLine, text: last.text },
    scope: fields.scope,
    at: fields.now,
  };
}

/** A note on a file as a whole. */
export function noteOnFile(fields: NoteFields): LineNote {
  return {
    id: newId(fields.now),
    path: fields.path,
    toolPath: fields.toolPath,
    on: 'file',
    startLine: 1,
    endLine: 1,
    quote: '',
    note: fields.note.slice(0, MAX_NOTE),
    anchor: null,
    scope: fields.scope,
    at: fields.now,
  };
}

/** Two notes on the same lines of the same file. */
export function sameRange(a: LineNote, b: LineNote): boolean {
  return (
    a.path === b.path && a.on === b.on && a.startLine === b.startLine && a.endLine === b.endLine
  );
}

/** Whether a note belongs under this line of the diff. */
export function anchoredAt(note: LineNote, line: DiffLine): boolean {
  const anchor = note.anchor;
  if (anchor === null || anchor.text !== line.text) return false;
  return anchor.newLine !== null
    ? line.newLine === anchor.newLine
    : anchor.oldLine !== null && line.oldLine === anchor.oldLine && line.newLine === null;
}

/** What the agent is sent for a note. */
export function noteAttachment(note: LineNote): SelectionAttachment {
  return {
    kind: 'selection',
    path: note.toolPath,
    startLine: note.startLine,
    endLine: note.endLine,
    text: note.on === 'file' ? '' : note.quote,
    note: note.note,
    ...(note.on === 'new' ? {} : { on: note.on }),
  };
}

/** The path the agent is given: the diff's own when the thread works at the repository's top. */
export function toolPathOf(root: string, folder: string, path: string): string {
  const clean = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const top = clean(root);
  const here = clean(folder);
  if (top.toLowerCase() === here.toLowerCase()) return path;
  const whole = `${top}/${path}`;
  // Inside the thread's folder: relative to it, as the agent sees the folder.
  return whole.toLowerCase().startsWith(`${here.toLowerCase()}/`)
    ? whole.slice(here.length + 1)
    : whole;
}

// ------------------------------------------------------------------ storage

/** A thread keeps at most this many: as many as one message may carry. */
export const MAX_NOTES = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length <= max ? value : null;
}

function line(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000_000
    ? value
    : null;
}

function parseScope(value: unknown): NoteScope | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'uncommitted' || value.kind === 'branch') return { kind: value.kind };
  if (value.kind === 'turn' && typeof value.turnId === 'string' && value.turnId !== '') {
    return { kind: 'turn', turnId: value.turnId };
  }
  return null;
}

function parseAnchor(value: unknown): LineNote['anchor'] | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const words = text(value.text, MAX_QUOTE);
  const oldLine = value.oldLine === null ? null : line(value.oldLine);
  const newLine = value.newLine === null ? null : line(value.newLine);
  if (words === null || (oldLine === null && value.oldLine !== null)) return undefined;
  if (newLine === null && value.newLine !== null) return undefined;
  return { oldLine, newLine, text: words };
}

function parseNote(value: unknown): LineNote | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 64);
  const path = text(value.path, 4096);
  const toolPath = text(value.toolPath, 4096);
  const note = text(value.note, MAX_NOTE);
  const quote = text(value.quote, MAX_QUOTE);
  const startLine = line(value.startLine);
  const endLine = line(value.endLine);
  const scope = parseScope(value.scope);
  const anchor = parseAnchor(value.anchor);
  const on = value.on;
  if (
    id === null ||
    id === '' ||
    path === null ||
    path === '' ||
    toolPath === null ||
    toolPath === '' ||
    note === null ||
    quote === null ||
    startLine === null ||
    endLine === null ||
    endLine < startLine ||
    scope === null ||
    anchor === undefined ||
    (on !== 'new' && on !== 'removed' && on !== 'file')
  ) {
    return null;
  }
  const at = typeof value.at === 'number' && Number.isFinite(value.at) ? value.at : 0;
  return { id, path, toolPath, on, startLine, endLine, quote, note, anchor, scope, at };
}

/** Notes read back from storage. Anything that is not one is left out, not the rest. */
export function parseNotes(value: unknown): LineNote[] {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.notes)) return [];
  const notes: LineNote[] = [];
  const ids = new Set<string>();
  for (const entry of value.notes.slice(0, MAX_NOTES)) {
    const note = parseNote(entry);
    if (note === null || ids.has(note.id)) continue;
    ids.add(note.id);
    notes.push(note);
  }
  return notes;
}

/** What is stored for a thread's notes; `null` when there are none. */
export function storedNotes(notes: readonly LineNote[]): { version: 1; notes: LineNote[] } | null {
  return notes.length === 0 ? null : { version: 1, notes: notes.slice(0, MAX_NOTES) };
}
