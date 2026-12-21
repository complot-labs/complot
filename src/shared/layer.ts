/**
 * The conversation layer over an agent's page (the large view of Agents): what
 * it shows and where it sits. The page is a native view drawn above everything
 * the window draws, so the layer is a small native view of its own, stacked on
 * the page inside the page's frame (`src/main/browser/layer.ts`). The window's
 * renderer reads the conversation and sends this model; main checks it and
 * hands it to the layer's own document (`src/renderer/layer/`), which draws it.
 *
 * Pure and shared: the model's checks and the layer's place are tested here.
 */
import type { PreviewAction, Rect } from './browser';

/** The channels between main and the layer's document (its preload). */
export const LAYER_IPC = {
  model: 'layer:model',
  act: 'layer:act',
  action: 'layer:action',
} as const;

/** Who said a line of the layer. */
export type LayerWho = 'person' | 'agent';

export interface LayerMessage {
  readonly id: string;
  readonly who: LayerWho;
  readonly text: string;
  /** Its words are still arriving. */
  readonly streaming: boolean;
}

/** The state's color, as the app's badges name it. */
export type LayerTone = 'neutral' | 'ok' | 'bad' | 'warn' | 'busy';

export type LayerSide = 'start' | 'end';

/** The words the layer's document writes, in the app's language. */
export interface LayerWords {
  readonly fold: string;
  readonly unfold: string;
  readonly toStart: string;
  readonly toEnd: string;
  readonly showAll: string;
  readonly showLess: string;
  readonly unread: string;
  readonly conversation: string;
}

export interface LayerModel {
  /**
   * The person watches the page (the agent has it): the layer covers the whole
   * page, which takes no input from them then anyway, and draws a pointer where
   * the agent acts. Holding the page, the layer takes its corner only.
   */
  readonly watching: boolean;
  /**
   * The agent works on this page: its pointer is there, at rest until it acts, and stays in
   * view while it works (`pointerShown` in the stage).
   */
  readonly pointer: boolean;
  /** The conversation is drawn (not when the column beside the page says it). */
  readonly panel: boolean;
  /** Folded to its pill: the agent's state and what is unread. */
  readonly folded: boolean;
  /** The page's corner it sits in: `end` is the right in a left-to-right language. */
  readonly side: LayerSide;
  readonly name: string;
  /** The agent's color: a token name (`--agent-<color>`). */
  readonly color: string;
  /** What the agent is doing, in words; `null` at rest. */
  readonly state: { readonly tone: LayerTone; readonly words: string } | null;
  /** Messages of the agent's that came while it was folded. */
  readonly unread: number;
  /** The latest messages, oldest first. */
  readonly messages: readonly LayerMessage[];
  readonly words: LayerWords;
  /** The window's appearance: the `data-*` of its root and the root's own style. */
  readonly look: { readonly data: Readonly<Record<string, string>>; readonly style: string };
}

/** The most messages the layer holds: older ones are read in the conversation itself. */
export const LAYER_MESSAGES = 40;
/** The longest message the layer takes, in characters: past it, the conversation has it all. */
const MESSAGE_MAX = 20_000;
const WORD_MAX = 120;
const LOOK_MAX = 4_000;
const TONES: readonly LayerTone[] = ['neutral', 'ok', 'bad', 'warn', 'busy'];
const WORD_KEYS: readonly (keyof LayerWords)[] = [
  'fold',
  'unfold',
  'toStart',
  'toEnd',
  'showAll',
  'showLess',
  'unread',
  'conversation',
];
const COLOR = /^[a-z]{1,16}$/;
const DATA_KEY = /^[a-zA-Z][a-zA-Z0-9]{0,31}$/;

function isWords(value: unknown, max = WORD_MAX): value is string {
  return typeof value === 'string' && value.length <= max;
}

/**
 * The model as the layer may take it, or `null`: it comes from the window's
 * renderer, which main does not trust, and goes to a document of its own.
 */
export function parseLayerModel(raw: unknown): LayerModel | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.folded !== 'boolean') return null;
  if (typeof m.watching !== 'boolean' || typeof m.panel !== 'boolean') return null;
  if (typeof m.pointer !== 'boolean') return null;
  if (m.side !== 'start' && m.side !== 'end') return null;
  if (!isWords(m.name) || typeof m.color !== 'string' || !COLOR.test(m.color)) return null;
  if (typeof m.unread !== 'number' || !Number.isInteger(m.unread) || m.unread < 0) return null;
  let state: LayerModel['state'] = null;
  if (m.state !== null) {
    const s = m.state as Record<string, unknown> | undefined;
    if (typeof s !== 'object' || s === null) return null;
    if (!TONES.includes(s.tone as LayerTone) || !isWords(s.words)) return null;
    state = { tone: s.tone as LayerTone, words: s.words };
  }
  if (!Array.isArray(m.messages) || m.messages.length > LAYER_MESSAGES) return null;
  const messages: LayerMessage[] = [];
  for (const one of m.messages as unknown[]) {
    const x = one as Record<string, unknown> | null;
    if (typeof x !== 'object' || x === null) return null;
    if (!isWords(x.id, 128) || (x.who !== 'person' && x.who !== 'agent')) return null;
    if (!isWords(x.text, MESSAGE_MAX) || typeof x.streaming !== 'boolean') return null;
    messages.push({ id: x.id, who: x.who, text: x.text, streaming: x.streaming });
  }
  const w = m.words as Record<string, unknown> | null;
  if (typeof w !== 'object' || w === null) return null;
  const words = {} as Record<keyof LayerWords, string>;
  for (const key of WORD_KEYS) {
    const value = w[key];
    if (!isWords(value)) return null;
    words[key] = value;
  }
  // The look is only taken as far as it is plain: what is not, the layer draws without.
  const look = (typeof m.look === 'object' && m.look !== null ? m.look : {}) as Record<
    string,
    unknown
  >;
  const style = isWords(look.style, LOOK_MAX) ? look.style : '';
  const rawData = (typeof look.data === 'object' && look.data !== null ? look.data : {}) as Record<
    string,
    unknown
  >;
  const data: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawData).slice(0, 16)) {
    if (DATA_KEY.test(key) && isWords(value)) data[key] = value;
  }
  return {
    watching: m.watching,
    pointer: m.pointer,
    panel: m.panel,
    folded: m.folded,
    side: m.side,
    name: m.name,
    color: m.color,
    state,
    unread: m.unread,
    messages,
    words,
    look: { data, style },
  };
}

/** What the layer's document tells main. */
export type LayerAct =
  /** Drawn for the first time: it may be shown. */
  | { readonly type: 'ready' }
  /** The person folds it to its pill, or opens it again. */
  | { readonly type: 'fold'; readonly folded: boolean }
  /** A press in it is done: the keyboard goes back to the window, where the answer is written. */
  | { readonly type: 'back' }
  /** The person moves it to the page's other corner. */
  | { readonly type: 'side'; readonly side: LayerSide }
  /**
   * The size its pill takes, or the height the open panel's words ask for (the most of them it
   * can show), and the radius its surface is drawn with (CSS pixels).
   */
  | {
      readonly type: 'size';
      readonly width: number;
      readonly height: number;
      readonly radius: number;
    };

function isPx(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

export function parseLayerAct(raw: unknown): LayerAct | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const a = raw as Record<string, unknown>;
  switch (a.type) {
    case 'ready':
      return { type: 'ready' };
    case 'back':
      return { type: 'back' };
    case 'fold':
      return typeof a.folded === 'boolean' ? { type: 'fold', folded: a.folded } : null;
    case 'side':
      return a.side === 'start' || a.side === 'end' ? { type: 'side', side: a.side } : null;
    case 'size':
      return isPx(a.width, 2000) && isPx(a.height, LAYER.maxHeight) && isPx(a.radius, 200)
        ? { type: 'size', width: a.width, height: a.height, radius: a.radius }
        : null;
    default:
      return null;
  }
}

// ----------------------------------------------------------------- pointer

/**
 * An act of the agent's in the pixels its page is drawn with on screen: the page's CSS pixels
 * times the page's zoom. The pointer and the page's picture are both drawn in those, so the
 * pointer lands where the agent acted at any zoom.
 */
export function onScreen(action: PreviewAction, zoom: number): PreviewAction {
  if (!Number.isFinite(zoom) || zoom <= 0 || zoom === 1) return action;
  const z = (value: number | null): number | null => (value === null ? null : value * zoom);
  const box = action.box;
  return {
    ...action,
    x: z(action.x),
    y: z(action.y),
    box:
      box === null
        ? null
        : { x: box.x * zoom, y: box.y * zoom, width: box.width * zoom, height: box.height * zoom },
  };
}

/**
 * What main hands a pointer: an act of the agent's (on screen pixels), or `rest` for a page
 * not acted on yet. `replay`: the page's latest act given again, placed without its mark.
 */
export interface PointerAction {
  readonly kind: PreviewAction['kind'] | 'rest';
  readonly x: number | null;
  readonly y: number | null;
  readonly box: Rect | null;
  readonly replay?: boolean;
}

/**
 * An act this recent when the pointer comes to its page is still the agent at work: it is shown
 * as it happens (its mark, the pointer kept in view), not placed quietly. The pointer often comes
 * just after the act that brought it: its model goes round the window's renderer, the act does not.
 */
export const FRESH_ACT_MS = 2000;

/** The page's latest act for a pointer that comes now: live while fresh, else placed quietly. */
export function catchUpAct(
  last: { readonly action: PreviewAction; readonly at: number } | null,
  now: number,
): PointerAction {
  if (last === null) return { kind: 'rest', x: null, y: null, box: null, replay: true };
  return now - last.at < FRESH_ACT_MS ? last.action : { ...last.action, replay: true };
}

/** Where the agent's pointer is, and what it marks. */
export interface PointerState {
  /** On the page, in its on-screen pixels; both `null`: at its resting place. */
  readonly x: number | null;
  readonly y: number | null;
  readonly kind: string;
  /** The element acted on: the field typed into is outlined. */
  readonly field: Rect | null;
  /** Grows with every act: each act's mark is drawn anew. */
  readonly n: number;
  /** Placed without a mark: an act given again to a pointer that came late, or a new page. */
  readonly quiet: boolean;
}

const POINTER_KINDS = new Set([
  'move',
  'click',
  'type',
  'key',
  'scroll',
  'drag',
  'navigate',
  'read',
  'rest',
]);
/** Past this, a coordinate is not one of a page on a screen. */
const POINT_MAX = 100_000;

function coordinate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= POINT_MAX
    ? value
    : null;
}

function rectOf(value: unknown): Rect | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const x = coordinate(r.x);
  const y = coordinate(r.y);
  const width = coordinate(r.width);
  const height = coordinate(r.height);
  if (x === null || y === null || width === null || height === null) return null;
  return width < 0 || height < 0 ? null : { x, y, width, height };
}

/**
 * The pointer after one act (`raw` comes over IPC and is checked here). An act with a point
 * goes there; one on an element without a point goes to the element's start; one with neither
 * (opening a page, reading it, a key) leaves the pointer where it was, at rest if it had not
 * moved yet. `rest` sends it back to its resting place: it came to a page not acted on yet.
 * `replay` places it without marking the act.
 */
export function pointerAfter(before: PointerState | null, raw: unknown): PointerState | null {
  if (typeof raw !== 'object' || raw === null) return before;
  const a = raw as Record<string, unknown>;
  const kind = typeof a.kind === 'string' && POINTER_KINDS.has(a.kind) ? a.kind : 'move';
  const n = (before?.n ?? 0) + 1;
  if (kind === 'rest') return { x: null, y: null, kind, field: null, n, quiet: true };
  const field = rectOf(a.box);
  let x = coordinate(a.x) ?? (field === null ? null : field.x + Math.min(12, field.width / 2));
  let y = coordinate(a.y) ?? (field === null ? null : field.y + field.height / 2);
  if (x === null || y === null) {
    x = before?.x ?? null;
    y = before?.y ?? null;
  }
  return { x, y, kind, field, n, quiet: a.replay === true };
}

// ------------------------------------------------------------------- place

export const LAYER = {
  /** Its width open: a message reads in lines of a comfortable length. */
  width: 360,
  /** Between it and the page's edges. */
  margin: 12,
  /** Kept clear at the page's right edge, where a page draws its scrollbar. */
  scrollbar: 16,
  /** Open, the most of the page's height it takes, between these heights. */
  share: 0.45,
  minHeight: 180,
  maxHeight: 480,
  /** As tall as its words under that, never less than a line of them over its foot. */
  leastOpen: 72,
  /** The pill's size until its document has measured it. */
  pill: { width: 168, height: 36 },
} as const;

export interface LayerBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where the layer sits over a page `page` wide and high (relative to the page):
 * open, a column of its corner, as tall as its words (`words`, once its document has measured
 * them) up to the share the page gives it; folded, its pill in that corner. `null` where the
 * page has no room for it.
 */
export function layerPlace(
  page: { readonly width: number; readonly height: number },
  folded: boolean,
  side: LayerSide,
  pill: { readonly width: number; readonly height: number } | null,
  words: number | null = null,
): LayerBox | null {
  const m = LAYER.margin;
  const roomW = page.width - 2 * m - LAYER.scrollbar;
  const roomH = page.height - 2 * m;
  const shape = folded ? (pill ?? LAYER.pill) : null;
  const least = shape === null ? { width: 240, height: 120 } : shape;
  if (roomW < least.width || roomH < least.height) return null;
  let width: number;
  let height: number;
  if (shape !== null) {
    width = Math.min(roomW, Math.ceil(shape.width));
    height = Math.ceil(shape.height);
  } else {
    width = Math.min(roomW, LAYER.width);
    const wanted = Math.round(page.height * LAYER.share);
    height = Math.min(roomH, LAYER.maxHeight, Math.max(LAYER.minHeight, wanted));
    if (words !== null) height = Math.min(height, Math.max(LAYER.leastOpen, Math.ceil(words)));
  }
  const x = side === 'end' ? page.width - m - LAYER.scrollbar - width : m;
  return { x: Math.round(x), y: Math.round(page.height - m - height), width, height };
}
