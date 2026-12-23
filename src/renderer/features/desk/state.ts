/**
 * What the Terminals view knows: the tools, the terminals, and where each one stands on the
 * screen of its project and on the screen of all of them. It mirrors the host and follows its
 * events; the host stays the source of truth, except for a layout, which is the person's own
 * and is saved a moment after a change.
 */
import {
  DESK_ALL,
  type DeskEarlier,
  type DeskLayout,
  type DeskSpot,
  type DeskTerminal,
  type DeskTool,
  type DeskToolId,
  readPhoneLeaf,
} from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';
import { forgetTerminal } from '../terminal/kept';
import { dropEarly, moveEarly } from './early';
import { cleanSpots, hideLeaf, renameSpots, type Screen, showLeaf } from './grid/hidden';
import {
  allLeaves,
  cleanLayout,
  focusLeaf,
  focusOf,
  NO_LAYOUT,
  type PutWhere,
  putLeaf,
  replaceLeaf,
  takeLeaf,
} from './grid/model';

/** What was asked for in a place that has no terminal yet. */
export type Ask =
  | {
      readonly kind: 'open';
      readonly tool: DeskToolId | null;
      readonly worktree: boolean;
      readonly command?: string;
      /** An earlier conversation of the tool, to go on with. */
      readonly earlier?: Pick<DeskEarlier, 'conversation' | 'title'>;
    }
  /** One that was closed, back in its place. */
  | { readonly kind: 'reopen'; readonly terminal: DeskTerminal };

/** An empty place: the tools to choose from, or what was chosen until its terminal is here. */
export interface Blank {
  readonly projectId: string;
  /** Null: nothing chosen yet. */
  readonly ask: Ask | null;
  /** Why what was chosen did not start. */
  readonly failed: string | null;
}

export interface DeskData {
  /** The first reading from the host arrived. */
  readonly ready: boolean;
  readonly tools: readonly DeskTool[];
  /** Oldest first. */
  readonly terminals: ReadonlyMap<string, DeskTerminal>;
  /** By the id of their leaf. */
  readonly blanks: ReadonlyMap<string, Blank>;
  /** By place: a project's id, or `DESK_ALL`. Absent: not read yet. */
  readonly layouts: ReadonlyMap<string, DeskLayout>;
  /** By place: where its hidden terminals stood. */
  readonly spots: ReadonlyMap<string, readonly DeskSpot[]>;
  /** The session whose last screen a terminal still shows: its program ended while it was here. */
  readonly ended: ReadonlyMap<string, string>;
}

const EMPTY: DeskData = {
  ready: false,
  tools: [],
  terminals: new Map(),
  blanks: new Map(),
  layouts: new Map(),
  spots: new Map(),
  ended: new Map(),
};

export const deskData = createStore<DeskData>(EMPTY);

export function useDeskData(): DeskData {
  return useStore(deskData);
}

const patch = (change: Partial<DeskData>): void => {
  deskData.set((previous) => {
    for (const key of Object.keys(change) as (keyof DeskData)[]) {
      if (previous[key] !== change[key]) return { ...previous, ...change };
    }
    return previous;
  });
};

function withEntry<V>(
  map: ReadonlyMap<string, V>,
  key: string,
  value: V | undefined,
): ReadonlyMap<string, V> {
  if (value === undefined ? !map.has(key) : map.get(key) === value) return map;
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

// ------------------------------------------------------------------ names of leaves

/**
 * A terminal opened in an empty place keeps the place's own name on screen, so nothing of it is
 * made twice; everywhere else, and in what is saved, it is known by its own id.
 */
const terminalOf = new Map<string, string>();

/** The terminal a leaf stands for: itself, or what an empty place became. */
export const idOf = (leaf: string): string => terminalOf.get(leaf) ?? leaf;

const BLANK = 'new:';
const TAB = 'tab:';
let made = 0;

export const isTabLeaf = (leaf: string): boolean => leaf.startsWith(TAB);

/** The name a terminal stands under in a layout; null when it is not in it. */
export function leafOf(layout: DeskLayout, id: string): string | null {
  return allLeaves(layout).find((leaf) => idOf(leaf) === id) ?? null;
}

// ------------------------------------------------------------------ layouts

/** How long a change of layout waits for more before it is saved. */
const SAVE_MS = 400;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Places on their way to a terminal: until they have it, one nobody placed may be theirs. */
let held = 0;
const loading = new Map<string, Promise<void>>();
const saved = new Map<string, string>();

const NONE: readonly DeskSpot[] = [];

/** A layout as it is kept: no empty places, every terminal by its own id, and where the hidden stood. */
export function toStored(layout: DeskLayout, spots: readonly DeskSpot[] = NONE): DeskLayout {
  let next = layout;
  for (const leaf of allLeaves(layout)) {
    const id = terminalOf.get(leaf);
    if (id !== undefined) next = replaceLeaf(next, leaf, id);
    else if (leaf.startsWith(BLANK)) next = takeLeaf(next, leaf);
  }
  return spots.length === 0 ? next : { ...next, hidden: renameSpots(spots, idOf) };
}

function save(place: string): void {
  clearTimeout(timers.get(place));
  timers.delete(place);
  const { layouts, spots } = deskData.get();
  const layout = layouts.get(place);
  if (layout === undefined) return;
  const stored = toStored(layout, spots.get(place));
  const text = JSON.stringify(stored);
  if (saved.get(place) === text) return;
  saved.set(place, text);
  host.call('desk.saveLayout', { place, layout: stored }).catch((error: unknown) => {
    saved.delete(place);
    reportError('error', error);
  });
}

/** Saves what is waiting, now: the window goes out of sight. */
export function flushLayouts(): void {
  for (const place of [...timers.keys()]) save(place);
}

const spotsOf = (place: string): readonly DeskSpot[] => deskData.get().spots.get(place) ?? NONE;

const putLayout = (place: string, layout: DeskLayout): void =>
  putScreen(place, { layout, spots: spotsOf(place) });

function putScreen(place: string, { layout, spots: own }: Screen): void {
  const { layouts, spots } = deskData.get();
  if (layouts.get(place) === layout && spotsOf(place) === own) return;
  patch({
    layouts: withEntry(layouts, place, layout),
    spots: withEntry(spots, place, own.length === 0 ? undefined : own),
  });
  clearTimeout(timers.get(place));
  timers.set(
    place,
    setTimeout(() => save(place), SAVE_MS),
  );
}

/** Changes the layout of a place that was read. */
export function changeLayout(place: string, how: (layout: DeskLayout) => DeskLayout): void {
  const layout = deskData.get().layouts.get(place);
  if (layout !== undefined) putLayout(place, how(layout));
}

/**
 * A layout as the person left it in the grid. It was made from the one on screen: a terminal that
 * came in the same moment gets its place again.
 */
export function takeLayout(place: string, next: DeskLayout): void {
  const data = deskData.get();
  if (!data.layouts.has(place)) return;
  if (held > 0) putLayout(place, next);
  else putScreen(place, settled(next, place, data));
}

const belongs = (terminal: DeskTerminal, place: string): boolean =>
  place === DESK_ALL || terminal.projectId === place;

/** Puts a leaf in a layout behind the person's back: the page on screen and the keys stay. */
function putQuietly(layout: DeskLayout, leaf: string): DeskLayout {
  const keys = focusOf(layout);
  const next = putLeaf(layout, leaf, { stay: true });
  return keys === null ? next : focusLeaf(next, keys);
}

/** The same for one that was hidden, where it stood. */
function showQuietly(screen: Screen, leaf: string): Screen {
  const keys = focusOf(screen.layout);
  const next = showLeaf(screen, leaf);
  return keys === null ? next : { ...next, layout: focusLeaf(next.layout, keys) };
}

/**
 * A screen with every terminal of its place in it but the hidden ones, and nothing that is gone.
 */
export function settled(layout: DeskLayout, place: string, data: DeskData): Screen {
  const own = (leaf: string): DeskTerminal | undefined => {
    const terminal = data.terminals.get(idOf(leaf));
    return terminal !== undefined && belongs(terminal, place) ? terminal : undefined;
  };
  const known = (leaf: string): boolean =>
    isTabLeaf(leaf) ||
    readPhoneLeaf(leaf) !== null ||
    data.blanks.has(leaf) ||
    own(leaf) !== undefined;
  const isHidden = (leaf: string): boolean => own(leaf)?.hidden === true;
  let screen: Screen = {
    layout: cleanLayout(layout, known),
    spots: data.spots.get(place) ?? NONE,
  };
  for (const leaf of allLeaves(screen.layout)) if (isHidden(leaf)) screen = hideLeaf(screen, leaf);
  const there = new Set(allLeaves(screen.layout).map(idOf));
  for (const terminal of data.terminals.values()) {
    if (!belongs(terminal, place) || terminal.hidden === true || there.has(terminal.id)) continue;
    const spot = screen.spots.find((one) => idOf(one.leaf) === terminal.id);
    screen =
      spot === undefined
        ? { ...screen, layout: putQuietly(screen.layout, terminal.id) }
        : showQuietly(screen, spot.leaf);
  }
  return { ...screen, spots: cleanSpots(screen.spots, isHidden, known) };
}

/** Every layout that was read, with what came and went. */
function settle(): void {
  if (held > 0) return;
  const data = deskData.get();
  for (const [place, layout] of data.layouts) putScreen(place, settled(layout, place, data));
}

/** Reads the layout of a place, once. Resolves when it is in the store. */
export function loadLayout(place: string): Promise<void> {
  if (deskData.get().layouts.has(place)) return Promise.resolve();
  let pending = loading.get(place);
  if (pending === undefined) {
    pending = host
      .call('desk.layout', { place })
      .catch((error: unknown) => {
        reportError('error', error);
        return null;
      })
      .then(async (stored) => {
        await firstReading;
        loading.delete(place);
        const data = deskData.get();
        if (data.layouts.has(place)) return;
        const { hidden = NONE, ...plain } = stored ?? NO_LAYOUT;
        const spots = withEntry(data.spots, place, hidden.length === 0 ? undefined : hidden);
        saved.set(place, JSON.stringify(toStored(plain, hidden)));
        const screen = settled(plain, place, { ...data, spots });
        putScreen(place, screen);
        // Read as it was kept: nothing to save.
        if (screen.layout === plain && screen.spots === hidden) {
          clearTimeout(timers.get(place));
          timers.delete(place);
        }
      });
    loading.set(place, pending);
  }
  return pending;
}

/** The layout of a place: undefined until it was read; asking starts the reading. */
export function useLayoutOf(place: string | null): DeskLayout | undefined {
  const { layouts } = useDeskData();
  if (place === null) return undefined;
  const layout = layouts.get(place);
  if (layout === undefined) void loadLayout(place);
  return layout;
}

// ------------------------------------------------------------------ empty places

/** A new empty place, on no screen yet. */
export function makeBlank(projectId: string, ask: Ask | null = null): string {
  const leaf = ask?.kind === 'reopen' ? ask.terminal.id : `${BLANK}${++made}`;
  patch({ blanks: withEntry(deskData.get().blanks, leaf, { projectId, ask, failed: null }) });
  return leaf;
}

export function changeBlank(leaf: string, change: Partial<Blank>): void {
  const { blanks } = deskData.get();
  const blank = blanks.get(leaf);
  if (blank !== undefined) patch({ blanks: withEntry(blanks, leaf, { ...blank, ...change }) });
}

/** Puts a leaf on a place's screen, with the keys. */
export function stand(place: string, leaf: string, where?: PutWhere): void {
  changeLayout(place, (layout) => putLeaf(layout, leaf, where));
}

/** A leaf that is no terminal leaves every screen. */
export function dropLeaf(leaf: string): void {
  const { blanks, layouts } = deskData.get();
  for (const place of layouts.keys()) changeLayout(place, (layout) => takeLeaf(layout, leaf));
  patch({ blanks: withEntry(blanks, leaf, undefined) });
}

/**
 * Asks the host for what was chosen in an empty place, with the size it will be drawn in. The
 * place becomes the terminal under the name it had. Null: it did not start (the place says why),
 * or the place was closed meanwhile.
 */
export async function launch(
  leaf: string,
  size: { readonly cols: number; readonly rows: number } | null,
  explain: (error: unknown) => string,
): Promise<DeskTerminal | null> {
  const blank = deskData.get().blanks.get(leaf);
  if (blank === undefined || blank.ask === null || launching.has(leaf)) return null;
  const { ask, projectId } = blank;
  launching.add(leaf);
  held++;
  try {
    const terminal =
      ask.kind === 'reopen'
        ? await host.call('desk.reopen', { id: ask.terminal.id, ...size })
        : await host.call('desk.open', {
            projectId,
            tool: ask.tool,
            ...(ask.worktree ? { worktree: true } : {}),
            ...(ask.command === undefined ? {} : { command: ask.command }),
            ...(ask.earlier === undefined ? {} : { earlier: ask.earlier.conversation }),
            ...size,
          });
    const { blanks, terminals } = deskData.get();
    if (!blanks.has(leaf)) {
      // Closed before it was here: it goes again, unseen.
      leaving.add(terminal.id);
      patch({ terminals: withEntry(terminals, terminal.id, undefined) });
      host.call('desk.close', { id: terminal.id }).catch((error: unknown) => {
        reportError('error', error);
      });
      return null;
    }
    if (leaf !== terminal.id) terminalOf.set(leaf, terminal.id);
    moveEarly(leaf, terminal.id);
    if (ask.kind === 'open' && ask.worktree) copies.add(terminal.id);
    patch({
      blanks: withEntry(blanks, leaf, undefined),
      // An event may have told more of it already.
      terminals: terminals.has(terminal.id)
        ? terminals
        : withEntry(terminals, terminal.id, terminal),
    });
    return terminal;
  } catch (error) {
    reportError('error', error);
    dropEarly(leaf);
    changeBlank(leaf, { ask: null, failed: explain(error) });
    return null;
  } finally {
    launching.delete(leaf);
    held--;
    settle();
  }
}

const launching = new Set<string>();

/** Opened in a copy of their own, which takes a while to make: it has a branch once it is there. */
const copies = new Set<string>();
export const isCopying = ({ id, branch }: DeskTerminal): boolean =>
  branch === null && copies.has(id);

// ------------------------------------------------------------------ terminals

/**
 * What the person closed a moment ago: it is off the screen at once, and nothing the host still
 * says about it puts it back.
 */
const leaving = new Set<string>();

/** Shows at once what a press makes true of a terminal, before the host has said so. */
export function showTerminal(id: string, change: Partial<DeskTerminal>): void {
  const { terminals } = deskData.get();
  const terminal = terminals.get(id);
  if (terminal !== undefined) {
    patch({ terminals: withEntry(terminals, id, { ...terminal, ...change }) });
  }
}

/** The host's word on a terminal, from an answer or an event. */
export function putTerminal(told: DeskTerminal): void {
  if (leaving.has(told.id)) return;
  const { terminals, ended } = deskData.get();
  const before = terminals.get(told.id);
  const own = asked.get(told.id);
  const terminal = own === undefined ? told : { ...told, hidden: own.hidden };
  let last = ended;
  if (terminal.terminalId !== null) {
    // Another session took over (woken, or a tool after its installer): the old screen goes.
    for (const old of [ended.get(terminal.id), before?.terminalId]) {
      if (old != null && old !== terminal.terminalId) forgetTerminal(old);
    }
    last = withEntry(ended, terminal.id, undefined);
  } else if (before != null && before.terminalId !== null) {
    // Its program ended while it was here: what it left on its screen stays to be read.
    last = withEntry(ended, terminal.id, before.terminalId);
  }
  patch({ terminals: withEntry(terminals, terminal.id, terminal), ended: last });
  const moved =
    before === undefined ||
    before.projectId !== terminal.projectId ||
    (before.hidden === true) !== (terminal.hidden === true);
  if (moved) settle();
}

/** What the person hid or showed a moment ago: it holds until the host has said it too. */
const asked = new Map<string, { readonly hidden: boolean }>();

/**
 * Takes a terminal off every screen, or puts it back where it stood on each, at once. The page on
 * screen and the keys stay. Rejects, with everything as it was, when the host refuses.
 */
export async function setHidden(id: string, hidden: boolean): Promise<void> {
  const before = deskData.get().terminals.get(id);
  if (before === undefined || (before.hidden === true) === hidden) return;
  const mine = { hidden };
  asked.set(id, mine);
  showTerminal(id, { hidden });
  applyHidden(id, hidden);
  try {
    const terminal = await host.call('desk.hide', { id, hidden });
    if (asked.get(id) !== mine) return;
    asked.delete(id);
    putTerminal(terminal);
  } catch (error) {
    if (asked.get(id) === mine) {
      asked.delete(id);
      showTerminal(id, { hidden: !hidden });
      applyHidden(id, !hidden);
    }
    throw error;
  }
}

/** On the screens that were read; also while a place is on its way to its terminal. */
function applyHidden(id: string, hidden: boolean): void {
  const { layouts, terminals } = deskData.get();
  const terminal = terminals.get(id);
  if (terminal === undefined) return;
  for (const [place, layout] of layouts) {
    if (!belongs(terminal, place)) continue;
    const screen: Screen = { layout, spots: spotsOf(place) };
    const leaf = leafOf(layout, id);
    if (hidden) {
      if (leaf !== null) putScreen(place, hideLeaf(screen, leaf));
    } else if (leaf === null) {
      const spot = screen.spots.find((one) => idOf(one.leaf) === id);
      putScreen(place, showQuietly(screen, spot?.leaf ?? id));
    }
  }
}

/**
 * Takes a terminal off every screen now. What it returns puts it back where it stood, on the
 * screens nothing was moved on since: called when the host refuses, or for an undo.
 */
export function dismiss(id: string): () => void {
  leaving.add(id);
  const before = deskData.get();
  const stood = new Map<string, { readonly was: DeskLayout; readonly left: DeskLayout }>();
  patch({ terminals: withEntry(before.terminals, id, undefined) });
  for (const [place, was] of before.layouts) {
    const leaf = leafOf(was, id);
    if (leaf === null) continue;
    const left = takeLeaf(was, leaf);
    putLayout(place, left);
    stood.set(place, { was: leaf === id ? was : replaceLeaf(was, leaf, id), left });
  }
  return () => {
    leaving.delete(id);
    for (const [place, { was, left }] of stood) {
      changeLayout(place, (now) => (now === left ? was : now));
    }
  };
}

/** The host closed it: the name can be used again (an undo). */
export function gone(id: string): void {
  leaving.delete(id);
  const { ended, terminals } = deskData.get();
  patch({
    ended: withEntry(ended, id, undefined),
    terminals: withEntry(terminals, id, undefined),
  });
  settle();
}

// ------------------------------------------------------------------ following

const first = Promise.withResolvers<void>();
/** The first reading from the host arrived. */
const firstReading = first.promise;

let loads = 0;

async function load(): Promise<void> {
  const run = ++loads;
  const quiet =
    <T>(instead: T) =>
    (error: unknown): T => {
      reportError('error', error);
      return instead;
    };
  const [tools, list] = await Promise.all([
    host.call('desk.tools').catch(quiet<readonly DeskTool[]>([])),
    host.call('desk.list').catch(quiet<readonly DeskTerminal[]>([])),
  ]);
  if (run !== loads) return;
  const here = list.filter((terminal) => !leaving.has(terminal.id));
  patch({
    ready: true,
    tools,
    terminals: new Map(here.map((terminal) => [terminal.id, terminal])),
  });
  first.resolve();
  settle();
}

let following = false;

/** Starts mirroring the host. Safe to call more than once. */
export function followDesk(): void {
  if (following) return;
  following = true;
  host.on('desk.changed', putTerminal);
  host.on('desk.removed', ({ id }) => gone(id));
  host.on('desk.toolsChanged', (tools) => patch({ tools }));
  host.on('projects.removed', ({ id }) => {
    // Its screen goes with it: nothing of it is kept, nor saved again.
    clearTimeout(timers.get(id));
    timers.delete(id);
    saved.delete(id);
    const { layouts, spots } = deskData.get();
    patch({ layouts: withEntry(layouts, id, undefined), spots: withEntry(spots, id, undefined) });
  });
  host.onStatus((status) => {
    if (status === 'connected') void load();
  });
  if (host.status === 'connected') void load();
}

// ------------------------------------------------------------------ what is on screen

/**
 * Whose terminals are on screen: what was chosen while it still exists, else the first project.
 * All of them only while there are some. Null: there is no project.
 */
export function resolvePlace(
  chosen: string,
  projects: readonly Project[],
  data: DeskData,
): string | null {
  if (chosen === DESK_ALL && (data.terminals.size > 0 || !data.ready)) return DESK_ALL;
  const usable = projects.filter((project) => project.exists);
  return (usable.find((project) => project.id === chosen) ?? usable[0])?.id ?? null;
}

/** The project a leaf belongs to; null for one that says so itself (a tab of a panel). */
export function projectOfLeaf(data: DeskData, leaf: string | null): string | null {
  if (leaf === null) return null;
  return (
    data.terminals.get(idOf(leaf))?.projectId ??
    data.blanks.get(leaf)?.projectId ??
    readPhoneLeaf(leaf)?.projectId ??
    null
  );
}

/** Forgets everything (tests). */
export function resetDesk(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  loading.clear();
  saved.clear();
  terminalOf.clear();
  leaving.clear();
  launching.clear();
  copies.clear();
  asked.clear();
  held = 0;
  made = 0;
  deskData.set(EMPTY);
}
