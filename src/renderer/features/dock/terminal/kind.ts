import type { DockTab } from '../../../../shared/dock';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { currentStrings, useStrings } from '../../../lib/i18n';
import { lazyPart } from '../../../lib/parts';
import { confirm } from '../../../ui/ConfirmDialog';
import { isDesk, type PanelRequest, type PanelTabKind } from '../../code/workbench';
import type { DockKindExtra, Route, TabLook } from '../kinds';
import { dockStrings } from '../strings';
import {
  commandLabel,
  focusedSession,
  folderOf,
  isBusy,
  placeSession,
  readState,
  runningCommands,
  tabMark,
} from './lifecycle';
import {
  endedByPerson,
  getSessions,
  refreshSessions,
  sessionsListed,
  useSessions,
  watchSessions,
} from './sessions';
import { lostWords, terminalTabStrings } from './strings';

/**
 * The Terminal tab kind. Light on purpose: this loads with the app, the
 * terminal view (and its emulator) only when a terminal tab is first in front.
 * A tab holds one host session, or two when split; the sessions belong to the
 * thread and outlive the tab's body, the panel and the window.
 */

/**
 * A terminal tab in the strip. It is called what the menu that opened it calls it, whatever shell
 * runs in it; the shell, its folder and what runs there are its tooltip, known without its view.
 */
function useTerminalLook(tab: DockTab): TabLook {
  const fallback = useStrings(dockStrings).terminal;
  const { sessions } = useSessions();
  const state = readState(tab.state);
  const infos = state.sessions.flatMap((id) => sessions.get(id) ?? []);
  const front = sessions.get(focusedSession(state) ?? '') ?? infos[0];
  if (front === undefined) return { title: fallback, icon: 'terminal' };
  const running = isBusy(front) ? front : infos.find(isBusy);
  const place = `${front.title} · ${folderOf(front)}`;
  return {
    title: fallback,
    icon: 'terminal',
    mark: tabMark(infos, endedByPerson),
    tip: running === undefined ? place : `${place} — ${commandLabel(running)}`,
  };
}

/** A request that names a session goes to the tab that shows it; any other, to the terminal in front. */
function route(request: PanelRequest, tabs: readonly DockTab[]): Route | null {
  const sessionId = request.sessionId;
  if (typeof sessionId !== 'string' || sessionId === '') return null;
  return placeSession(sessionId, tabs);
}

/** Closing asks only when a command would be stopped, and names it. */
async function beforeClose(tab: DockTab): Promise<boolean> {
  const state = readState(tab.state);
  if (state.sessions.length === 0) return true;
  watchSessions();
  if (!sessionsListed()) await refreshSessions();
  const known = getSessions();
  const running = runningCommands(state.sessions.map((id) => known.get(id)));
  if (running.length === 0) return true;
  const s = currentStrings(terminalTabStrings);
  return confirm({
    title: s.closeTitle,
    body: lostWords(
      s,
      running.map((command) => command.label),
      running.every((command) => command.named),
    ),
    confirmLabel: s.close,
    danger: true,
  });
}

/** The tab is gone: its shells end with it, through the terminal domain. */
function afterClose(tab: DockTab): void {
  for (const id of readState(tab.state).sessions) {
    host.call('terminal.close', { id }).catch((error: unknown) => reportError('error', error));
  }
}

export const terminalKind: { seam: Omit<PanelTabKind, 'Component'>; extra: DockKindExtra } = {
  seam: {
    id: 'terminal',
    title: () => currentStrings(dockStrings).terminal,
    icon: 'terminal',
    order: 30,
    // Beside a project's terminals, a terminal is one of them.
    when: (context) => !isDesk(context),
  },
  extra: {
    multiple: true,
    Component: lazyPart(() => import('./TerminalTab')),
    useLook: useTerminalLook,
    route,
    beforeClose,
    afterClose,
    shortcut: 'dock.showTerminal',
  },
};
