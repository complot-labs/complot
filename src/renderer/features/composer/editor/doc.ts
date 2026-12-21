import type { Attachment } from '../../../../shared/sessions';
import { noteLabel } from '../attachments';
import type { ComposerChip, ComposerDraft } from '../types';

/**
 * The editor's document: plain text with atomic chips. A chip takes exactly
 * one position in the text (the object replacement character), so an offset
 * is an index into one string and every edit is a splice. Nothing here
 * touches the DOM: the same functions run in the editor and in the tests.
 */

/** Stands in the text for one chip. It can never be typed or pasted. */
export const SLOT = String.fromCharCode(0xfffc);

export interface Doc {
  readonly text: string;
  /** One per `SLOT` in `text`, in order. */
  readonly chips: readonly ComposerChip[];
}

/** Offsets into `Doc.text`. `anchor` is where the selection started. */
export interface Sel {
  readonly anchor: number;
  readonly focus: number;
}

export interface EditorState {
  readonly doc: Doc;
  readonly sel: Sel;
}

export const EMPTY_DOC: Doc = { text: '', chips: [] };
export const EMPTY_STATE: EditorState = { doc: EMPTY_DOC, sel: { anchor: 0, focus: 0 } };

export const caret = (offset: number): Sel => ({ anchor: offset, focus: offset });
export const selStart = (sel: Sel): number => Math.min(sel.anchor, sel.focus);
export const selEnd = (sel: Sel): number => Math.max(sel.anchor, sel.focus);
export const isCollapsed = (sel: Sel): boolean => sel.anchor === sel.focus;

/** Characters that never enter as text: other line ends become a line feed, NUL and the slot are dropped. */
const LINE_ENDS = new RegExp(`\\r\\n?|[${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
const NUL = String.fromCharCode(0);

/** Text as it may enter the document: one kind of line end, no slot and no NUL characters. */
export function cleanText(raw: string): string {
  return raw.replace(LINE_ENDS, '\n').replaceAll(SLOT, '').replaceAll(NUL, '');
}

export function textDoc(text: string): Doc {
  return { text: cleanText(text), chips: [] };
}

export function chipsDoc(chips: readonly ComposerChip[]): Doc {
  return { text: chips.map(() => SLOT).join(' '), chips };
}

let chipSeed = 0;
const chipRun = Math.floor(Math.random() * 0xfffff).toString(36);

/** Unique within this run of the app, which is all a draft needs. */
export function newChipId(): string {
  chipSeed += 1;
  return `c${chipRun}${chipSeed.toString(36)}`;
}

function slotsIn(text: string, from: number, to: number): number {
  let count = 0;
  for (let at = text.indexOf(SLOT, from); at !== -1 && at < to; at = text.indexOf(SLOT, at + 1)) {
    count++;
  }
  return count;
}

function clamp(doc: Doc, offset: number): number {
  return Math.max(0, Math.min(doc.text.length, offset));
}

export function clampSel(doc: Doc, sel: Sel): Sel {
  const anchor = clamp(doc, sel.anchor);
  const focus = clamp(doc, sel.focus);
  return anchor === sel.anchor && focus === sel.focus ? sel : { anchor, focus };
}

/** The part of the document between two offsets, chips included. */
export function sliceDoc(doc: Doc, start: number, end: number): Doc {
  const from = clamp(doc, Math.min(start, end));
  const to = clamp(doc, Math.max(start, end));
  if (doc.chips.length === 0) return { text: doc.text.slice(from, to), chips: [] };
  const before = slotsIn(doc.text, 0, from);
  const inside = slotsIn(doc.text, from, to);
  return { text: doc.text.slice(from, to), chips: doc.chips.slice(before, before + inside) };
}

/** Replaces `[start, end)` with `insert`. Chips inside the range leave with it, whole. */
export function replaceRange(doc: Doc, start: number, end: number, insert: Doc = EMPTY_DOC): Doc {
  const from = clamp(doc, Math.min(start, end));
  const to = clamp(doc, Math.max(start, end));
  const text = doc.text.slice(0, from) + insert.text + doc.text.slice(to);
  const removed = doc.chips.length === 0 ? 0 : slotsIn(doc.text, from, to);
  // Typing never rebuilds the chip list: its identity tells the view nothing changed.
  if (removed === 0 && insert.chips.length === 0) return { text, chips: doc.chips };
  const before = slotsIn(doc.text, 0, from);
  return {
    text,
    chips: [...doc.chips.slice(0, before), ...insert.chips, ...doc.chips.slice(before + removed)],
  };
}

/** Replaces the selection and leaves the caret after what was inserted. */
export function replaceSelection(state: EditorState, insert: Doc): EditorState {
  const from = selStart(state.sel);
  const doc = replaceRange(state.doc, from, selEnd(state.sel), insert);
  return { doc, sel: caret(from + insert.text.length) };
}

export function typeText(state: EditorState, raw: string): EditorState {
  return replaceSelection(state, textDoc(raw));
}

const SPACE = /\s/;
/** After one of these a chip needs no space before it, and a mention may start. */
export const OPENERS: ReadonlySet<string> = new Set(['(', '[', '{', '"', "'", '`', '<']);

/**
 * Puts chips where the selection is, set off from the words around them by a
 * space, and leaves the caret ready for the next word.
 */
export function insertChips(state: EditorState, chips: readonly ComposerChip[]): EditorState {
  if (chips.length === 0) return state;
  const from = selStart(state.sel);
  const to = selEnd(state.sel);
  const prev = state.doc.text[from - 1];
  const next = state.doc.text[to];
  const lead = prev !== undefined && !SPACE.test(prev) && !OPENERS.has(prev) ? ' ' : '';
  const trail = next !== undefined && SPACE.test(next) ? '' : ' ';
  const body = chipsDoc(chips);
  return replaceSelection(state, { text: lead + body.text + trail, chips });
}

// ---------------------------------------------------------------- boundaries

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** How far around the caret a grapheme is looked for. No cluster worth typing is longer. */
const REACH = 48;

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** The offset one grapheme (or one chip) before `at`. */
export function prevBoundary(text: string, at: number): number {
  if (at <= 0) return 0;
  const before = text[at - 1];
  if (before === SLOT || before === '\n') return at - 1;
  let start = Math.max(0, at - REACH);
  // Never begin in the middle of a pair, a chip or a line: a grapheme does not cross those.
  const edge = Math.max(text.lastIndexOf(SLOT, at - 1), text.lastIndexOf('\n', at - 1)) + 1;
  if (edge > start) start = edge;
  if (start > 0 && isLowSurrogate(text.charCodeAt(start))) start -= 1;
  let last = start;
  for (const part of graphemes.segment(text.slice(start, at))) last = start + part.index;
  return last;
}

/** The offset one grapheme (or one chip) after `at`. */
export function nextBoundary(text: string, at: number): number {
  if (at >= text.length) return text.length;
  const here = text[at];
  if (here === SLOT || here === '\n') return at + 1;
  let end = Math.min(text.length, at + REACH);
  const slot = text.indexOf(SLOT, at);
  const line = text.indexOf('\n', at);
  if (slot !== -1 && slot < end) end = slot;
  if (line !== -1 && line < end) end = line;
  const first = graphemes.segment(text.slice(at, end))[Symbol.iterator]().next();
  return first.done ? at + 1 : at + first.value.segment.length;
}

const WORD = /[\p{L}\p{N}_]/u;

function isBlank(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

/** Where a word-wise delete to the left stops: spaces, then one word, one run of marks, or one chip. */
export function prevWordStart(text: string, at: number): number {
  let i = at;
  while (i > 0 && isBlank(text[i - 1])) i--;
  if (i === 0) return 0;
  const before = text[i - 1] as string;
  if (before === '\n') return i === at ? i - 1 : i;
  if (before === SLOT) return i - 1;
  const word = WORD.test(before);
  while (i > 0) {
    const char = text[i - 1] as string;
    if (char === SLOT || char === '\n' || isBlank(char) || WORD.test(char) !== word) break;
    i--;
  }
  return i;
}

/** Where a word-wise delete to the right stops. */
export function nextWordEnd(text: string, at: number): number {
  let i = at;
  while (i < text.length && isBlank(text[i])) i++;
  if (i >= text.length) return text.length;
  const here = text[i] as string;
  if (here === '\n') return i === at ? i + 1 : i;
  if (here === SLOT) return i + 1;
  const word = WORD.test(here);
  while (i < text.length) {
    const char = text[i] as string;
    if (char === SLOT || char === '\n' || isBlank(char) || WORD.test(char) !== word) break;
    i++;
  }
  return i;
}

export type DeleteUnit = 'char' | 'word' | 'line';

/** Backspace. A selection is removed; otherwise one unit to the left, a chip counting as one. */
export function deleteBackward(state: EditorState, unit: DeleteUnit = 'char'): EditorState {
  if (!isCollapsed(state.sel)) return replaceSelection(state, EMPTY_DOC);
  const at = state.sel.focus;
  if (at === 0) return state;
  const { text } = state.doc;
  let from: number;
  if (unit === 'char') from = prevBoundary(text, at);
  else if (unit === 'word') from = prevWordStart(text, at);
  else {
    const line = text.lastIndexOf('\n', at - 1) + 1;
    from = line === at ? at - 1 : line;
  }
  return { doc: replaceRange(state.doc, from, at), sel: caret(from) };
}

/** Delete. A selection is removed; otherwise one unit to the right. */
export function deleteForward(state: EditorState, unit: DeleteUnit = 'char'): EditorState {
  if (!isCollapsed(state.sel)) return replaceSelection(state, EMPTY_DOC);
  const at = state.sel.focus;
  const { text } = state.doc;
  if (at >= text.length) return state;
  let to: number;
  if (unit === 'char') to = nextBoundary(text, at);
  else if (unit === 'word') to = nextWordEnd(text, at);
  else {
    const line = text.indexOf('\n', at);
    to = line === -1 ? text.length : line === at ? at + 1 : line;
  }
  return { doc: replaceRange(state.doc, at, to), sel: caret(at) };
}

// --------------------------------------------------------------------- chips

/** The offset of a chip's slot, or -1. */
export function chipOffset(doc: Doc, id: string): number {
  const index = doc.chips.findIndex((chip) => chip.id === id);
  if (index < 0) return -1;
  let at = -1;
  for (let n = 0; n <= index; n++) at = doc.text.indexOf(SLOT, at + 1);
  return at;
}

/** The chip whose slot is at `offset`, if one is. */
export function chipAt(doc: Doc, offset: number): ComposerChip | null {
  if (doc.text[offset] !== SLOT) return null;
  return doc.chips[slotsIn(doc.text, 0, offset)] ?? null;
}

/** Ids of the chips inside the selection. */
export function selectedChips(state: EditorState): readonly string[] {
  if (isCollapsed(state.sel) || state.doc.chips.length === 0) return [];
  return sliceDoc(state.doc, selStart(state.sel), selEnd(state.sel)).chips.map((chip) => chip.id);
}

/** Takes a chip out, together with the one space that set it off. */
export function removeChip(state: EditorState, id: string): EditorState {
  const at = chipOffset(state.doc, id);
  if (at < 0) return state;
  const { text } = state.doc;
  const prev = text[at - 1];
  const spaced = text[at + 1] === ' ' && (prev === undefined || SPACE.test(prev));
  return { doc: replaceRange(state.doc, at, at + (spaced ? 2 : 1)), sel: caret(at) };
}

/** Turns a folded paste back into the text it holds, selected so it can be seen. */
export function expandChip(state: EditorState, id: string): EditorState {
  const at = chipOffset(state.doc, id);
  const chip = at < 0 ? null : chipAt(state.doc, at);
  if (chip === null || chip.kind !== 'text') return state;
  const body = textDoc(chip.text);
  return { doc: replaceRange(state.doc, at, at + 1, body), sel: caret(at + body.text.length) };
}

/** A paste longer than this many characters folds into a chip. */
export const FOLD_ABOVE = 8000;

/** What a paste of plain text becomes: the text itself, or one chip that holds it. */
export function pastedDoc(raw: string, foldAbove = FOLD_ABOVE): Doc {
  const text = cleanText(raw);
  if (text.length <= foldAbove) return { text, chips: [] };
  return { text: SLOT, chips: [{ kind: 'text', id: newChipId(), text }] };
}

// ------------------------------------------------------------------ as text

/** A chip as the words that are sent in its place. */
export function chipText(chip: ComposerChip): string {
  switch (chip.kind) {
    case 'mention':
      return `@${chip.path}`;
    case 'file':
    case 'image':
      return chip.name;
    case 'text':
      return chip.text;
    case 'note':
      return noteLabel(chip.selection);
  }
}

/**
 * The document as plain text: what a copy puts on the clipboard and what a
 * send writes. `notes: false` leaves out the places of the notes.
 */
export function plainText(doc: Doc): string {
  if (!doc.text.includes(SLOT)) return doc.text;
  let index = 0;
  return doc.text.replaceAll(SLOT, () => {
    const chip = doc.chips[index++];
    return chip === undefined ? '' : chipText(chip);
  });
}

/**
 * The words a send carries. A note's card already says where it points, so the
 * places of the notes that open the message (with only white space among them,
 * as "Add to message" leaves them) are left out; a place after the first words
 * stays, as the words may refer to it.
 */
function messageText(doc: Doc): string {
  const parts: (string | ComposerChip)[] = [];
  const pieces = doc.text.split(SLOT);
  pieces.forEach((piece, index) => {
    parts.push(piece);
    const chip = index < pieces.length - 1 ? doc.chips[index] : undefined;
    if (chip !== undefined) parts.push(chip);
  });
  let start = 0;
  let notes = false;
  for (; start < parts.length; start++) {
    const part = parts[start] as string | ComposerChip;
    if (typeof part === 'string' ? part.trim() !== '' : part.kind !== 'note') break;
    if (typeof part !== 'string') notes = true;
  }
  if (!notes) start = 0;
  const kept = parts.slice(start).map((part) => (typeof part === 'string' ? part : chipText(part)));
  // The words that followed the dropped places start the message, without the space before them.
  if (start > 0 && kept.length > 0) kept[0] = (kept[0] as string).replace(/^[ \t]+/, '');
  return kept.join('');
}

/** Nothing to send: no chip and only white space. */
export function isBlankDoc(doc: Doc): boolean {
  return doc.chips.length === 0 && doc.text.trim() === '';
}

/** A file or a picture: it travels as an attachment. */
export function isAttachment(chip: ComposerChip): boolean {
  return chip.kind === 'file' || chip.kind === 'image';
}

/** How many files and pictures the document attaches. */
export function attachmentCount(doc: Doc): number {
  return doc.chips.filter(isAttachment).length;
}

/**
 * The files and pictures of a document taken out of its text, each with the one space that set
 * it off. The box shows them in a row above the text, never among the words; a draft, a sent
 * message and a copied piece still carry them in the text (`joinAttached`).
 */
export function splitAttached(doc: Doc): {
  readonly doc: Doc;
  readonly attached: readonly ComposerChip[];
} {
  const attached = doc.chips.filter(isAttachment);
  if (attached.length === 0) return { doc, attached };
  let state: EditorState = { doc, sel: caret(0) };
  for (const chip of attached) state = removeChip(state, chip.id);
  return { doc: state.doc, attached };
}

/** The row's files and pictures back in the text, at its start: what a draft and a send hold. */
export function joinAttached(attached: readonly ComposerChip[], doc: Doc): Doc {
  if (attached.length === 0) return doc;
  return insertChips({ doc, sel: caret(0) }, attached).doc;
}

export interface OutgoingMessage {
  readonly text: string;
  readonly attachments: readonly Attachment[];
}

/**
 * The message a send hands over. Mentions and folded pastes are part of the
 * text; files and pictures travel as attachments, once each, and leave their
 * name where they stood. A note travels as its lines with the note, and
 * leaves its place in the text only among the person's words.
 */
export function toMessage(doc: Doc): OutgoingMessage {
  const attachments: Attachment[] = [];
  const seen = new Set<string>();
  for (const chip of doc.chips) {
    if (chip.kind === 'note') {
      attachments.push(chip.selection);
      continue;
    }
    if (chip.kind !== 'file' && chip.kind !== 'image') continue;
    const key = `${chip.kind}:${chip.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    attachments.push({ kind: chip.kind, path: chip.path, name: chip.name });
  }
  // Blank lines at the top and white space at the end say nothing; indentation is kept.
  const text = messageText(doc)
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();
  return { text, attachments };
}

// -------------------------------------------------------------------- drafts

export function toDraft(doc: Doc): ComposerDraft {
  return { text: doc.text, chips: doc.chips };
}

/** A document from a draft. Slots and chips are made to agree, so a damaged draft still opens. */
export function fromDraft(draft: ComposerDraft | null | undefined): Doc {
  if (draft === null || draft === undefined) return EMPTY_DOC;
  const text = draft.text.replace(/\r\n?/g, '\n').replaceAll(NUL, '');
  const slots = slotsIn(text, 0, text.length);
  if (slots === draft.chips.length) return { text, chips: draft.chips };
  let index = 0;
  const kept = text.replaceAll(SLOT, () => (index++ < draft.chips.length ? SLOT : ''));
  return { text: kept, chips: draft.chips.slice(0, slots) };
}
