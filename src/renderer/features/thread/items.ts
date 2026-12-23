/**
 * The items of each conversation that is, or lately was, on screen: a Code thread's and an
 * agent's alike. A store is filled from the newest page, follows the host's item changes, and
 * reads older pages when the person scrolls up. Changes are applied once per frame, never once
 * per token, and text that only grows does not change the list at all: it is kept beside it,
 * by item (`live.ts`), for the one row that shows it. The list is new when an item comes, ends
 * or is replaced (or reads as another row, `KeepsRow`), and then it holds every text in full.
 *
 * What is on screen is kept while it is: a store in use is never let go, so a section that
 * comes back draws its conversation in its first frame.
 */
import { useContext, useEffect } from 'react';
import type { Attachment, DrawnIds, Item, ItemOp } from '../../../shared/sessions';
import type { Place } from '../../../shared/workspace';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';
import { onPlace } from '../shell/place';
import { SectionContext } from '../shell/section-context';
import { sectionVisible } from '../shell/visible';
import { applyItemOps, type KeepsRow, mergeItemOps } from './item-ops';
import {
  createLiveTexts,
  type LiveTextStore,
  type LiveTexts,
  useWholeTexts,
  withLiveTexts,
} from './live';

export interface ThreadItems {
  readonly items: readonly Item[];
  /** The newest page arrived, or could not be read (`error`). */
  readonly loaded: boolean;
  /** Why the newest page could not be read, in the host's words; `null` once it was. */
  readonly error: string | null;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  /** A message drawn as it was sent is on its way to the host (`drawMessage`). */
  readonly sending: boolean;
  /**
   * How many messages the person sent here, whatever became of them (drawn at once, handed to the
   * turn that runs, waiting in the queue): each one takes every view of the conversation to its end.
   */
  readonly sends: number;
}

let page = 200;

/** How many items are read at a time: a phone asks for what fits it and reads the rest as it goes. */
export function setItemsPage(items: number): void {
  page = items;
}

/** Conversations whose items stay in memory after they leave the screen. */
const KEPT = 8;
/**
 * Nobody sees it (the window is hidden, or every part that draws the conversation is in a section
 * put away): changes are applied this often, and at once when it shows again.
 */
const UNSEEN_FLUSH_MS = 250;

const EMPTY: ThreadItems = {
  items: [],
  loaded: false,
  error: null,
  hasOlder: false,
  loadingOlder: false,
  sending: false,
  sends: 0,
};

interface Entry {
  readonly store: Store<ThreadItems>;
  /** The text of the items being written, newer than the list's. */
  readonly live: LiveTextStore;
  /** Changes that arrived since the last frame. */
  queue: ItemOp[];
  scheduled: boolean;
  /** Counts readings, so a late answer of an earlier one is dropped. */
  reading: number;
  /**
   * The parts that draw it, by the section they are in (`null`: over the sections). While any
   * does, it is not let go.
   */
  readonly users: Map<Place | null, number>;
  /** How its reader tells an answer from words that read as another row (see `KeepsRow`). */
  keeps: KeepsRow | undefined;
  /** Messages drawn here that the host has not answered for yet, by item id. */
  readonly sent: Set<string>;
}

const entries = new Map<string, Entry>();

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function flush(threadId: string): void {
  const entry = entries.get(threadId);
  if (entry === undefined) return;
  entry.scheduled = false;
  const ops = entry.queue;
  if (ops.length === 0) return;
  entry.queue = [];
  entry.store.set((state) => {
    const items = mergeItemOps(state.items, ops, entry.live, entry.keeps);
    return items === state.items ? state : { ...state, items };
  });
}

/** Whether a change to it shows: not when every part that draws it is in a section put away. */
function seen(entry: Entry): boolean {
  if (document.visibilityState !== 'visible') return false;
  if (entry.users.size === 0) return true;
  for (const section of entry.users.keys()) {
    if (section === null || sectionVisible(section)) return true;
  }
  return false;
}

function schedule(threadId: string, entry: Entry): void {
  if (entry.scheduled) return;
  entry.scheduled = true;
  if (seen(entry)) requestAnimationFrame(() => flush(threadId));
  else setTimeout(() => flush(threadId), UNSEEN_FLUSH_MS);
}

function read(threadId: string, entry: Entry): void {
  const reading = ++entry.reading;
  // What arrives before the page is already in it (the host publishes what it holds before it
  // reads the page); what arrives after is applied on top.
  entry.queue = [];
  host.call('sessions.items', { threadId, beforeSeq: null, limit: page }).then(
    (read) => {
      if (entry.reading !== reading || entries.get(threadId) !== entry) return;
      entry.queue = [];
      entry.store.set((state) => ({
        ...state,
        items: read.items,
        loaded: true,
        error: null,
        hasOlder: read.hasMore,
        loadingOlder: false,
        sending: entry.sent.size > 0,
      }));
      // The page holds every text as it is now.
      entry.live.clear();
    },
    (error: unknown) => {
      if (entry.reading !== reading) return;
      reportError('error', error);
      entry.store.set((state) => ({ ...state, loaded: true, error: messageOf(error) }));
    },
  );
}

function entryOf(threadId: string): Entry {
  let entry = entries.get(threadId);
  if (entry === undefined) {
    entry = {
      store: createStore(EMPTY),
      live: createLiveTexts(),
      queue: [],
      scheduled: false,
      reading: 0,
      users: new Map(),
      keeps: undefined,
      sent: new Set(),
    };
    entries.set(threadId, entry);
    read(threadId, entry);
  } else {
    // Most recently used last.
    entries.delete(threadId);
    entries.set(threadId, entry);
  }
  return entry;
}

/**
 * Drops the stores of conversations that left the screen longest ago. `keep` is the one being
 * asked for; one that a part on screen draws is never dropped.
 */
function trim(keep: string): void {
  if (entries.size <= KEPT) return;
  for (const [threadId, entry] of [...entries]) {
    if (entries.size <= KEPT) return;
    if (threadId !== keep && entry.users.size === 0) entries.delete(threadId);
  }
}

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  host.on('sessions.itemsChanged', ({ threadId, ops }) => {
    const entry = entries.get(threadId);
    if (entry === undefined) return;
    entry.queue.push(...ops);
    if (entry.store.get().loaded) schedule(threadId, entry);
  });
  host.on('sessions.threadRemoved', ({ id }) => {
    entries.delete(id);
  });
  // A place that comes back has everything its conversation said meanwhile in its first frame.
  onPlace(() => {
    for (const [threadId, entry] of entries) if (seen(entry)) flush(threadId);
  });
  // A host that came back may have lost or gained items while we could not hear it.
  let connected = host.status === 'connected';
  host.onStatus((status) => {
    const now = status === 'connected';
    if (now && !connected) for (const [threadId, entry] of entries) read(threadId, entry);
    connected = now;
  });
}

const NO_THREAD = createStore<ThreadItems>({ ...EMPTY, loaded: true });

/**
 * The items of a conversation, read on first use and kept while it is drawn. `keeps`: how the
 * caller tells an answer from words that read as another row (an agent's room); left out, the
 * first words of an item are all that change its row.
 */
export function useThreadItems(threadId: string | null, keeps?: KeepsRow): ThreadItems {
  follow();
  const entry = threadId === null ? null : entryOf(threadId);
  if (entry !== null && keeps !== undefined) entry.keeps = keeps;
  if (threadId !== null) trim(threadId);
  const section = useContext(SectionContext);
  useEffect(() => {
    if (threadId === null) return;
    const users = entries.get(threadId)?.users;
    if (users === undefined) return;
    users.set(section, (users.get(section) ?? 0) + 1);
    return () => {
      const left = (users.get(section) ?? 1) - 1;
      if (left > 0) users.set(section, left);
      else users.delete(section);
    };
  }, [threadId, section]);
  return useStore(entry === null ? NO_THREAD : entry.store);
}

/**
 * The items of a conversation with every text as it stands now, drawn again as an answer grows:
 * for what reads its words outside a timeline (a list over a page, a question's words).
 */
export function useWholeThreadItems(threadId: string | null): ThreadItems {
  const state = useThreadItems(threadId);
  const items = useWholeTexts(state.items, liveTextsOf(threadId));
  return items === state.items ? state : { ...state, items };
}

/**
 * Starts reading a conversation that is about to be shown (it was pressed, it is the one a
 * start opens), so its first frame has its items. Nothing when it is held already.
 */
export function prefetchThreadItems(threadId: string): void {
  follow();
  if (entries.has(threadId)) return;
  entryOf(threadId);
  trim(threadId);
}

/** A message drawn as it was sent, before the host has it. */
export interface DrawnMessage {
  /** What it goes to the host with, so what the host makes of it is the same item and turn. */
  readonly ids: DrawnIds;
  /** The host answered: `kept` when the message is in the conversation. Otherwise it leaves the screen. */
  settle(kept: boolean): void;
}

/**
 * Draws a message in its conversation the moment it is sent, and says that it is on its way
 * (`sending`), so the person sees their words where they belong and that work began in the next
 * frame, whatever the host is busy with. The host's own item replaces it in place: the same id,
 * the same row. `null` when the conversation is not here to draw in, or one is on its way already
 * (the next waits in the queue).
 */
export function drawMessage(
  threadId: string,
  text: string,
  attachments: readonly Attachment[],
): DrawnMessage | null {
  const entry = entries.get(threadId);
  if (entry === undefined || !entry.store.get().loaded || entry.sent.size > 0) return null;
  const ids: DrawnIds = { itemId: crypto.randomUUID(), turnId: crypto.randomUUID() };
  const { itemId, turnId } = ids;
  entry.sent.add(itemId);
  entry.store.set((state) => ({
    ...state,
    sending: true,
    items: [
      ...state.items,
      {
        id: itemId,
        seq: (state.items.at(-1)?.seq ?? 0) + 1,
        turnId,
        at: Date.now(),
        kind: 'user',
        text,
        attachments: [...attachments],
      } satisfies Extract<Item, { kind: 'user' }>,
    ],
  }));
  return {
    ids,
    settle: (kept) => {
      entry.sent.delete(itemId);
      entry.store.set((state) => ({
        ...state,
        sending: entry.sent.size > 0,
        items: kept ? state.items : state.items.filter((item) => item.id !== itemId),
      }));
    },
  };
}

/**
 * Sends a message, drawn in its conversation meanwhile when that is at rest (`draw`). Refused, or
 * waiting in the queue instead, it leaves the conversation; accepted, the host's own item is the
 * one drawn. `call` puts what it is given beside the call's own parameters.
 */
export async function sendDrawn<Sent extends { readonly queuedId: string | null }>(
  threadId: string | null,
  message: { readonly text: string; readonly attachments: readonly Attachment[] },
  draw: boolean,
  call: (ids: { readonly drawn?: DrawnIds }) => Promise<Sent>,
): Promise<Sent> {
  const drawn =
    draw && threadId !== null ? drawMessage(threadId, message.text, message.attachments) : null;
  // After it is drawn: the end the views go to has the message in it.
  if (threadId !== null) {
    entries.get(threadId)?.store.set((state) => ({ ...state, sends: state.sends + 1 }));
  }
  try {
    const sent = await call(drawn === null ? {} : { drawn: drawn.ids });
    drawn?.settle(sent.queuedId === null);
    return sent;
  } catch (error) {
    drawn?.settle(false);
    throw error;
  }
}

/** Whether a conversation's newest page is here: it can be drawn whole in its first frame. */
export function threadItemsLoaded(threadId: string): boolean {
  return entries.get(threadId)?.store.get().loaded === true;
}

/** Reads a conversation again, after its page could not be read. */
export function readThreadAgain(threadId: string): void {
  const entry = entries.get(threadId);
  if (entry === undefined) return;
  entry.store.set((state) => ({ ...state, loaded: false, error: null }));
  read(threadId, entry);
}

/**
 * The items as they are now, every text in full, without waiting for the next frame. Empty
 * when the conversation is not loaded.
 */
export function currentItems(threadId: string): readonly Item[] {
  const entry = entries.get(threadId);
  if (entry === undefined) return [];
  return applyItemOps(withLiveTexts(entry.store.get().items, entry.live), entry.queue);
}

/** The text of a conversation's items being written, for its timeline (see `live.ts`). */
export function liveTextsOf(threadId: string | null): LiveTexts | null {
  return threadId === null ? null : (entries.get(threadId)?.live ?? null);
}

/** Reads the page before the first loaded item. */
export function loadOlder(threadId: string): void {
  const entry = entries.get(threadId);
  if (entry === undefined) return;
  const state = entry.store.get();
  const first = state.items[0];
  if (!state.loaded || !state.hasOlder || state.loadingOlder || first === undefined) return;
  entry.store.set({ ...state, loadingOlder: true });
  const reading = entry.reading;
  host.call('sessions.items', { threadId, beforeSeq: first.seq, limit: page }).then(
    (read) => {
      if (entry.reading !== reading) return;
      entry.store.set((current) => {
        const known = new Set(current.items.map((item) => item.id));
        const older = read.items.filter((item) => !known.has(item.id));
        return {
          ...current,
          items: [...older, ...current.items],
          hasOlder: read.hasMore,
          loadingOlder: false,
        };
      });
    },
    (error: unknown) => {
      reportError('error', error);
      entry.store.set((current) => ({ ...current, loadingOlder: false }));
    },
  );
}
