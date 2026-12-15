/**
 * The coding tools' updates as the host finds them. Followed from the start with one event
 * subscription (no polling); the window tells the host when it is on screen, since a check
 * never runs for a hidden window.
 *
 * Each update shows as a row at the foot of the left column (`UpdateRows.tsx`), at every start
 * while it exists; its close glyph puts it away until the next start. While the column is out
 * of sight one notice counts the updates, and Show brings the column: the rows and the notice
 * are never on screen together. Updates the person asked for end with one notice that says how
 * they went, unless the rows or Settings › Accounts were there to say it.
 */
import { useMemo } from 'react';
import {
  EMPTY_TOOL_UPDATES,
  pending,
  type ToolUpdate,
  type ToolUpdatesState,
} from '../../../shared/toolUpdates';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { createStore, useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';
import { dismissToast, toast } from '../../ui/Toast';
import { openSettings, settingsDialog } from '../settings/dialog-store';
import { shell } from '../shell';
import { askedAgain, closeKey, doneKey, offered, rowsOf, type UpdateRow } from './rows';
import { toolUpdatesStrings } from './strings';

const store = createStore<ToolUpdatesState>(EMPTY_TOOL_UPDATES);

/** What this start of the app keeps about the rows; the next start begins empty. */
interface Kept {
  /** Rows put away with their close glyph (`closeKey`). */
  readonly closed: ReadonlySet<string>;
  /** Rows that said "Up to date" and left (`doneKey`). */
  readonly gone: ReadonlySet<string>;
}
const kept = createStore<Kept>({ closed: new Set(), gone: new Set() });

/** A development page holds fixtures: what the host says is not drawn over them. */
let frozen = false;
/** The updates the rows or the notice showed this start (`closeKey`): the notice counts once. */
const told = new Set<string>();
/** Updates this window asked for that have not been summed up yet, by tool. */
const asked = new Set<string>();
/** The left column, where the rows are, is in sight (the shell says, `setRowsInSight`). */
let inSight = false;
/** The window is on screen. */
let visible = false;
/** The clocks of the rows that say "Up to date", by `doneKey`. */
const leaving = new Map<string, ReturnType<typeof setTimeout>>();

/** How long a row says "Up to date" before it leaves. */
export const DONE_MS = 4000;

/** The notice that counts the updates; the rows in sight put it away. */
const NOTICE = 'tool-updates';

/** Settings › Accounts is on screen: its cards say how each update goes. */
function accountsShown(): boolean {
  const dialog = settingsDialog.get();
  return dialog.open && dialog.page === 'accounts';
}

function currentRows(): UpdateRow[] {
  const { closed, gone } = kept.get();
  return rowsOf(store.get(), closed, gone);
}

/**
 * One notice that counts the updates the rows offer, while the rows are out of sight; Show
 * brings the column. Raised once for the same updates in a start: the rows or the cards in
 * sight count as told, and put a notice on screen away.
 */
function tell(): void {
  const offers = offered(currentRows());
  if (offers.length === 0) {
    dismissToast(NOTICE);
    return;
  }
  const keys = offers.map(closeKey);
  const news = keys.some((key) => !told.has(key));
  for (const key of keys) told.add(key);
  if (inSight || accountsShown()) {
    dismissToast(NOTICE);
    return;
  }
  if (!news) return;
  const s = currentStrings(toolUpdatesStrings);
  toast({
    id: NOTICE,
    text: s.notice(offers.length),
    action: { label: s.show, run: () => shell.showSidebar() },
  });
}

/**
 * Once every update this window asked for has ended: one notice that says how they went, with
 * Show, unless the rows or the cards were on screen to say it. The rows that went well have
 * been told then, and leave.
 */
function sumUp(state: ToolUpdatesState): void {
  if (asked.size === 0) return;
  const mine = state.tools.filter((tool) => asked.has(tool.providerId));
  if (mine.some(pending)) return;
  asked.clear();
  if (inSight || accountsShown()) return;
  const done = mine.filter((tool) => tool.phase === 'done');
  const failed = mine.filter((tool) => tool.phase === 'failed');
  const s = currentStrings(toolUpdatesStrings);
  const one = (list: readonly ToolUpdate[]) => (list.length === 1 ? list[0] : undefined);
  let text: string;
  if (failed.length > 0) {
    const only = one(failed);
    text = only === undefined ? s.failedMany(failed.length) : s.failedOne(only.name);
  } else if (done.length > 0) {
    const only = one(done);
    text =
      only === undefined ? s.doneMany(done.length) : s.doneOne(only.name, only.updatedTo ?? '');
  } else return;
  for (const tool of done) leave(tool);
  toast({
    id: 'tool-updates-ended',
    tone: failed.length > 0 ? 'error' : 'ok',
    text,
    action: { label: s.show, run: () => openSettings('accounts') },
  });
}

/** A row that said "Up to date" leaves; the card keeps its line while Accounts is on screen. */
function leave(tool: ToolUpdate): void {
  const key = doneKey(tool);
  const timer = leaving.get(key);
  if (timer !== undefined) clearTimeout(timer);
  leaving.delete(key);
  kept.set((previous) => ({ ...previous, gone: new Set([...previous.gone, key]) }));
  if (!frozen && !accountsShown()) dismissUpdate(tool.providerId);
}

/**
 * A row that says "Up to date" stays about four seconds in sight, then leaves. Its clock runs
 * only while the row can be seen (the column in sight, the window on screen): one timer each,
 * started again from the whole span when the row is seen again.
 */
function followDone(): void {
  const { gone } = kept.get();
  const seen = inSight && visible;
  const done = store
    .get()
    .tools.filter((tool) => tool.phase === 'done' && !gone.has(doneKey(tool)));
  const keys = new Set(done.map(doneKey));
  for (const [key, timer] of leaving) {
    if (seen && keys.has(key)) continue;
    clearTimeout(timer);
    leaving.delete(key);
  }
  if (!seen) return;
  for (const tool of done) {
    const key = doneKey(tool);
    if (!leaving.has(key))
      leaving.set(
        key,
        setTimeout(() => leave(tool), DONE_MS),
      );
  }
}

function apply(state: ToolUpdatesState): void {
  if (frozen) return;
  store.set(state);
  sumUp(state);
  tell();
  followDone();
}

let started = false;

export function startToolUpdates(): () => void {
  if (started) return () => undefined;
  started = true;
  visible = document.documentElement.dataset.window === 'visible';
  const report = (): void => {
    host.call('toolUpdates.visible', { visible }).catch(() => undefined);
  };
  const load = (): void => {
    host
      .call('toolUpdates.state')
      .then(apply)
      .catch(() => undefined);
    report();
  };
  const offs = [
    followAccounts(),
    host.on('toolUpdates.changed', apply),
    host.onStatus((status) => {
      if (status === 'connected') load();
    }),
    onWindowVisibility((next) => {
      const now = next === 'visible';
      if (now === visible) return;
      visible = now;
      followDone();
      if (host.status === 'connected') report();
    }),
  ];
  if (host.status === 'connected') load();
  return () => {
    started = false;
    for (const off of offs) off();
    for (const timer of leaving.values()) clearTimeout(timer);
    leaving.clear();
  };
}

export function useToolUpdates(): ToolUpdatesState {
  return useStore(store);
}

/** The rows at the foot of the left column, as this start shows them. */
export function useUpdateRows(): UpdateRow[] {
  const state = useStore(store);
  const { closed, gone } = useStore(kept);
  return useMemo(() => rowsOf(state, closed, gone), [state, closed, gone]);
}

/**
 * The shell says whether the left column is in sight: while it is, the rows say what the
 * notice would, and a row that says "Up to date" counts its seconds.
 */
export function setRowsInSight(next: boolean): void {
  if (inSight === next) return;
  inSight = next;
  tell();
  followDone();
}

/** Puts a row away until the next start; Accounts still offers its update. */
export function closeRow(row: Pick<UpdateRow, 'providerId' | 'latest'>): void {
  const key = closeKey(row);
  kept.set((previous) => ({ ...previous, closed: new Set([...previous.closed, key]) }));
  tell();
}

/** Asks for the tool's update; it runs in the background and the state says how it goes. */
export function updateTool(providerId: string): Promise<void> {
  asked.add(providerId);
  kept.set((previous) => ({ ...previous, gone: askedAgain(previous.gone, providerId) }));
  dismissToast(NOTICE);
  return host.call('toolUpdates.update', { providerId }).then(apply);
}

/** Asks for the move to the tool's newer major, which the person confirmed on its card. */
export function updateMajor(providerId: string): Promise<void> {
  asked.add(providerId);
  kept.set((previous) => ({ ...previous, gone: askedAgain(previous.gone, providerId) }));
  dismissToast(NOTICE);
  return host.call('toolUpdates.updateMajor', { providerId }).then(apply);
}

/** Asks for these updates at once: they run together, none waits for another. */
export async function updateEach(providerIds: readonly string[]): Promise<void> {
  await Promise.all(providerIds.map((providerId) => updateTool(providerId).catch(() => undefined)));
}

/** Takes back an update that has not started. */
export function cancelUpdate(providerId: string): void {
  host
    .call('toolUpdates.cancel', { providerId })
    .then(apply)
    .catch(() => undefined);
}

/** Forgets what came of a finished update. */
export function dismissUpdate(providerId: string): void {
  host
    .call('toolUpdates.dismiss', { providerId })
    .then(apply)
    .catch(() => undefined);
}

/** What the tool's last update printed. */
export function updateOutput(providerId: string): Promise<string> {
  return host.call('toolUpdates.output', { providerId });
}

/**
 * Accounts on screen says what the notice counted, each card with its own Update. Leaving it
 * after an update was seen to end puts its line away: the version on the card says it from
 * then on.
 */
function followAccounts(): () => void {
  let shown = accountsShown();
  return settingsDialog.subscribe(() => {
    const now = accountsShown();
    if (now === shown) return;
    shown = now;
    if (!now && !frozen) {
      for (const tool of store.get().tools) {
        if (tool.phase === 'done') dismissUpdate(tool.providerId);
      }
    }
    tell();
  });
}

/**
 * For development pages and pictures: shows this state, its rows and its notice, instead of
 * the host's until the window reloads.
 */
export function showToolUpdates(state: ToolUpdatesState): void {
  frozen = true;
  store.set(state);
  tell();
}
