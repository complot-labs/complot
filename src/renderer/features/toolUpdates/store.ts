/**
 * The coding tools' updates as the host finds them. Followed from the start with one event
 * subscription (no polling); the window tells the host when it is on screen, since a check
 * never runs for a hidden window. When the host finds updates the person was not told about,
 * one notice counts them and opens Settings › Accounts; it is never shown twice for the same
 * versions.
 */
import { EMPTY_TOOL_UPDATES, type ToolUpdatesState } from '../../../shared/toolUpdates';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { createStore, useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';
import { toast } from '../../ui/Toast';
import { openSettings } from '../settings/dialog-store';
import { toolUpdatesStrings } from './strings';

const store = createStore<ToolUpdatesState>(EMPTY_TOOL_UPDATES);
/** A development page holds fixtures: what the host says is not drawn over them. */
let frozen = false;
/** The notices raised by this window, by key: the host hears of each once. */
const told = new Set<string>();

/** One notice that counts the updates not told yet; true when it was raised now. */
function tell(state: ToolUpdatesState): boolean {
  const fresh = state.unannounced;
  if (fresh === null || told.has(fresh.key)) return false;
  told.add(fresh.key);
  const s = currentStrings(toolUpdatesStrings);
  toast({
    id: 'tool-updates',
    text: s.notice(fresh.count),
    action: { label: s.show, run: () => openSettings('accounts') },
  });
  return true;
}

function apply(state: ToolUpdatesState): void {
  if (frozen) return;
  store.set(state);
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

/** Runs the tool's own update command; the state says how it goes. */
export function updateTool(providerId: string): Promise<void> {
  return host.call('toolUpdates.update', { providerId }).then(apply);
}

/** Closes the terminal of a finished update. */
export function dismissUpdate(providerId: string): void {
  host
    .call('toolUpdates.dismiss', { providerId })
    .then(apply)
    .catch(() => undefined);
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
