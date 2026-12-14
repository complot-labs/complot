/**
 * The conversation beside the agent's page, large: how wide it is, and
 * whether the two fit side by side at all. Pure, so it is tested without a
 * screen; `AgentStage` draws what this says.
 */

export const CHAT = {
  /** The column never gets narrower: a message, its card and the field still read whole. */
  min: 340,
  /** Its width until the person drags it (stored as 0). */
  initial: 380,
} as const;

/**
 * The page never gets narrower than this beside the column: under it most
 * sites switch to their phone layout, which is not the page the agent sees
 * off screen at its full size.
 */
export const PAGE_MIN = 560;

/**
 * What the page's side takes around the page itself: its box sits inset by
 * 12 px on each side, inside a hairline. Counted as page, the page came out
 * 26 px under its least width.
 */
export const PAGE_EDGES = 2 * 12 + 2;

/** The room's own edges around the page's side: the card's gap to the window and the sidebar. */
const ROOM_EDGES = 16;

/**
 * The window is too narrow for the page beside the docked sidebar (`sidebar`
 * px wide): while the page is large, the sidebar gives way.
 */
export function sidebarYields(windowWidth: number, sidebar: number): boolean {
  return windowWidth < sidebar + ROOM_EDGES + PAGE_EDGES + PAGE_MIN;
}

/** Side by side when both fit; otherwise one at a time, with a switch in the head. */
export type ChatFit = 'beside' | 'switch';

export function chatFit(space: number): ChatFit {
  return space >= CHAT.min + PAGE_MIN + PAGE_EDGES ? 'beside' : 'switch';
}

/** The widest the column may be in `space`: the page keeps its least width. */
export function chatMax(space: number): number {
  return Math.max(CHAT.min, space - PAGE_MIN - PAGE_EDGES);
}

/** The column's width in `space`, from what was stored (0: never dragged). */
export function chatWidth(stored: number, space: number): number {
  const wanted = stored > 0 ? stored : CHAT.initial;
  return Math.min(chatMax(space), Math.max(CHAT.min, Math.round(wanted)));
}

/** What is stored for a width the person settled on: the initial width keeps following it. */
export function storedChatWidth(width: number): number {
  return width === CHAT.initial ? 0 : Math.round(width);
}

/** What the large view shows, from the remembered choice and the room it has. */
export interface ChatView {
  readonly fit: ChatFit;
  /** The conversation is drawn. */
  readonly chat: boolean;
  /** The page is drawn. */
  readonly page: boolean;
  /** The floating field under the page is drawn: only when the conversation is not beside it. */
  readonly floating: boolean;
}

/**
 * `open` is the remembered choice (the column, beside the page). Where the two
 * do not fit side by side, the view switches between them (`switched`: the
 * conversation in front), and the page with its floating field is the start.
 */
export function chatView(space: number, open: boolean, switched: boolean): ChatView {
  const fit = chatFit(space);
  if (fit === 'beside') return { fit, chat: open, page: true, floating: !open };
  return { fit, chat: switched, page: !switched, floating: !switched };
}
