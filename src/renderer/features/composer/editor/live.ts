import {
  caret,
  type Doc,
  type EditorState,
  OPENERS,
  replaceRange,
  type Sel,
  selEnd,
  selStart,
  sliceDoc,
  textDoc,
} from './doc';

/**
 * Words still being heard. They are real text of the document, between
 * `start` and `end`, drawn in the second ink and kept out of the history:
 * the take's final text replaces them as one step, and cancelling puts back
 * what was there (`original`, the selection they replaced).
 */
export interface Live {
  readonly start: number;
  readonly end: number;
  readonly original: Doc;
}

const SPACE = /\s/;
/** Marks that need no space before them. */
const CLOSERS = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', '"', "'"]);

/** The words set off by a space from a word that touches them on either side. */
export function spaced(text: string, start: number, end: number, words: string): string {
  const trimmed = words.trim();
  if (trimmed === '') return '';
  const before = text[start - 1];
  const after = text[end];
  const lead = before !== undefined && !SPACE.test(before) && !OPENERS.has(before) ? ' ' : '';
  const tail = after !== undefined && !SPACE.test(after) && !CLOSERS.has(after) ? ' ' : '';
  return `${lead}${trimmed}${tail}`;
}

/** Moves a point of the page across `[start, end)` becoming `length` long. */
function movePoint(at: number, start: number, end: number, length: number): number {
  if (at >= end) return at + length - (end - start);
  if (at <= start) return at;
  return start + length;
}

function moveSel(sel: Sel, start: number, end: number, length: number): Sel {
  return {
    anchor: movePoint(sel.anchor, start, end, length),
    focus: movePoint(sel.focus, start, end, length),
  };
}

function swap(state: EditorState, live: Live, insert: Doc): EditorState {
  return {
    doc: replaceRange(state.doc, live.start, live.end, insert),
    sel: moveSel(state.sel, live.start, live.end, insert.text.length),
  };
}

/** Shows the words: where the caret is at first, then in the same place. */
export function showLive(
  state: EditorState,
  live: Live | null,
  words: string,
): { state: EditorState; live: Live } {
  const at: Live = live ?? {
    start: selStart(state.sel),
    end: selEnd(state.sel),
    original: sliceDoc(state.doc, selStart(state.sel), selEnd(state.sel)),
  };
  const text = spaced(state.doc.text, at.start, at.end, words);
  // The first words take the place of a selection: the caret goes after them.
  const base = live === null ? { doc: state.doc, sel: caret(at.end) } : state;
  return {
    state: swap(base, at, textDoc(text)),
    live: { start: at.start, end: at.start + text.length, original: at.original },
  };
}

/** The document without the words, as it was before the take. */
export function dropLive(state: EditorState, live: Live): EditorState {
  return swap(state, live, live.original);
}

/** The take's final text in place of the words. */
export function commitLive(state: EditorState, live: Live, text: string): EditorState {
  return swap(state, live, textDoc(spaced(state.doc.text, live.start, live.end, text)));
}

/**
 * Where the words are after the person edited the document while they
 * showed. `null` when the edit reached into them: they become the person's text.
 */
export function followLive(prev: string, next: string, live: Live): Live | null {
  // Everything up to their end is untouched: the edit was after them.
  if (next.startsWith(prev.slice(0, live.end))) return live;
  // Everything from their start on is untouched: the edit was before them.
  if (next.endsWith(prev.slice(live.start))) {
    const shift = next.length - prev.length;
    return { ...live, start: live.start + shift, end: live.end + shift };
  }
  return null;
}
