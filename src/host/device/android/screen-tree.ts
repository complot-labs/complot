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
}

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
        refs.set(ref, {
          x: Math.round(box.x + box.width / 2),
          y: Math.round(box.y + box.height / 2),
          box,
        });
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
