/**
 * An Android screen in words: the system's own view tree (the accessibility dump the debug
 * bridge gives, `uiautomator dump`) made short for an agent that reads no pictures. Its texts
 * and its controls, each control with a reference (`d3`) that a press names; no empty
 * containers; bounded. Pure: built from the dump's XML.
 */

export interface ScreenBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where a reference presses: the middle of its control, in the screen's pixels as shown. */
export interface ScreenRef {
  readonly x: number;
  readonly y: number;
  readonly box: ScreenBox;
  /** The control's words, as its line says them ('' when it has none). */
  readonly name: string;
}

/**
 * What a press at a control's middle reaches, by the system's own tree: `reaches` the control
 * (or something inside it, or what holds it); `covered` by another control drawn over it there;
 * `under` when the control takes no press itself and one drawn beneath it would take it (`by`:
 * that control's words, '' when it has none); `gone` when no control is where the reading saw it.
 */
export type PressReach =
  | { readonly kind: 'reaches' }
  | { readonly kind: 'covered' | 'under'; readonly by: string }
  | { readonly kind: 'gone' };

export interface ScreenWords {
  readonly lines: readonly string[];
  readonly refs: ReadonlyMap<string, ScreenRef>;
  /** The app in front, by its package. */
  readonly app: string | null;
  /** Lines left out past the bound. */
  readonly more: number;
}

interface ViewNode {
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: ViewNode[];
}

/** At most this many lines, and this many characters in all: a screen, not a document. */
export const SCREEN_LINES = 150;
export const SCREEN_CHARS = 8000;
/** A control's name gathered from the texts inside it, at most this long. */
const NAME_MAX = 100;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function fromXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X'))
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
    return ENTITIES[name] ?? whole;
  });
}

/** The dump's nodes as a tree; `null` when the text holds no hierarchy. */
export function parseViewTree(xml: string): ViewNode | null {
  const root: ViewNode = { attrs: {}, children: [] };
  const stack: ViewNode[] = [root];
  const tag = /<(\/?)node\b([^>]*?)(\/?)>/g;
  for (let match = tag.exec(xml); match !== null; match = tag.exec(xml)) {
    if (match[1] === '/') {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    const attr = /([\w:-]+)="([^"]*)"/g;
    const body = match[2] ?? '';
    for (let a = attr.exec(body); a !== null; a = attr.exec(body)) {
      attrs[a[1] ?? ''] = fromXml(a[2] ?? '');
    }
    const node: ViewNode = { attrs, children: [] };
    stack[stack.length - 1]?.children.push(node);
    if (match[3] !== '/') stack.push(node);
  }
  return root.children.length === 0 ? null : root;
}

function boxOf(bounds: string | undefined): ScreenBox | null {
  const m = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(bounds ?? '');
  if (m === null) return null;
  const [x1, y1, x2, y2] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

const on = (node: ViewNode, name: string): boolean => node.attrs[name] === 'true';
const oneLine = (value: string | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim();

function classOf(node: ViewNode): string {
  const name = node.attrs.class ?? '';
  return name.slice(name.lastIndexOf('.') + 1);
}

function editable(node: ViewNode): boolean {
  return /EditText|AutoCompleteTextView/.test(classOf(node));
}

/** A control a press, a check or typing acts on. */
function acts(node: ViewNode): boolean {
  return (
    on(node, 'clickable') ||
    on(node, 'long-clickable') ||
    on(node, 'checkable') ||
    on(node, 'scrollable') ||
    editable(node)
  );
}

function roleOf(node: ViewNode): string {
  const kind = classOf(node);
  if (editable(node)) return 'field';
  if (/Switch|ToggleButton/.test(kind)) return 'switch';
  if (/RadioButton/.test(kind)) return 'radio';
  if (/CheckBox/.test(kind) || (on(node, 'checkable') && !on(node, 'scrollable')))
    return 'checkbox';
  if (on(node, 'scrollable')) return 'list';
  if (/WebView/.test(kind)) return 'web view';
  if (on(node, 'clickable') || on(node, 'long-clickable') || /Button/.test(kind)) return 'button';
  if (/Image/.test(kind)) return 'image';
  return 'text';
}

/** A node's own words: its text, else what it says to a screen reader. */
function ownName(node: ViewNode): string {
  if (on(node, 'password')) return '';
  return oneLine(node.attrs.text) || oneLine(node.attrs['content-desc']);
}

/** The words inside a control that has none of its own: a pressable view around its label. */
function innerWords(node: ViewNode): string {
  const words: string[] = [];
  const walk = (child: ViewNode): void => {
    for (const next of child.children) {
      if (acts(next)) continue;
      const name = ownName(next);
      if (name !== '' && !words.includes(name)) words.push(name);
      walk(next);
    }
  };
  walk(node);
  const joined = words.join(' ');
  return joined.length > NAME_MAX ? `${joined.slice(0, NAME_MAX - 1).trimEnd()}…` : joined;
}

function quoted(name: string): string {
  return `"${name.replace(/"/g, "'")}"`;
}

/** A view the system hands a press to: it takes clicks, long clicks or a check. */
function takesPress(node: ViewNode): boolean {
  return on(node, 'clickable') || on(node, 'long-clickable') || on(node, 'checkable');
}

/**
 * Children in the order they are drawn: the dump's `drawing-order`. The dump lists children in
 * their own order, which is not always the order they are drawn in (a sheet listed before the
 * app is drawn over it). Without that attribute, the dump's order.
 */
function drawn(children: readonly ViewNode[]): ViewNode[] {
  return children
    .map((child, index) => {
      const order = Number.parseInt(child.attrs['drawing-order'] ?? '', 10);
      return { child, index, order: Number.isNaN(order) ? index : order };
    })
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map((entry) => entry.child);
}

const sameBox = (a: ScreenBox, b: ScreenBox): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

const holds = (box: ScreenBox, x: number, y: number): boolean =>
  x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

/**
 * What a press at `ref`'s middle reaches on a tree: among the views that hold the point, the
 * last one drawn that takes presses. A layer drawn later that takes no presses covers nothing.
 */
function reachOn(tree: ViewNode, ref: Pick<ScreenRef, 'x' | 'y' | 'box'>): PressReach {
  const targets = new Set<ViewNode>();
  /** The views that hold a target: a press they take reaches it. */
  const holders = new Set<ViewNode>();
  /** Where the last target is drawn, counted in the order views are drawn. */
  let targetAt = -1;
  let hit: { node: ViewNode; above: readonly ViewNode[]; at: number } | null = null;
  let count = 0;
  const walk = (node: ViewNode, above: readonly ViewNode[]): void => {
    const at = count++;
    const box = boxOf(node.attrs.bounds);
    if (box !== null && sameBox(box, ref.box) && acts(node)) {
      targets.add(node);
      targetAt = at;
      for (const holder of above) holders.add(holder);
    }
    if (box !== null && holds(box, ref.x, ref.y) && takesPress(node)) hit = { node, above, at };
    const next = [...above, node];
    for (const child of drawn(node.children)) walk(child, next);
  };
  for (const root of drawn(tree.children)) walk(root, []);
  if (targets.size === 0) return { kind: 'gone' };
  const found = hit as { node: ViewNode; above: readonly ViewNode[]; at: number } | null;
  if (
    found === null ||
    targets.has(found.node) ||
    found.above.some((node) => targets.has(node)) ||
    holders.has(found.node)
  ) {
    return { kind: 'reaches' };
  }
  const by = ownName(found.node) || innerWords(found.node);
  return { kind: found.at > targetAt ? 'covered' : 'under', by };
}

/** What a press at a control's middle reaches now, from a fresh dump (`PressReach`). */
export function pressReach(xml: string, ref: Pick<ScreenRef, 'x' | 'y' | 'box'>): PressReach {
  const tree = parseViewTree(xml);
  return tree === null ? { kind: 'gone' } : reachOn(tree, ref);
}

/**
 * The screen in words: one line per text and per control, in the order the screen holds them;
 * a control's own label is said on its line and not again. `screen` is the screen's size as
 * shown: what lies wholly outside it is left out.
 */
export function screenWords(
  xml: string,
  screen: { readonly width: number; readonly height: number },
): ScreenWords {
  const tree = parseViewTree(xml);
  const lines: string[] = [];
  const refs = new Map<string, ScreenRef>();
  let app: string | null = null;
  let chars = 0;
  let more = 0;
  const say = (line: string): boolean => {
    if (lines.length >= SCREEN_LINES || chars + line.length + 1 > SCREEN_CHARS) {
      more += 1;
      return false;
    }
    lines.push(line);
    chars += line.length + 1;
    return true;
  };
  const visit = (node: ViewNode, inside: boolean): void => {
    app ??= node.attrs.package ?? null;
    const box = boxOf(node.attrs.bounds);
    const seen =
      box !== null &&
      box.x < screen.width &&
      box.y < screen.height &&
      box.x + box.width > 0 &&
      box.y + box.height > 0;
    const control = acts(node);
    // A label inside a control is said on the control's line.
    const own = ownName(node);
    if (seen && box !== null && (control || (own !== '' && !inside))) {
      const role = roleOf(node);
      const name = own !== '' ? own : control ? innerWords(node) : '';
      const parts = [`- ${role}`];
      if (name !== '') parts.push(quoted(name));
      if (on(node, 'password')) parts.push('(password, never read)');
      if (control) {
        const ref = `d${refs.size + 1}`;
        parts.push(`[${ref}]`);
        const at = {
          x: Math.round(box.x + box.width / 2),
          y: Math.round(box.y + box.height / 2),
          box,
          name,
        };
        refs.set(ref, at);
        // Another control drawn over its middle takes a press meant for it.
        if (tree !== null && reachOn(tree, at).kind === 'covered') parts.push('(covered)');
      }
      if (on(node, 'checkable')) parts.push(on(node, 'checked') ? 'checked' : 'not checked');
      if (on(node, 'selected')) parts.push('selected');
      if (on(node, 'focused') && editable(node)) parts.push('focused');
      if (node.attrs.enabled === 'false') parts.push('disabled');
      if (on(node, 'scrollable') && role !== 'list') parts.push('scrollable');
      say(parts.join(' '));
    }
    // A control's texts are its label (a list's are its rows: said one by one).
    const folds = control && !on(node, 'scrollable');
    for (const child of node.children) visit(child, inside || folds);
  };
  if (tree !== null) for (const node of tree.children) visit(node, false);
  return { lines, refs, app, more };
}
