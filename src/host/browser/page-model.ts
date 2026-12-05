import type { Rect } from '../../shared/browser';
import type { NodeStates, PageNode } from './outline';

/**
 * Turns what the page's debugger reports (accessibility trees and a layout
 * snapshot) into one {@link PageNode} tree across frames. Pure: the pilot does
 * the fetching.
 */

export interface CdpValue {
  readonly value?: unknown;
}

export interface CdpAxNode {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly role?: CdpValue;
  readonly name?: CdpValue;
  readonly value?: CdpValue;
  readonly properties?: readonly { readonly name: string; readonly value: CdpValue }[];
  readonly childIds?: readonly string[];
  readonly parentId?: string;
  readonly backendDOMNodeId?: number;
}

/** One frame's accessibility tree; `prefix` names the debugger session its node ids live in. */
export interface FrameAx {
  readonly prefix: string;
  readonly nodes: readonly CdpAxNode[];
}

export interface LayoutFacts {
  /** Viewport boxes by node key. */
  readonly boxes: ReadonlyMap<string, Rect>;
  /** Keys of secret fields. */
  readonly secrets: ReadonlySet<string>;
  /** Frame owner (iframe element) key → its frame id, for frames in the snapshot. */
  readonly frames: ReadonlyMap<string, string>;
}

/** Iframe element key → the frame's tree, when it could be read. */
export type FrameLookup = (ownerKey: string) => FrameAx | null;

const SECRET_AUTOCOMPLETE = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'cc-number',
  'cc-csc',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
]);
const SECRET_NAME =
  /(pass(word|wd)?|pwd|cvc|cvv|csc|card.?num|ccnum|security.?code|\bpin\b|otp|ssn|iban)/i;
const MASK = '••••';

export function keyOf(prefix: string, backendNodeId: number | undefined): string | null {
  return backendNodeId === undefined ? null : `${prefix}:${backendNodeId}`;
}

/** Builds the tree of one frame, descending into iframes through `lookup`. */
export function buildTree(
  frame: FrameAx,
  facts: LayoutFacts,
  lookup: FrameLookup,
  depth = 0,
): PageNode | null {
  const byId = new Map(frame.nodes.map((node) => [node.nodeId, node]));
  const root = frame.nodes.find((node) => node.parentId === undefined) ?? frame.nodes[0];
  if (root === undefined) return null;
  const seen = new Set<string>();

  const convert = (ax: CdpAxNode): PageNode[] => {
    if (seen.has(ax.nodeId)) return [];
    seen.add(ax.nodeId);
    const children: PageNode[] = [];
    for (const id of ax.childIds ?? []) {
      const child = byId.get(id);
      if (child !== undefined) children.push(...convert(child));
    }
    const role = text(ax.role?.value);
    const key = keyOf(frame.prefix, ax.backendDOMNodeId);
    if (role === 'Iframe' && key !== null && depth < 3) {
      const inner = lookup(key);
      const innerRoot = inner === null ? null : buildTree(inner, facts, lookup, depth + 1);
      if (innerRoot !== null) children.push(...innerRoot.children);
    }
    if (ax.ignored === true || role === '') return children;
    const props = new Map((ax.properties ?? []).map((p) => [p.name, p.value.value]));
    const secret = key !== null && facts.secrets.has(key);
    const rawValue = ax.value?.value;
    const value =
      rawValue === undefined || rawValue === null || rawValue === ''
        ? null
        : secret || /^•+$/.test(String(rawValue))
          ? MASK
          : String(rawValue);
    return [
      {
        role,
        name: text(ax.name?.value),
        value,
        secret: secret || value === MASK,
        key,
        box: key === null ? null : (facts.boxes.get(key) ?? null),
        states: states(props),
        url:
          role === 'link' && typeof props.get('url') === 'string'
            ? (props.get('url') as string)
            : null,
        children,
      },
    ];
  };

  const nodes = convert(root);
  const top = nodes[0];
  if (nodes.length === 1 && top !== undefined) return top;
  return {
    role: 'RootWebArea',
    name: '',
    value: null,
    secret: false,
    key: null,
    box: null,
    states: {},
    url: null,
    children: nodes,
  };
}

function states(props: ReadonlyMap<string, unknown>): NodeStates {
  const out: { -readonly [K in keyof NodeStates]?: NodeStates[K] } = {};
  const checked = props.get('checked') ?? props.get('pressed');
  if (checked === 'true' || checked === 'false' || checked === 'mixed') out.checked = checked;
  if (checked === true) out.checked = 'true';
  if (checked === false) out.checked = 'false';
  if (props.get('selected') === true) out.selected = true;
  if (typeof props.get('expanded') === 'boolean') out.expanded = props.get('expanded') as boolean;
  if (props.get('disabled') === true) out.disabled = true;
  if (props.get('required') === true) out.required = true;
  if (props.get('readonly') === true) out.readonly = true;
  if (props.get('focused') === true) out.focused = true;
  if (props.get('focusable') === true) out.focusable = true;
  const level = props.get('level');
  if (typeof level === 'number') out.level = level;
  return out;
}

function text(value: unknown): string {
  return typeof value === 'string'
    ? value
    : value === undefined || value === null
      ? ''
      : String(value);
}

// ------------------------------------------------------------------ snapshot

/** The parts of `DOMSnapshot.captureSnapshot` read here. */
export interface CdpSnapshot {
  readonly strings: readonly string[];
  readonly documents: readonly {
    readonly frameId: number;
    readonly scrollOffsetX?: number;
    readonly scrollOffsetY?: number;
    readonly nodes: {
      readonly nodeName?: readonly number[];
      readonly backendNodeId?: readonly number[];
      readonly attributes?: readonly (readonly number[])[];
      readonly contentDocumentIndex?: {
        readonly index: readonly number[];
        readonly value: readonly number[];
      };
    };
    readonly layout: {
      readonly nodeIndex: readonly number[];
      readonly bounds: readonly (readonly number[])[];
      /** Per layout node, the requested computed styles in order (string indices). */
      readonly styles?: readonly (readonly number[])[];
    };
  }[];
}

/** The computed styles to request, in this order, for frame offsets. */
export const SNAPSHOT_STYLES = [
  'border-left-width',
  'border-top-width',
  'padding-left',
  'padding-top',
] as const;

/**
 * Viewport boxes, secret fields and frame owners from a layout snapshot.
 * `prefix` is the session the snapshot came from; `origin` is where that
 * session's viewport sits in the top page (zero for the top page itself).
 */
export function snapshotFacts(
  snapshot: CdpSnapshot,
  prefix: string,
  origin: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): LayoutFacts {
  const boxes = new Map<string, Rect>();
  const secrets = new Set<string>();
  const frames = new Map<string, string>();
  const s = snapshot.strings;
  const docOrigin = new Map<number, { x: number; y: number }>([[0, origin]]);

  snapshot.documents.forEach((doc, docIndex) => {
    const base = docOrigin.get(docIndex) ?? origin;
    const scrollX = doc.scrollOffsetX ?? 0;
    const scrollY = doc.scrollOffsetY ?? 0;
    const names = doc.nodes.nodeName ?? [];
    const ids = doc.nodes.backendNodeId ?? [];
    const attributes = doc.nodes.attributes ?? [];
    const layoutOf = new Map<number, number>();
    for (const [layoutIndex, nodeIndex] of doc.layout.nodeIndex.entries()) {
      layoutOf.set(nodeIndex, layoutIndex);
    }

    for (let i = 0; i < ids.length; i++) {
      const key = keyOf(prefix, ids[i]);
      if (key === null) continue;
      const layoutIndex = layoutOf.get(i);
      if (layoutIndex !== undefined) {
        const [x = 0, y = 0, width = 0, height = 0] = doc.layout.bounds[layoutIndex] ?? [];
        boxes.set(key, { x: base.x + x - scrollX, y: base.y + y - scrollY, width, height });
      }
      if (s[names[i] ?? -1] === 'INPUT' && isSecret(attributes[i] ?? [], s)) secrets.add(key);
    }

    const owners = doc.nodes.contentDocumentIndex;
    owners?.index.forEach((nodeIndex, n) => {
      const child = owners.value[n];
      const key = keyOf(prefix, ids[nodeIndex]);
      if (child === undefined || key === null) return;
      const childDoc = snapshot.documents[child];
      if (childDoc !== undefined) frames.set(key, s[childDoc.frameId] ?? '');
      const box = boxes.get(key);
      const layoutIndex = layoutOf.get(nodeIndex);
      const styles = layoutIndex === undefined ? undefined : doc.layout.styles?.[layoutIndex];
      const px = (i: number) => Number.parseFloat(s[styles?.[i] ?? -1] ?? '0') || 0;
      if (box !== undefined) {
        docOrigin.set(child, { x: box.x + px(0) + px(2), y: box.y + px(1) + px(3) });
      }
    });
  });
  return { boxes, secrets, frames };
}

function isSecret(attributes: readonly number[], strings: readonly string[]): boolean {
  const map = new Map<string, string>();
  for (let i = 0; i + 1 < attributes.length; i += 2) {
    map.set(
      (strings[attributes[i] ?? -1] ?? '').toLowerCase(),
      (strings[attributes[i + 1] ?? -1] ?? '').toLowerCase(),
    );
  }
  if (map.get('type') === 'password') return true;
  const autocomplete = (map.get('autocomplete') ?? '').split(/\s+/);
  if (autocomplete.some((token) => SECRET_AUTOCOMPLETE.has(token))) return true;
  return SECRET_NAME.test(`${map.get('name') ?? ''} ${map.get('id') ?? ''}`);
}

/** Merges facts from several sessions (the top page and out-of-process frames). */
export function mergeFacts(all: readonly LayoutFacts[]): LayoutFacts {
  const boxes = new Map<string, Rect>();
  const secrets = new Set<string>();
  const frames = new Map<string, string>();
  for (const facts of all) {
    for (const [key, box] of facts.boxes) boxes.set(key, box);
    for (const key of facts.secrets) secrets.add(key);
    for (const [key, frame] of facts.frames) frames.set(key, frame);
  }
  return { boxes, secrets, frames };
}
