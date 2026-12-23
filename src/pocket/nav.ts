/**
 * Where the person is: one of three tabs, and the screens opened over it.
 *
 * Every step in is a step of the phone's own history, a sheet's too, so Android's back button and
 * gesture, and a browser's arrow, go back as the page's own does. The page moves first and the
 * history follows it: a press never waits for the browser.
 */
import { createStore, useStore } from '../renderer/lib/store';

export type TabName = 'now' | 'code' | 'agents';
export type Screen =
  | { readonly at: 'thread'; readonly id: string }
  | { readonly at: 'changes'; readonly id: string }
  | { readonly at: 'terminal'; readonly id: string }
  | { readonly at: 'agent'; readonly id: string }
  /** An agent's browser, by the agent's id. */
  | { readonly at: 'browser'; readonly id: string };

export interface Nav {
  readonly tab: TabName;
  readonly stack: readonly Screen[];
  /** The screen that is on its way out, drawn until it is gone. */
  readonly leaving: Screen | null;
  /** The phone drew the way back itself: nothing slides a second time. */
  readonly still: boolean;
}

/** What is kept in each step of the history. */
interface Step {
  readonly pocket: true;
  readonly stack: readonly Screen[];
  /** How many steps it is from the page's first one. */
  readonly depth: number;
}

export const nav = createStore<Nav>({ tab: 'now', stack: [], leaving: null, still: false });

export const useNav = (): Nav => useStore(nav);

/** How long a screen takes to come and go (`--pk-push`). */
export const PUSH_MS = 340;

const AT: ReadonlySet<string> = new Set(['thread', 'changes', 'terminal', 'agent', 'browser']);

function isScreen(value: unknown): value is Screen {
  const screen = value as { at?: unknown; id?: unknown } | null;
  return (
    typeof screen === 'object' &&
    screen !== null &&
    typeof screen.at === 'string' &&
    AT.has(screen.at) &&
    typeof screen.id === 'string'
  );
}

/** The step an entry of the history stands for; the first one, of nobody, is the bare tabs. */
export function readStep(state: unknown): Step {
  const step = state as Partial<Step> | null;
  return {
    pocket: true,
    stack: Array.isArray(step?.stack) ? step.stack.filter(isScreen) : [],
    depth: typeof step?.depth === 'number' ? step.depth : 0,
  };
}

const same = (a: Screen | undefined, b: Screen | undefined): boolean =>
  a?.at === b?.at && a?.id === b?.id;

export const sameStack = (a: readonly Screen[], b: readonly Screen[]): boolean =>
  a.length === b.length && a.every((screen, index) => same(screen, b[index]));

// ---------------------------------------------------------------- the phone's history

let depth = 0;
/** Steps the page has gone back that the history has not yet. */
let owed = 0;

/** One more step. A step back still owed is this one instead: the history never goes and comes. */
function stepIn(stack: readonly Screen[]): void {
  if (owed > 0) {
    owed--;
    history.replaceState({ pocket: true, stack, depth } satisfies Step, '');
    return;
  }
  depth++;
  history.pushState({ pocket: true, stack, depth } satisfies Step, '');
}

function stepOut(steps: number): void {
  if (steps === 0) return;
  owed += Math.min(steps, depth - owed);
  setTimeout(() => {
    if (owed === 0) return;
    const go = owed;
    owed = 0;
    history.go(-go);
  }, 0);
}

interface Over {
  readonly close: () => void;
}
/** What stands over the screens (a sheet, a picture), the last one on top: back closes it. */
const overs: Over[] = [];

/** Something opened over the screens. What it returns is called when it closed by itself. */
export function standOver(close: () => void): () => void {
  const over = { close };
  overs.push(over);
  stepIn(nav.get().stack);
  return () => {
    const at = overs.indexOf(over);
    if (at < 0) return;
    overs.splice(at, 1);
    stepOut(1);
  };
}

// ---------------------------------------------------------------- going about

let leaving: ReturnType<typeof setTimeout> | undefined;

function show(stack: readonly Screen[], still: boolean): void {
  const now = nav.get();
  const out = stack.length < now.stack.length ? (now.stack.at(-1) ?? null) : null;
  clearTimeout(leaving);
  if (out !== null && !still) {
    leaving = setTimeout(() => nav.set((later) => ({ ...later, leaving: null })), PUSH_MS);
  }
  nav.set({ ...now, stack, leaving: still ? null : out, still });
}

const letFieldGo = (): void => (document.activeElement as HTMLElement | null)?.blur?.();

/** Opens a screen over the one there is, and closes what stood over that. */
export function open(screen: Screen): void {
  const now = nav.get();
  letFieldGo();
  const standing = overs.splice(0);
  if (standing.length > 0) stepOut(standing.length);
  for (const over of standing) over.close();
  if (same(now.stack.at(-1), screen)) return;
  const stack = [...now.stack, screen];
  stepIn(stack);
  clearTimeout(leaving);
  nav.set({ ...now, stack, leaving: null, still: false });
}

/** One step back: what stands over the screen, else the screen. */
export function back(): void {
  const over = overs.pop();
  letFieldGo();
  if (over !== undefined) {
    stepOut(1);
    over.close();
    return;
  }
  const { stack } = nav.get();
  if (stack.length === 0) return;
  show(stack.slice(0, -1), false);
  stepOut(1);
}

export function goTab(tab: TabName): void {
  nav.set((now) => (now.tab === tab ? now : { ...now, tab }));
}

/** A notification, or a link of the page's own: straight to what it is about, over its tab. */
export function goTo(tab: TabName, screen: Screen): void {
  goTab(tab);
  open(screen);
}

/** Leaves what is gone (a thread deleted on the computer, a terminal closed there). */
export function leave(id: string): void {
  const { stack } = nav.get();
  const at = stack.findIndex((screen) => screen.id === id);
  if (at < 0) return;
  const standing = overs.splice(0);
  for (const over of standing) over.close();
  show(stack.slice(0, at), false);
  stepOut(standing.length + stack.length - at);
}

/** Follows the phone's own way back. Call once. */
export function followHistory(): void {
  const first = readStep(history.state);
  depth = first.depth;
  // Read again by the phone while it was open: the person is where they were.
  if (first.stack.length > 0) nav.set((now) => ({ ...now, stack: first.stack }));
  window.addEventListener('popstate', (event) => {
    const step = readStep(event.state);
    depth = step.depth;
    const over = overs.pop();
    if (over !== undefined) {
      over.close();
      return;
    }
    // Its own step back is on screen already.
    if (sameStack(step.stack, nav.get().stack)) return;
    const drawn = (event as { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true;
    show(step.stack, drawn);
  });
}
