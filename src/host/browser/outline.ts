import type { Rect } from '../../shared/browser';

/**
 * The page as an agent reads it: a compact outline of the accessibility tree
 * with references on everything it can act on. Pure: built from a
 * {@link PageNode} tree the pilot assembles from the page's debugger.
 */

/** One node of the page, across frames. */
export interface PageNode {
  readonly role: string;
  readonly name: string;
  /** Current value of a field; already masked when `secret`. */
  readonly value: string | null;
  /** A secret field (password, card number…): its value is never shown. */
  readonly secret: boolean;
  /** `frame:backendNodeId`: how a reference finds the element again. */
  readonly key: string | null;
  /** Viewport CSS pixels; `null` when the node has no box. */
  readonly box: Rect | null;
  readonly states: NodeStates;
  /** For links: where they go. */
  readonly url: string | null;
  readonly children: readonly PageNode[];
}

export interface NodeStates {
  readonly checked?: 'true' | 'false' | 'mixed';
  readonly selected?: boolean;
  readonly expanded?: boolean;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly readonly?: boolean;
  readonly focused?: boolean;
  readonly focusable?: boolean;
  readonly level?: number;
}

export interface Viewport {
  readonly width: number;
  readonly height: number;
  /** Scroll offset of the page, CSS pixels. */
  readonly scrollX: number;
  readonly scrollY: number;
  readonly pageWidth: number;
  readonly pageHeight: number;
}

export interface OutlineOptions {
  /** `interactive`: only what can be acted on, as a flat list. */
  readonly filter: 'all' | 'interactive';
  /** `viewport`: only what is on screen now. `page`: everything. */
  readonly scope: 'viewport' | 'page';
  /** The reference of a node to read only its part of the page. */
  readonly within: string | null;
  /** Names a node's reference, creating one when needed. */
  readonly refOf: (key: string) => string;
  /** The reference a key already has, without creating one. */
  readonly existingRef: (key: string) => string | null;
}

export interface Outline {
  readonly lines: readonly string[];
  /** Nodes left out because they are above or below the viewport. */
  readonly above: number;
  readonly below: number;
  /** `within` did not match any node. */
  readonly missing: boolean;
}

/** Roles a person can act on: they get a reference. */
const INTERACTIVE = new Set([
  'link',
  'button',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'combobox',
  'listbox',
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'switch',
  'slider',
  'spinbutton',
  'treeitem',
  'textarea',
  'ToggleButton',
  'PopUpButton',
  'DisclosureTriangle',
  'scrollbar',
]);

/** Containers that add nothing on their own: their children move up. */
const TRANSPARENT = new Set([
  'generic',
  'none',
  'presentation',
  'LabelText',
  'group',
  'section',
  'div',
  'Section',
  'Pre',
  'Abbr',
  'Ruby',
  'emphasis',
  'strong',
  'mark',
  'subscript',
  'superscript',
  'time',
  'code',
  'Canvas',
]);

/** Leaves: their text is their name, children add nothing. */
const LEAF = new Set([
  'link',
  'button',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'option',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'switch',
  'slider',
  'spinbutton',
  'heading',
  'image',
  'img',
  'cell',
  'gridcell',
  'columnheader',
  'rowheader',
  'StaticText',
  'caption',
  'ListMarker',
  'textarea',
]);

const SKIP = new Set(['InlineTextBox', 'LineBreak', 'ListMarker', 'MenuListPopup']);
const MAX_NAME = 120;
const MAX_TEXT = 240;

export function isInteractive(node: PageNode): boolean {
  if (INTERACTIVE.has(node.role)) return true;
  // A focusable element with a name (a custom control) is something to act on.
  return node.states.focusable === true && node.name !== '' && !TRANSPARENT.has(node.role)
    ? node.role !== 'RootWebArea' && node.role !== 'Iframe' && node.role !== 'StaticText'
    : false;
}

/** Roles a pressable of React Native for the web is drawn with when its app names none. */
const UNNAMED = new Set(['generic', 'div', 'none', 'group']);

/**
 * The page of a phone's web build (React Native drawn for the web) makes each pressable a
 * focusable element with no role and no name: here it is a button named by its own text, so a
 * reading gives it a reference. One that holds a control of its own stays as it is.
 */
export function namePressables(node: PageNode): PageNode {
  if (
    UNNAMED.has(node.role) &&
    node.name === '' &&
    node.key !== null &&
    node.states.focusable === true &&
    !holdsControl(node)
  ) {
    const name = clean(textIn(node), MAX_NAME);
    if (name !== '') return { ...node, role: 'button', name, children: [] };
  }
  const children = node.children.map(namePressables);
  return children.every((child, i) => child === node.children[i]) ? node : { ...node, children };
}

function holdsControl(node: PageNode): boolean {
  return node.children.some((child) => isInteractive(child) || holdsControl(child));
}

function textIn(node: PageNode): string {
  if (node.role === 'StaticText') return node.name;
  return node.children
    .map(textIn)
    .filter((text) => text !== '')
    .join(' ');
}

/** Renders the outline. */
export function renderOutline(
  root: PageNode,
  viewport: Viewport,
  options: OutlineOptions,
): Outline {
  let start: PageNode | null = root;
  if (options.within !== null) {
    start = findByRef(root, options.within, options.existingRef);
    if (start === null) return { lines: [], above: 0, below: 0, missing: true };
  }
  const counts = { above: 0, below: 0 };
  const lines: string[] = [];
  const view: Rect = { x: 0, y: 0, width: viewport.width, height: viewport.height };

  const placeOf = (node: PageNode): 'in' | 'above' | 'below' | 'unknown' => {
    const box = node.box;
    if (box === null || (box.width === 0 && box.height === 0)) return 'unknown';
    if (box.y + box.height <= view.y) return 'above';
    if (box.y >= view.y + view.height) return 'below';
    if (box.x + box.width <= view.x || box.x >= view.x + view.width) return 'unknown';
    return 'in';
  };

  /** Whether any part of a subtree is on screen (for nodes without a box of their own). */
  const visible = new Map<PageNode, boolean>();
  const anyVisible = (node: PageNode): boolean => {
    const known = visible.get(node);
    if (known !== undefined) return known;
    const place = placeOf(node);
    let result = place === 'in';
    // A box out of view can still hold visible content (the document's own box
    // is one screen tall at the top; positioned and overflowing children).
    for (const child of node.children) if (anyVisible(child)) result = true;
    visible.set(node, result);
    return result;
  };

  const countOut = (node: PageNode): void => {
    if (isInteractive(node) || node.role === 'heading') {
      const place = placeOf(node);
      if (place === 'above') counts.above++;
      else if (place === 'below') counts.below++;
    }
    if (!LEAF.has(node.role)) for (const child of node.children) countOut(child);
  };

  const inScope = (node: PageNode): boolean => {
    if (options.scope === 'page') return true;
    if (anyVisible(node)) return true;
    countOut(node);
    return false;
  };

  const walk = (node: PageNode, depth: number, parentName: string): void => {
    if (SKIP.has(node.role)) return;
    if (!inScope(node)) return;
    if (options.filter === 'interactive') {
      if (isInteractive(node)) lines.push(describeNode(node, options.refOf));
      if (!LEAF.has(node.role) || node.role === 'heading') {
        for (const child of node.children) walk(child, depth, parentName);
      }
      return;
    }
    if (node.role === 'StaticText') {
      const text = clean(node.name, MAX_TEXT);
      if (text !== '' && text !== parentName) lines.push(`${indent(depth)}- text: ${text}`);
      return;
    }
    if (node.role === 'row' && isPlainRow(node)) {
      const cells = node.children
        .filter((child) => !SKIP.has(child.role))
        .map((child) => clean(child.name, 60))
        .join(' | ');
      lines.push(`${indent(depth)}- row: ${cells}`);
      return;
    }
    const transparent =
      (TRANSPARENT.has(node.role) && !isInteractive(node)) ||
      (node.role === 'paragraph' && node.name === '') ||
      node.role === 'RootWebArea';
    if (transparent) {
      for (const child of node.children) walk(child, depth, parentName);
      return;
    }
    if (node.role === 'listitem' && node.children.length > 0) {
      for (const child of node.children) walk(child, depth, parentName);
      return;
    }
    lines.push(`${indent(depth)}${describeNode(node, options.refOf)}`);
    if (node.role === 'combobox' || node.role === 'listbox') {
      const choices = optionsOf(node);
      if (choices !== '') lines.push(`${indent(depth + 1)}options: ${choices}`);
      if (node.role === 'combobox' && node.children.every((child) => child.role !== 'listbox'))
        return;
    }
    if (LEAF.has(node.role)) return;
    for (const child of node.children) walk(child, depth + 1, clean(node.name, MAX_NAME));
  };

  walk(start, 0, '');
  return { lines, above: counts.above, below: counts.below, missing: false };
}

/** One line for a node: `- button "Sign in" [e5] disabled`. */
export function describeNode(node: PageNode, refOf: (key: string) => string): string {
  const parts = [`- ${roleName(node.role)}`];
  const name = clean(node.name, MAX_NAME);
  if (name !== '') parts.push(JSON.stringify(name));
  if (node.key !== null && isInteractive(node)) parts.push(`[${refOf(node.key)}]`);
  if (node.value !== null && node.value !== '' && node.role !== 'option') {
    parts.push(
      node.secret ? 'value=(hidden)' : `value=${JSON.stringify(clean(node.value, MAX_NAME))}`,
    );
  }
  const s = node.states;
  if (node.role === 'heading' && s.level !== undefined) parts.push(`level ${s.level}`);
  if (s.checked === 'true') parts.push('checked');
  else if (s.checked === 'mixed') parts.push('mixed');
  else if (s.checked === 'false' && (node.role === 'checkbox' || node.role === 'switch')) {
    parts.push('unchecked');
  }
  if (s.selected === true && node.role !== 'option') parts.push('selected');
  if (s.expanded === true) parts.push('expanded');
  if (s.expanded === false) parts.push('collapsed');
  if (s.disabled === true) parts.push('disabled');
  if (s.required === true) parts.push('required');
  if (s.readonly === true && node.role !== 'cell' && node.role !== 'columnheader') {
    parts.push('readonly');
  }
  if (s.focused === true) parts.push('focused');
  if (node.url !== null && node.role === 'link') parts.push(`→ ${shortUrl(node.url)}`);
  return parts.join(' ');
}

function roleName(role: string): string {
  switch (role) {
    case 'Iframe':
      return 'frame';
    case 'img':
      return 'image';
    case 'PopUpButton':
      return 'button';
    case 'ToggleButton':
      return 'button';
    case 'DisclosureTriangle':
      return 'disclosure';
    default:
      return role.charAt(0).toLowerCase() + role.slice(1);
  }
}

function optionsOf(node: PageNode): string {
  const options: string[] = [];
  const visit = (current: PageNode): void => {
    for (const child of current.children) {
      if (child.role === 'option') {
        const label = clean(child.name, 60);
        options.push(child.states.selected === true ? `${label} (selected)` : label);
      } else visit(child);
    }
  };
  visit(node);
  if (options.length > 25)
    return `${options.slice(0, 25).join(' | ')} | … ${options.length - 25} more`;
  return options.join(' | ');
}

function isPlainRow(node: PageNode): boolean {
  const cells = node.children.filter((child) => !SKIP.has(child.role));
  if (cells.length === 0) return false;
  const hasAction = (current: PageNode): boolean =>
    isInteractive(current) || current.children.some(hasAction);
  return cells.every(
    (cell) =>
      (cell.role === 'cell' ||
        cell.role === 'gridcell' ||
        cell.role === 'columnheader' ||
        cell.role === 'rowheader') &&
      !cell.children.some(hasAction),
  );
}

function findByRef(
  node: PageNode,
  ref: string,
  existingRef: (key: string) => string | null,
): PageNode | null {
  if (node.key !== null && existingRef(node.key) === ref) return node;
  for (const child of node.children) {
    const found = findByRef(child, ref, existingRef);
    if (found !== null) return found;
  }
  return null;
}

function indent(depth: number): string {
  return '  '.repeat(Math.min(depth, 12));
}

export function clean(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function shortUrl(url: string): string {
  const text = url.length > 100 ? `${url.slice(0, 99)}…` : url;
  return text;
}

/** Splits lines into parts that each fit the byte budget. */
export function paginate(lines: readonly string[], budget: number): string[][] {
  const parts: string[][] = [[]];
  let used = 0;
  for (const line of lines) {
    const bytes = Buffer.byteLength(line, 'utf8') + 1;
    const current = parts[parts.length - 1] as string[];
    if (used + bytes > budget && current.length > 0) {
      parts.push([line]);
      used = bytes;
    } else {
      current.push(line);
      used += bytes;
    }
  }
  return parts;
}

/** Ranks nodes against a description: role words and name words. */
export function findNodes(
  root: PageNode,
  query: string,
  limit: number,
): { node: PageNode; score: number }[] {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
  if (words.length === 0) return [];
  const phrase = query.toLowerCase().trim();
  const results: { node: PageNode; score: number; order: number }[] = [];
  let order = 0;
  const visit = (node: PageNode): void => {
    order++;
    if (!SKIP.has(node.role) && node.role !== 'RootWebArea') {
      const name = node.name.toLowerCase();
      const role = roleName(node.role).toLowerCase();
      const value = node.secret ? '' : (node.value ?? '').toLowerCase();
      let score = 0;
      for (const word of words) {
        if (name.includes(word)) score += 2;
        else if (value.includes(word)) score += 1;
        if (role === word || (word === 'field' && (role === 'textbox' || role === 'searchbox'))) {
          score += 1;
        }
      }
      if (name !== '' && name.includes(phrase)) score += 3;
      if (name === phrase) score += 2;
      if (
        score > 0 &&
        (isInteractive(node) || node.role === 'heading' || node.role === 'StaticText')
      ) {
        if (isInteractive(node)) score += 0.5;
        results.push({ node, score, order });
      }
    }
    if (!LEAF.has(node.role) || node.role === 'heading')
      for (const child of node.children) visit(child);
  };
  visit(root);
  results.sort((a, b) => b.score - a.score || a.order - b.order);
  return results.slice(0, limit).map(({ node, score }) => ({ node, score }));
}
