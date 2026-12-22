import type { ComposerChip } from '../types';
import { type Doc, type Sel, SLOT } from './doc';

/**
 * The document on the page. The editable element holds, in order, text nodes
 * and one element per chip, then a closing line break (without it a final
 * empty line has no height and the caret cannot stand on it). Nothing else
 * may live there: whatever the browser adds is read once and replaced.
 */

const CHIP = 'data-chip';
const TAIL = 'data-tail';

export function isChipHost(node: Node | null): node is HTMLElement {
  return node instanceof HTMLElement && node.hasAttribute(CHIP);
}

function isTail(node: Node): boolean {
  return node instanceof HTMLBRElement && node.hasAttribute(TAIL);
}

/** The element a chip is drawn in. One per chip id, kept for as long as the chip lives. */
export class ChipHosts {
  readonly #hosts = new Map<string, HTMLElement>();

  get(chip: ComposerChip): HTMLElement {
    let host = this.#hosts.get(chip.id);
    if (host === undefined) {
      host = document.createElement('span');
      host.className = 'composer-chip';
      host.contentEditable = 'false';
      host.setAttribute(CHIP, chip.id);
      this.#hosts.set(chip.id, host);
    }
    host.dataset.kind = chip.kind;
    return host;
  }

  find(id: string): HTMLElement | undefined {
    return this.#hosts.get(id);
  }

  /** Forgets the hosts of chips that are gone. */
  keep(chips: readonly ComposerChip[]): void {
    if (this.#hosts.size === chips.length) return;
    const alive = new Set(chips.map((chip) => chip.id));
    for (const id of this.#hosts.keys()) {
      if (!alive.has(id)) this.#hosts.delete(id);
    }
  }

  mark(selected: readonly string[]): void {
    for (const [id, host] of this.#hosts) {
      host.toggleAttribute('data-selected', selected.includes(id));
    }
  }
}

/** Changes a text node by its smallest edit, so the page reshapes as little as it can. */
function setText(node: Text, next: string): void {
  const prev = node.data;
  if (prev === next) return;
  const max = Math.min(prev.length, next.length);
  let start = 0;
  while (start < max && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (
    endPrev > start &&
    endNext > start &&
    prev.charCodeAt(endPrev - 1) === next.charCodeAt(endNext - 1)
  ) {
    endPrev--;
    endNext--;
  }
  node.replaceData(start, endPrev - start, next.slice(start, endNext));
}

/** Makes the element's children say exactly what the document says, reusing what is there. */
export function syncDom(root: HTMLElement, doc: Doc, hosts: ChipHosts): void {
  const parts = doc.text.split(SLOT);
  let cursor: ChildNode | null = root.firstChild;
  for (let index = 0; index < parts.length; index++) {
    const text = parts[index] as string;
    if (text !== '') {
      if (cursor instanceof Text) {
        setText(cursor, text);
        cursor = cursor.nextSibling;
      } else {
        root.insertBefore(document.createTextNode(text), cursor);
      }
    }
    const chip = doc.chips[index];
    if (chip !== undefined) {
      const host = hosts.get(chip);
      if (cursor === host) cursor = cursor.nextSibling;
      else root.insertBefore(host, cursor);
    }
  }
  // Whatever is left before the closing break does not belong to the document.
  while (cursor !== null && !isTail(cursor)) {
    const next: ChildNode | null = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
  if (cursor === null) {
    const tail = document.createElement('br');
    tail.setAttribute(TAIL, '');
    root.append(tail);
  } else {
    while (cursor.nextSibling !== null) cursor.nextSibling.remove();
  }
  hosts.keep(doc.chips);
  root.toggleAttribute('data-empty', doc.text === '');
}

/** Reads the document back from the page, after an input method wrote into it. */
export function readDom(root: HTMLElement, chipOf: (id: string) => ComposerChip | undefined): Doc {
  let text = '';
  const chips: ComposerChip[] = [];
  const walk = (parent: Node): void => {
    for (const child of parent.childNodes) {
      if (child instanceof Text) {
        text += child.data.replaceAll(SLOT, '').replace(/\r\n?/g, '\n');
      } else if (isChipHost(child)) {
        const chip = chipOf(child.getAttribute(CHIP) ?? '');
        if (chip !== undefined) {
          text += SLOT;
          chips.push(chip);
        }
      } else if (child instanceof HTMLBRElement) {
        if (!isTail(child)) text += '\n';
      } else if (child instanceof HTMLElement) {
        // A block the browser made starts its own line.
        const block = child.tagName === 'DIV' || child.tagName === 'P';
        if (block && text !== '' && !text.endsWith('\n')) text += '\n';
        walk(child);
      }
    }
  };
  walk(root);
  return { text, chips };
}

function lengthOf(node: Node): number {
  if (node instanceof Text) return node.length;
  if (isChipHost(node)) return 1;
  if (node instanceof HTMLBRElement) return isTail(node) ? 0 : 1;
  let total = 0;
  for (const child of node.childNodes) total += lengthOf(child);
  return total;
}

/** The document offset of a point of the page (a node and an offset inside it). */
export function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  let total = 0;
  let found = false;
  const walk = (parent: Node): void => {
    if (parent === node) {
      // A point between the children of an element.
      for (let index = 0; index < offset && index < parent.childNodes.length; index++) {
        total += lengthOf(parent.childNodes[index] as Node);
      }
      found = true;
      return;
    }
    for (const child of parent.childNodes) {
      if (child === node && child instanceof Text) {
        total += Math.min(offset, child.length);
        found = true;
        return;
      }
      if (isChipHost(child)) {
        if (child.contains(node)) {
          // Inside a chip there are no positions: it reads as just after it.
          total += 1;
          found = true;
          return;
        }
        total += 1;
      } else if (child.contains(node)) {
        walk(child);
        return;
      } else {
        total += lengthOf(child);
      }
    }
  };
  walk(root);
  return found ? total : 0;
}

export interface DomPoint {
  readonly node: Node;
  readonly offset: number;
}

/** The point of the page for a document offset. Text is preferred to the gap between two elements. */
export function pointAt(root: HTMLElement, offset: number): DomPoint {
  let left = offset;
  const children = root.childNodes;
  for (let index = 0; index < children.length; index++) {
    const child = children[index] as Node;
    if (child instanceof Text) {
      if (left <= child.length) return { node: child, offset: left };
      left -= child.length;
    } else if (isChipHost(child)) {
      if (left === 0) return { node: root, offset: index };
      left -= 1;
    } else if (isTail(child)) {
      return { node: root, offset: index };
    }
  }
  return { node: root, offset: children.length };
}

/** The selection of the page as document offsets; `null` when it is not inside the editor. */
export function readSel(root: HTMLElement): Sel | null {
  const selection = document.getSelection();
  if (selection === null || selection.rangeCount === 0) return null;
  const { anchorNode, focusNode } = selection;
  if (anchorNode === null || focusNode === null) return null;
  if (!root.contains(anchorNode) || !root.contains(focusNode)) return null;
  return {
    anchor: offsetOf(root, anchorNode, selection.anchorOffset),
    focus: offsetOf(root, focusNode, selection.focusOffset),
  };
}

export function writeSel(root: HTMLElement, sel: Sel): void {
  const selection = document.getSelection();
  if (selection === null) return;
  const anchor = pointAt(root, sel.anchor);
  const focus = sel.focus === sel.anchor ? anchor : pointAt(root, sel.focus);
  selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
}

/** Keeps the caret in view when the editor scrolls inside its own height. */
export function revealCaret(root: HTMLElement, doc: Doc, offset: number): void {
  // An emptied box has nothing to scroll. Asking its height has the browser style and lay out the
  // window on the spot, in the very press that sends a message.
  if (doc.text === '') return;
  if (root.scrollHeight <= root.clientHeight) return;
  if (offset >= doc.text.length) {
    root.scrollTop = root.scrollHeight;
    return;
  }
  const point = pointAt(root, offset);
  const range = document.createRange();
  range.setStart(point.node, point.offset);
  range.collapse(true);
  let rect: DOMRect | undefined = range.getClientRects()[0];
  if (rect === undefined && point.node instanceof Text && point.offset > 0) {
    // The start of a line has no box of its own: the character before it stands one line up.
    range.setStart(point.node, point.offset - 1);
    range.setEnd(point.node, point.offset);
    const before = range.getClientRects()[0];
    if (before !== undefined) {
      rect = new DOMRect(before.left, before.bottom, 0, before.height);
    }
  }
  if (rect === undefined) return;
  const frame = root.getBoundingClientRect();
  const pad = rect.height / 2;
  if (rect.top < frame.top) root.scrollTop -= frame.top - rect.top + pad;
  else if (rect.bottom > frame.bottom) root.scrollTop += rect.bottom - frame.bottom + pad;
}

/** Whether the caret stands on the first or the last line of the text, as drawn. */
export function caretLine(
  root: HTMLElement,
  doc: Doc,
  offset: number,
): 'first' | 'last' | 'both' | 'middle' {
  const text = doc.text;
  const first = !text.slice(0, offset).includes('\n');
  const last = !text.slice(offset).includes('\n');
  if (!first && !last) return 'middle';
  // A long line wraps: what counts is the line the caret is drawn on.
  const point = pointAt(root, offset);
  const range = document.createRange();
  range.setStart(point.node, point.offset);
  range.collapse(true);
  const rect = range.getClientRects()[0];
  if (rect === undefined) return first && last ? 'both' : first ? 'first' : 'last';
  const frame = root.getBoundingClientRect();
  const style = getComputedStyle(root);
  const line = Number.parseFloat(style.lineHeight) || rect.height;
  const top = frame.top + Number.parseFloat(style.paddingTop) - root.scrollTop;
  const bottom =
    top +
    root.scrollHeight -
    Number.parseFloat(style.paddingTop) -
    Number.parseFloat(style.paddingBottom);
  const onFirst = first && rect.top - top < line * 0.75;
  const onLast = last && bottom - rect.bottom < line * 0.75;
  return onFirst && onLast ? 'both' : onFirst ? 'first' : onLast ? 'last' : 'middle';
}
