/**
 * What the keys of the Terminals view do, and its entries in the command palette. Loaded with
 * Code, whichever of its views is on screen: both are a key away from the other.
 */
import { DESK_ALL, type DeskTerminal } from '../../../shared/desk';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting } from '../../lib/settings';
import { rank } from '../../ui/palette-match';
import { commandPalette, type PaletteCommand } from '../../ui/palette-store';
import { orderedProjects } from '../code/derive';
import { codeData } from '../code/state';
import { openView, switchView } from '../code/views';
import { currentPlace, shell } from '../shell';
import { shellState } from '../shell/state';
import {
  goTo,
  hide,
  newTerminal,
  openHere,
  openTerminal,
  placeNow,
  projectOnScreen,
  showAll,
  showHidden,
  terminalWithKeys,
} from './actions';
import { canEvenOut, evenOut } from './grid/model';
import { hiddenIn } from './model';
import { programOf } from './programs';
import { deskSearching } from './searching';
import { type DeskKey, setDeskKeyHandler } from './shortcuts';
import { changeLayout, deskData, idOf } from './state';
import { deskStrings } from './strings';

const here = (): boolean => currentPlace() === 'terminals';

/** The terminal the keys are in, drawn and running. */
function programHere() {
  const terminal = here() ? terminalWithKeys() : null;
  const program = terminal === null ? null : programOf(terminal.id);
  return terminal === null || program === null ? null : { terminal, program };
}

function search(): void {
  // The search field lives in the sidebar: it comes on screen first.
  const { narrow, sheetOpen } = shellState.get();
  if (narrow ? !sheetOpen : getSetting('workspace.sidebarCollapsed')) shell.toggleSidebar();
  deskSearching.set(true);
}

function clear(): void {
  const now = programHere();
  if (now === null) return;
  now.program.view.clear();
  now.program.view.focus();
  // The session forgets the lines too, so they do not come back when it is drawn anew.
  const { terminalId } = now.terminal;
  if (terminalId !== null) {
    void host.call('terminal.clear', { id: terminalId }).catch(() => undefined);
  }
}

/**
 * What the key of hiding is about: the terminal whose row in the sidebar has the keys, else the
 * one with them on the screen, else, with nothing left on it, the one hidden last.
 */
function toHide(): DeskTerminal | null {
  const { terminals, spots, layouts } = deskData.get();
  const row = document.activeElement?.closest<HTMLElement>('.desk-row[data-terminal]');
  const pressed = terminals.get(row?.dataset.terminal ?? '');
  if (pressed !== undefined) return pressed;
  if (inPanel()) return null;
  const place = placeNow();
  if (place !== null && layouts.get(place)?.pages.length === 0) {
    const last = spots.get(place)?.at(-1);
    return terminals.get(last === undefined ? '' : idOf(last.leaf)) ?? null;
  }
  return terminalWithKeys();
}

function hideOrShow(): void {
  const terminal = toHide();
  if (terminal === null) return;
  if (terminal.hidden === true) showHidden(terminal.id);
  else hide(terminal.id);
}

const inPanel = (): boolean => document.activeElement?.closest('[data-dock-panel]') != null;

setDeskKeyHandler(
  (key: DeskKey) => {
    if (key === 'view') switchView();
    else if (key === 'newTerminal') newTerminal();
    else if (key === 'all') {
      if (deskData.get().terminals.size > 0) goTo(DESK_ALL);
    } else if (key === 'search') search();
    else if (key === 'find') programHere()?.program.find();
    else if (key === 'hide') hideOrShow();
    else clear();
  },
  (key) => {
    // The tabs of the side panel find and clear in what they show.
    if (key === 'find') return !inPanel() && programHere() !== null;
    // A tool draws its own screen: emptied from outside it would be left half drawn.
    if (key === 'clear') return !inPanel() && programHere()?.terminal.tool === null;
    if (key === 'hide') return here() && toHide() !== null;
    return true;
  },
);

const group = (language: 'en' | 'es'): string => deskStrings[language].group;

commandPalette.register(
  {
    id: 'desk.showTerminals',
    title: (language) => deskStrings[language].showTerminals,
    group,
    icon: 'square-terminal',
    shortcut: 'desk.view',
    keywords: ['view', 'vista'],
    when: () => !here(),
    run: () => openView('terminals'),
  },
  {
    id: 'desk.showChat',
    title: (language) => deskStrings[language].showChat,
    group,
    icon: 'message-square',
    shortcut: 'desk.view',
    keywords: ['view', 'vista', 'threads', 'hilos'],
    when: here,
    run: () => openView('chat'),
  },
  {
    id: 'desk.newTerminal',
    title: (language) => deskStrings[language].newTerminal,
    group,
    icon: 'plus',
    shortcut: 'desk.newTerminal',
    when: () => placeNow() !== null,
    run: () => newTerminal(),
  },
  {
    id: 'desk.all',
    title: (language) => deskStrings[language].allTerminals,
    group,
    icon: 'layout-grid',
    shortcut: 'desk.all',
    when: () => deskData.get().terminals.size > 1,
    run: () => {
      openView('terminals');
      goTo(DESK_ALL);
    },
  },
  {
    id: 'desk.hide',
    title: (language) => deskStrings[language].hideTerminal,
    group,
    icon: 'eye-off',
    shortcut: 'desk.hide',
    when: () => here() && terminalWithKeys() !== null,
    run: () => {
      const terminal = terminalWithKeys();
      if (terminal !== null) hide(terminal.id);
    },
  },
  {
    id: 'desk.showAll',
    title: (language) => deskStrings[language].showAllHidden,
    group,
    icon: 'eye',
    when: () => {
      const place = here() ? placeNow() : null;
      return place !== null && hiddenIn(deskData.get().terminals.values(), place).length > 1;
    },
    run: () => {
      const place = placeNow();
      if (place !== null) showAll(place);
    },
  },
  {
    id: 'desk.evenOut',
    title: (language) => deskStrings[language].evenOut,
    group,
    icon: 'layout-grid',
    when: () => {
      const place = here() ? placeNow() : null;
      const layout = place === null ? undefined : deskData.get().layouts.get(place);
      return layout !== undefined && canEvenOut(layout);
    },
    run: () => {
      const place = placeNow();
      if (place !== null) changeLayout(place, (layout) => evenOut(layout));
    },
  },
  {
    id: 'desk.find',
    title: (language) => deskStrings[language].find,
    group,
    icon: 'search',
    shortcut: 'desk.find',
    when: () => programHere() !== null,
    run: () => programHere()?.program.find(),
  },
);

/** Each tool in the project one is in, and a new terminal in each of the others. */
function liveCommands(): PaletteCommand[] {
  const s = currentStrings(deskStrings);
  const data = deskData.get();
  const projects = orderedProjects(codeData.get().projects).filter((project) => project.exists);
  const place = placeNow();
  const layout = place === null ? undefined : data.layouts.get(place);
  const own = projectOnScreen(data, place, layout);
  const project = projects.find((one) => one.id === own);
  const commands: PaletteCommand[] = [];
  if (project !== undefined) {
    for (const tool of data.tools) {
      if (!tool.installed) continue;
      commands.push({
        id: `desk.open.${tool.id}`,
        title: s.openIn(tool.name, project.name),
        group: s.group,
        icon: 'square-terminal',
        typed: true,
        keywords: ['terminal', 'open', 'abrir'],
        run: () => void openHere(project.id, { kind: 'open', tool: tool.id, worktree: false }),
      });
    }
  }
  for (const one of projects) {
    commands.push({
      id: `desk.newTerminalIn.${one.id}`,
      title: s.newTerminalIn(one.name),
      group: s.group,
      icon: 'square-terminal',
      typed: true,
      run: () => newTerminal({ projectId: one.id }),
    });
  }
  return commands;
}

const WAITING_SHOWN = 5;
const FOUND_SHOWN = 8;

function toOpen(terminal: DeskTerminal, waits: boolean, words: string): PaletteCommand {
  const project = codeData.get().projects.find((one) => one.id === terminal.projectId);
  return {
    id: `terminal:${terminal.id}`,
    title: terminal.title,
    group: words,
    ...(waits
      ? { mark: 'needs' as const }
      : { icon: terminal.hidden === true ? ('eye-off' as const) : ('square-terminal' as const) }),
    ...(project === undefined ? {} : { note: project.name }),
    run: () => openTerminal(terminal.id),
  };
}

// Before a word is typed: the terminals that wait for the person. Typed: every one, by its name.
commandPalette.addSource({
  id: 'desk.terminals',
  placement: 'before',
  find: (query, language) =>
    rank(
      [...deskData.get().terminals.values()].map((terminal) => ({
        terminal,
        title: terminal.title,
        keywords: ['terminal'],
      })),
      query,
    )
      .slice(0, FOUND_SHOWN)
      .map(({ terminal }) =>
        toOpen(terminal, terminal.state === 'needs', deskStrings[language].group),
      ),
  start: (language) =>
    [...deskData.get().terminals.values()]
      .filter((terminal) => terminal.state === 'needs')
      .slice(0, WAITING_SHOWN)
      .map((terminal) => toOpen(terminal, true, deskStrings[language].needsYou)),
});

let takeBack: (() => void) | null = null;
let wasOpen = false;

commandPalette.store.subscribe(() => {
  const open = commandPalette.isOpen();
  if (open === wasOpen) return;
  wasOpen = open;
  takeBack?.();
  takeBack = open ? commandPalette.register(...liveCommands()) : null;
});
