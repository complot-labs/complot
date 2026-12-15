import type { ComposerChip } from '../types';
import {
  caret,
  chipOffset,
  clampSel,
  type DeleteUnit,
  type Doc,
  deleteBackward,
  deleteForward,
  type EditorState,
  EMPTY_DOC,
  expandChip,
  insertChips,
  isCollapsed,
  plainText,
  removeChip,
  replaceRange,
  replaceSelection,
  type Sel,
  SLOT,
  selEnd,
  selectedChips,
  selStart,
  sliceDoc,
  typeText,
} from './doc';
import {
  ChipHosts,
  isChipHost,
  offsetOf,
  pointAt,
  readDom,
  readSel,
  revealCaret,
  syncDom,
  writeSel,
} from './dom';
import { encodeSlice, SLICE_TYPE } from './draft';
import { type EditKind, EMPTY_HISTORY, type History, redo, remember, undo } from './history';
import { commitLive, dropLive, followLive, type Live, showLive } from './live';

export interface CoreListener {
  /** The document changed. `prev` is what it was. */
  change(state: EditorState, prev: Doc): void;
  /** The caret or the selection moved (also after every change). */
  select(state: EditorState): void;
}

const DELETES: Readonly<Record<string, readonly [direction: 'back' | 'forth', unit: DeleteUnit]>> =
  {
    deleteContentBackward: ['back', 'char'],
    deleteContentForward: ['forth', 'char'],
    deleteWordBackward: ['back', 'word'],
    deleteWordForward: ['forth', 'word'],
    deleteSoftLineBackward: ['back', 'line'],
    deleteSoftLineForward: ['forth', 'line'],
    deleteHardLineBackward: ['back', 'line'],
    deleteHardLineForward: ['forth', 'line'],
    deleteContent: ['back', 'char'],
    deleteByCut: ['back', 'char'],
    deleteByDrag: ['back', 'char'],
  };

/** The name the words being heard are painted under (`::highlight()` in CSS). */
export const LIVE_HIGHLIGHT = 'composer-live';

const editors = new WeakMap<Element, EditorCore>();

/** The editor whose editable element this is, if any. */
export function editorIn(element: Element): EditorCore | null {
  return editors.get(element) ?? null;
}

/**
 * The editor without React: it owns the document, applies every edit itself
 * and keeps the page in step. The browser only writes into the page while an
 * input method composes; what it wrote is read back when it is done. Typing
 * therefore costs one splice and one text-node edit, whatever the length.
 */
export class EditorCore {
  state: EditorState = { doc: EMPTY_DOC, sel: caret(0) };
  readonly hosts = new ChipHosts();
  #history: History = EMPTY_HISTORY;
  #composing = false;
  #beforeComposition: EditorState | null = null;
  #pointerFocus = false;
  #chipIndex: {
    readonly chips: readonly ComposerChip[];
    readonly byId: Map<string, ComposerChip>;
  } = { chips: [], byId: new Map() };
  readonly #root: HTMLElement;
  readonly #listener: CoreListener;
  /** Words of a take still being heard; see `live.ts`. */
  #live: Live | null = null;
  /** The person edited into them: the rest of that take leaves the box alone. */
  #adopted = false;
  #liveRange: Range | null = null;

  constructor(root: HTMLElement, listener: CoreListener) {
    this.#root = root;
    this.#listener = listener;
    editors.set(root, this);
  }

  /** The editable element. */
  get root(): HTMLElement {
    return this.#root;
  }

  get composing(): boolean {
    return this.#composing;
  }

  get focused(): boolean {
    return document.activeElement === this.#root;
  }

  /** Starts listening. Returns what stops it. */
  mount(): () => void {
    const root = this.#root;
    syncDom(root, this.state.doc, this.hosts);
    const abort = new AbortController();
    const on = { signal: abort.signal };
    root.addEventListener('beforeinput', this.#onBeforeInput, on);
    root.addEventListener('input', this.#onInput, on);
    root.addEventListener('compositionstart', this.#onCompositionStart, on);
    root.addEventListener('compositionend', this.#onCompositionEnd, on);
    root.addEventListener('copy', this.#onCopy, on);
    root.addEventListener('cut', this.#onCut, on);
    root.addEventListener('mousedown', this.#onMouseDown, on);
    root.addEventListener('dragstart', (event) => event.preventDefault(), on);
    root.addEventListener('focus', this.#onFocus, on);
    document.addEventListener('selectionchange', this.#onSelectionChange, on);
    return () => abort.abort();
  }

  // ------------------------------------------------------------- commands

  /** Replaces the document and forgets the history: another thread's draft, or an empty editor. */
  reset(doc: Doc, sel: Sel = caret(doc.text.length)): void {
    const prev = this.state.doc;
    this.#history = EMPTY_HISTORY;
    // Another draft: a take still being heard no longer writes here.
    if (this.#live !== null) {
      this.#live = null;
      this.#adopted = true;
    }
    this.state = { doc, sel: clampSel(doc, sel) };
    this.#paint();
    this.#listener.change(this.state, prev);
    this.#listener.select(this.state);
  }

  /** Applies an edit: remembers the state before it, redraws, tells the listener. */
  apply(next: EditorState, kind: EditKind): void {
    const before = this.state;
    if (next === before) return;
    if (next.doc !== before.doc) {
      this.#history = remember(this.#history, this.#withoutLive(before), kind, performance.now());
      this.#follow(before.doc, next.doc);
    }
    this.state = { doc: next.doc, sel: clampSel(next.doc, next.sel) };
    this.#paint();
    if (next.doc !== before.doc) this.#listener.change(this.state, before.doc);
    this.#listener.select(this.state);
  }

  type(text: string): void {
    this.#pullSelection();
    this.apply(typeText(this.state, text), text === '\n' ? 'other' : 'type');
  }

  insert(doc: Doc): void {
    this.#pullSelection();
    this.apply(replaceSelection(this.state, doc), 'other');
  }

  insertChips(chips: readonly ComposerChip[]): void {
    this.#pullSelection();
    this.apply(insertChips(this.state, chips), 'other');
  }

  removeChip(id: string): void {
    this.apply(removeChip(this.state, id), 'other');
  }

  expandChip(id: string): void {
    this.apply(expandChip(this.state, id), 'other');
  }

  /** Swaps one chip for another in place (a picture that got its stored path, say). */
  replaceChip(id: string, chip: ComposerChip): void {
    const at = chipOffset(this.state.doc, id);
    if (at < 0) return;
    const doc = replaceRange(this.state.doc, at, at + 1, { text: SLOT, chips: [chip] });
    // Not an edit of the person's: it leaves no step behind.
    const prev = this.state.doc;
    this.#follow(prev, doc);
    this.state = { doc, sel: this.state.sel };
    this.#paint();
    this.#listener.change(this.state, prev);
  }

  undo(): void {
    this.#settleLive();
    const step = undo(this.#history, this.state);
    if (step !== null) this.#travel(step.history, step.state);
  }

  redo(): void {
    this.#settleLive();
    const step = redo(this.#history, this.state);
    if (step !== null) this.#travel(step.history, step.state);
  }

  // ----------------------------------------------------------- dictation

  /** The words of a take still being heard, at the caret, in the second ink. Not an edit. */
  showLive(words: string): void {
    if (this.#adopted || this.#composing) return;
    if (this.#live === null) this.#pullSelection();
    const next = showLive(this.state, this.#live, words);
    this.#live = next.live;
    this.#quietly(next.state);
  }

  /** The take's final text takes the place of its words: one step to undo. */
  commitLive(text: string): void {
    const adopted = this.#adopted;
    this.#adopted = false;
    if (adopted) return;
    if (text.trim() === '') {
      this.dropLive();
      return;
    }
    let live = this.#live;
    if (live === null) {
      // Nothing showed (the take was short): the text goes where the caret is.
      this.#pullSelection();
      const { sel, doc } = this.state;
      const from = Math.min(sel.anchor, sel.focus);
      const to = Math.max(sel.anchor, sel.focus);
      live = { start: from, end: to, original: sliceDoc(doc, from, to) };
    }
    const before = dropLive(this.state, live);
    this.#history = remember(this.#history, before, 'other', performance.now());
    this.#live = null;
    this.#quietly(commitLive(this.state, live, text));
  }

  /** The take's words go, and the text is as it was before it. */
  dropLive(): void {
    this.#adopted = false;
    const live = this.#live;
    if (live === null) return;
    this.#live = null;
    this.#quietly(dropLive(this.state, live));
  }

  focus(): void {
    if (this.focused) return;
    this.#pointerFocus = false;
    this.#root.focus({ preventScroll: true });
  }

  /** Reads the page's selection into the state. Call before acting on "where the caret is". */
  syncSelection(): EditorState {
    this.#pullSelection();
    return this.state;
  }

  select(sel: Sel): void {
    this.state = { doc: this.state.doc, sel: clampSel(this.state.doc, sel) };
    if (this.focused) writeSel(this.#root, this.state.sel);
    this.hosts.mark(selectedChips(this.state));
    this.#listener.select(this.state);
  }

  // -------------------------------------------------------------- internals

  #travel(history: History, state: EditorState): void {
    const prev = this.state.doc;
    this.#history = history;
    this.state = state;
    this.#paint();
    this.#listener.change(this.state, prev);
    this.#listener.select(this.state);
  }

  #paint(): void {
    syncDom(this.#root, this.state.doc, this.hosts);
    this.#paintLive();
    this.hosts.mark(selectedChips(this.state));
    if (this.focused) {
      writeSel(this.#root, this.state.sel);
      revealCaret(this.#root, this.state.doc, this.state.sel.focus);
    }
  }

  /** A change of the take's words: drawn and told, never remembered. */
  #quietly(next: EditorState): void {
    const prev = this.state.doc;
    this.state = { doc: next.doc, sel: clampSel(next.doc, next.sel) };
    this.#paint();
    if (next.doc !== prev) this.#listener.change(this.state, prev);
    this.#listener.select(this.state);
  }

  #withoutLive(state: EditorState): EditorState {
    return this.#live === null ? state : dropLive(state, this.#live);
  }

  /** Keeps the words in place across the person's edit, or gives them up to it. */
  #follow(prev: Doc, next: Doc): void {
    if (this.#live === null || prev === next) return;
    this.#live = followLive(prev.text, next.text, this.#live);
    if (this.#live === null) this.#adopted = true;
  }

  /** Before undo or redo: the history never holds the words, so they go first. */
  #settleLive(): void {
    if (this.#live === null) return;
    this.dropLive();
    this.#adopted = true;
  }

  #paintLive(): void {
    const registry = globalThis.CSS?.highlights;
    if (registry === undefined) return;
    let highlight = registry.get(LIVE_HIGHLIGHT);
    if (highlight === undefined) {
      highlight = new Highlight();
      registry.set(LIVE_HIGHLIGHT, highlight);
    }
    if (this.#liveRange !== null) highlight.delete(this.#liveRange);
    this.#liveRange = null;
    const live = this.#live;
    if (live === null || live.start === live.end) return;
    const from = pointAt(this.#root, live.start);
    const to = pointAt(this.#root, live.end);
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    highlight.add(range);
    this.#liveRange = range;
  }

  #pullSelection(): void {
    const sel = readSel(this.#root);
    if (sel === null) return;
    if (sel.anchor !== this.state.sel.anchor || sel.focus !== this.state.sel.focus) {
      this.state = { doc: this.state.doc, sel: clampSel(this.state.doc, sel) };
    }
  }

  #chipOf = (id: string): ComposerChip | undefined => {
    const { chips } = this.state.doc;
    if (this.#chipIndex.chips !== chips) {
      this.#chipIndex = { chips, byId: new Map(chips.map((chip) => [chip.id, chip])) };
    }
    return this.#chipIndex.byId.get(id);
  };

  /** Takes what the browser wrote (an input method) as the new document. */
  #pullDocument(tidy: boolean): void {
    const prev = this.state;
    const doc = readDom(this.#root, this.#chipOf);
    const sel = readSel(this.#root) ?? caret(doc.text.length);
    const changed = doc.text !== prev.doc.text;
    if (changed) {
      const before = this.#beforeComposition ?? prev;
      this.#history = remember(this.#history, this.#withoutLive(before), 'type', performance.now());
      this.#follow(prev.doc, doc);
      // Typing never changes the chip list: keep its identity when it is the same.
      const same =
        doc.chips.length === prev.doc.chips.length &&
        doc.chips.every((chip, index) => chip === prev.doc.chips[index]);
      this.state = { doc: same ? { text: doc.text, chips: prev.doc.chips } : doc, sel };
    } else {
      this.state = { doc: prev.doc, sel: clampSel(prev.doc, sel) };
    }
    if (tidy) {
      this.#beforeComposition = null;
      this.#paint();
    } else {
      this.#root.toggleAttribute('data-empty', this.state.doc.text === '');
    }
    if (changed) this.#listener.change(this.state, prev.doc);
    this.#listener.select(this.state);
  }

  #onBeforeInput = (event: InputEvent): void => {
    const type = event.inputType;
    // An input method writes into the page itself; it is read back on `input`.
    if (this.#composing || event.isComposing || type.includes('Composition')) return;
    event.preventDefault();
    this.#pullSelection();
    const erase = DELETES[type];
    if (erase !== undefined) {
      this.#erase(event, erase[0], erase[1]);
      return;
    }
    switch (type) {
      case 'insertText':
      case 'insertReplacementText':
      case 'insertFromYank':
      case 'insertTranspose': {
        const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
        if (type === 'insertReplacementText') this.#selectTarget(event);
        if (text !== '') this.apply(typeText(this.state, text), 'type');
        break;
      }
      case 'insertLineBreak':
      case 'insertParagraph':
        this.apply(typeText(this.state, '\n'), 'other');
        break;
      case 'historyUndo':
        this.undo();
        break;
      case 'historyRedo':
        this.redo();
        break;
      default:
        // Formatting, and pastes and drops the composer already took: nothing to do.
        break;
    }
  };

  /** The range the browser would have changed, as document offsets. */
  #target(event: InputEvent): readonly [from: number, to: number] | null {
    const range = event.getTargetRanges()[0];
    if (range === undefined) return null;
    const a = offsetOf(this.#root, range.startContainer, range.startOffset);
    const b = offsetOf(this.#root, range.endContainer, range.endOffset);
    return a === b ? null : [Math.min(a, b), Math.max(a, b)];
  }

  #selectTarget(event: InputEvent): void {
    const target = this.#target(event);
    if (target === null) return;
    this.state = { doc: this.state.doc, sel: { anchor: target[0], focus: target[1] } };
  }

  #erase(event: InputEvent, direction: 'back' | 'forth', unit: DeleteUnit): void {
    const before = this.state;
    let next: EditorState | null = null;
    if (isCollapsed(before.sel)) {
      // The browser knows what a word or a drawn line is here; trust its range when it starts at the caret.
      const target = this.#target(event);
      const at = before.sel.focus;
      if (target !== null && (direction === 'back' ? target[1] === at : target[0] === at)) {
        next = { doc: replaceRange(before.doc, target[0], target[1]), sel: caret(target[0]) };
      }
    }
    next ??= direction === 'back' ? deleteBackward(before, unit) : deleteForward(before, unit);
    this.apply(next, 'delete');
  }

  #onInput = (): void => {
    // Only what could not be prevented arrives here: composition, and anything unforeseen.
    this.#pullDocument(!this.#composing);
  };

  #onCompositionStart = (): void => {
    this.#pullSelection();
    this.#composing = true;
    this.#beforeComposition = this.state;
  };

  #onCompositionEnd = (): void => {
    this.#composing = false;
    // The page is final now; tidy it after the browser has finished with the event.
    setTimeout(() => {
      if (!this.#composing) this.#pullDocument(true);
    }, 0);
  };

  #copy(event: ClipboardEvent): boolean {
    this.#pullSelection();
    const { sel, doc } = this.state;
    if (isCollapsed(sel) || event.clipboardData === null) return false;
    const slice = sliceDoc(doc, selStart(sel), selEnd(sel));
    event.clipboardData.setData('text/plain', plainText(slice));
    if (slice.chips.length > 0) event.clipboardData.setData(SLICE_TYPE, encodeSlice(slice));
    event.preventDefault();
    return true;
  }

  #onCopy = (event: ClipboardEvent): void => {
    this.#copy(event);
  };

  #onCut = (event: ClipboardEvent): void => {
    if (this.#copy(event)) this.apply(replaceSelection(this.state, EMPTY_DOC), 'delete');
  };

  /** A press on a chip selects it whole; the caret never goes inside one. */
  #onMouseDown = (event: MouseEvent): void => {
    this.#pointerFocus = !this.focused;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const host = target.closest('[data-chip]');
    if (!isChipHost(host) || target.closest('button') !== null) return;
    event.preventDefault();
    const at = chipOffset(this.state.doc, host.getAttribute('data-chip') ?? '');
    if (at < 0) return;
    this.#root.focus({ preventScroll: true });
    this.select({ anchor: at, focus: at + 1 });
  };

  #onFocus = (): void => {
    // Focus from the keyboard or from code puts the caret back where it was; a press sets its own.
    if (!this.#pointerFocus) writeSel(this.#root, this.state.sel);
    this.#pointerFocus = false;
  };

  #onSelectionChange = (): void => {
    if (this.#composing) return;
    const sel = readSel(this.#root);
    if (sel === null) return;
    if (sel.anchor === this.state.sel.anchor && sel.focus === this.state.sel.focus) return;
    this.state = { doc: this.state.doc, sel: clampSel(this.state.doc, sel) };
    this.hosts.mark(selectedChips(this.state));
    this.#listener.select(this.state);
  };
}
