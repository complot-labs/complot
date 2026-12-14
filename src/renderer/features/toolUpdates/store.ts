/**
 * The coding tools' updates as the host finds them. Followed from the start with one event
 * subscription (no polling); the window tells the host when it is on screen, since a check
 * never runs for a hidden window. When the host finds updates the person was not told about,
 * one notice counts them and offers to update them all (or opens Settings › Accounts when the
 * app can run none of them); it is never shown twice for the same versions. Updates the person
 * asked for while Accounts is not on screen end with one notice that says how they went.
 */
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
import { toolUpdatesStrings } from './strings';

const store = createStore<ToolUpdatesState>(EMPTY_TOOL_UPDATES);
/** A development page holds fixtures: what the host says is not drawn over them. */
let frozen = false;
/** The notices raised by this window, by key: the host hears of each once. */
const told = new Set<string>();

/** Updates this window asked for that have not been summed up yet, by tool. */
const asked = new Set<string>();

/** Settings › Accounts is on screen: its cards say how each update goes. */
function accountsShown(): boolean {
  const dialog = settingsDialog.get();
  return dialog.open && dialog.page === 'accounts';
}

/** The notice that counts the updates; asking for one, wherever, puts it away. */
const NOTICE = 'tool-updates';

/**
 * One notice that counts the updates not told yet; true when they were told now. Its action
 * updates every one the app can run; with none, it shows them. With Accounts on screen the
 * cards tell it, each with its Update: no notice repeats them.
 */
function tell(state: ToolUpdatesState): boolean {
  const fresh = state.unannounced;
  if (fresh === null || told.has(fresh.key)) return false;
  told.add(fresh.key);
  if (accountsShown()) return true;
  const s = currentStrings(toolUpdatesStrings);
  const runnable = state.tools.filter((tool) => tool.available && tool.updatable).length;
  toast({
    id: NOTICE,
    text: s.notice(fresh.count),
    action:
      runnable === 0
        ? { label: s.show, run: () => openSettings('accounts') }
        : { label: runnable === 1 ? s.update : s.updateAll, run: () => void updateAll() },
  });
  return true;
}

/**
 * Once every update this window asked for has ended: one notice that says how they went, with
 * Show, unless the cards were on screen to say it.
 */
function sumUp(state: ToolUpdatesState): void {
  if (asked.size === 0) return;
  const mine = state.tools.filter((tool) => asked.has(tool.providerId));
  if (mine.some(pending)) return;
  asked.clear();
  if (accountsShown()) return;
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
  toast({
    id: 'tool-updates-ended',
    tone: failed.length > 0 ? 'error' : 'ok',
    text,
    action: { label: s.show, run: () => openSettings('accounts') },
  });
}

function apply(state: ToolUpdatesState): void {
  if (frozen) return;
  store.set(state);
  sumUp(state);
  const key = state.unannounced?.key;
  if (key === undefined || !tell(state)) return;
  host.call('toolUpdates.announced', { key }).catch(() => {
    // Told again on the next state if the host did not hear it.
    told.delete(key);
  });
}

let started = false;

export function startToolUpdates(): () => void {
  if (started) return () => undefined;
  started = true;
  let visible = document.documentElement.dataset.window === 'visible';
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
      if (host.status === 'connected') report();
    }),
  ];
  if (host.status === 'connected') load();
  return () => {
    started = false;
    for (const off of offs) off();
  };
}

export function useToolUpdates(): ToolUpdatesState {
  return useStore(store);
}

/** Asks for the tool's update; it runs in the background and the state says how it goes. */
export function updateTool(providerId: string): Promise<void> {
  asked.add(providerId);
  dismissToast(NOTICE);
  return host.call('toolUpdates.update', { providerId }).then(apply);
}

/** Asks for every update the app can run; they run one after another. */
export async function updateAll(): Promise<void> {
  dismissToast(NOTICE);
  const state = await host.call('toolUpdates.updateAll');
  for (const tool of state.tools) if (pending(tool)) asked.add(tool.providerId);
  apply(state);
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
 * Leaving Accounts after an update was seen to end puts its line away: the version on the
 * card says it from then on.
 */
function followAccounts(): () => void {
  let shown = accountsShown();
  return settingsDialog.subscribe(() => {
    const now = accountsShown();
    // The cards say what the notice counted, each with its own Update.
    if (now && !shown) dismissToast(NOTICE);
    if (shown && !now && !frozen) {
      for (const tool of store.get().tools) {
        if (tool.phase === 'done') dismissUpdate(tool.providerId);
      }
    }
    shown = now;
  });
}

/**
 * For development pages and pictures: shows this state, and its notice, instead of the host's
 * until the window reloads.
 */
export function showToolUpdates(state: ToolUpdatesState): void {
  frozen = true;
  store.set(state);
  tell(state);
}
