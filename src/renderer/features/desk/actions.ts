/**
 * What the person can do in the Terminals view: open, wake, name, close and bring back
 * terminals, go to one, and take its conversation to Chat and back. Callable from anywhere (the
 * sidebar, a head's menu, the palette, a key, a notification).
 */
import {
  DESK_ALL,
  type DeskLayout,
  type DeskTerminal,
  type DeskToolId,
  deskPanelId,
} from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { bridge } from '../../lib/bridge';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../lib/settings';
import { createStore, useStore } from '../../lib/store';
import { confirm } from '../../ui/ConfirmDialog';
import { copyText } from '../../ui/CopyButton';
import { toast } from '../../ui/Toast';
import { addProjectAt, explain, openThread, report, revealFolder } from '../code/actions';
import { orderedProjects } from '../code/derive';
import { codeData, useCodeData } from '../code/state';
import { openView } from '../code/views';
import type { ThreadContext } from '../code/workbench';
import { shell } from '../shell';
import { forgetTerminal } from '../terminal/kept';
import { focusLeaf, focusOf, type PutWhere } from './grid/model';
import { hiddenIn } from './model';
import {
  type Ask,
  changeBlank,
  changeLayout,
  type DeskData,
  deskData,
  dismiss,
  dropLeaf,
  idOf,
  leafOf,
  loadLayout,
  makeBlank,
  projectOfLeaf,
  putTerminal,
  resolvePlace,
  setHidden,
  showTerminal,
  stand,
  useDeskData,
} from './state';
import { deskStrings } from './strings';

const words = () => currentStrings(deskStrings);

// ------------------------------------------------------------------ where the person is

/** Whose terminals are on screen now; null: there is no project. */
export function placeNow(): string | null {
  return resolvePlace(
    getSetting('code.deskPlace'),
    orderedProjects(codeData.get().projects),
    deskData.get(),
  );
}

/** The same, followed. */
export function useDeskPlace(): string | null {
  const chosen = useSetting('code.deskPlace');
  const { projects } = useCodeData();
  const data = useDeskData();
  return resolvePlace(chosen, orderedProjects(projects), data);
}

const layoutNow = (place: string | null): DeskLayout | undefined =>
  place === null ? undefined : deskData.get().layouts.get(place);

/** The project one is in: of the terminal with the keys, else the one whose screen it is. */
export function projectOnScreen(
  data: DeskData,
  place: string | null,
  layout: DeskLayout | undefined,
  tabProject: (leaf: string) => string | null = () => null,
): string | null {
  const leaf = layout === undefined ? null : focusOf(layout);
  const own = projectOfLeaf(data, leaf) ?? (leaf === null ? null : tabProject(leaf));
  if (own !== null) return own;
  if (place !== null && place !== DESK_ALL) return place;
  return orderedProjects(codeData.get().projects).find((project) => project.exists)?.id ?? null;
}

/** The terminal with the keys, on the screen of now. */
export function terminalWithKeys(): DeskTerminal | null {
  const layout = layoutNow(placeNow());
  const leaf = layout === undefined ? null : focusOf(layout);
  return leaf === null ? null : (deskData.get().terminals.get(idOf(leaf)) ?? null);
}

/**
 * What a project's side panel is about: the folder of the terminal with the keys when it works in
 * a copy of its own, else the project's.
 */
export function panelContext(
  project: Project | undefined,
  terminal: DeskTerminal | null,
): ThreadContext | null {
  if (project === undefined) return null;
  const copy = terminal !== null && terminal.branch !== null && terminal.projectId === project.id;
  return {
    threadId: deskPanelId(project.id),
    cwd: copy ? terminal.cwd : project.path,
    projectId: project.id,
    repository: project.git.isRepository,
  };
}

// ------------------------------------------------------------------ going somewhere

/**
 * Asked for again where one already is, nothing on the screen changes to bring the keyboard
 * along: what was written next went to the list it was pressed in.
 */
function keysToPlace(): void {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    // A name being written keeps it.
    if (active?.closest('.desk-pane') != null || active?.matches('input, textarea') === true)
      return;
    document
      .querySelector('.desk-pane[data-active] > .desk-body')
      ?.querySelector<HTMLElement>('.xterm-helper-textarea, [data-desk-keys]')
      ?.focus({ preventScroll: true });
  });
}

/** Shows a project's terminals, or all of them; with an id, that one, with the keys. */
export function goTo(place: string, id?: string): void {
  if (getSetting('code.deskPlace') !== place) void setSetting('code.deskPlace', place);
  shell.closeSidebarSheet();
  if (id === undefined) return;
  void loadLayout(place).then(() => {
    // One that is hidden is shown by going to it.
    if (deskData.get().terminals.get(id)?.hidden === true) setHidden(id, false).catch(report);
    changeLayout(place, (layout) => {
      const leaf = leafOf(layout, id);
      return leaf === null ? layout : focusLeaf(layout, leaf);
    });
    keysToPlace();
  });
}

/** A terminal from outside the view (a notification, the palette): on the screen it is on already, else its project's. */
export function openTerminal(id: string): void {
  openView('terminals');
  const terminal = deskData.get().terminals.get(id);
  if (terminal === undefined) return;
  goTo(placeNow() === DESK_ALL ? DESK_ALL : terminal.projectId, id);
}

// ------------------------------------------------------------------ hiding

/** Off the screen: it goes on as it is, and its row in the sidebar brings it back. */
export function hide(id: string): void {
  setHidden(id, true).catch(report);
}

/** A hidden one back on the screen one is on, where it stood, with the keys. */
export function showHidden(id: string): void {
  const terminal = deskData.get().terminals.get(id);
  if (terminal !== undefined) {
    goTo(placeNow() === DESK_ALL ? DESK_ALL : terminal.projectId, id);
  }
}

/** Every hidden one of a project, or of all of them, where each stood; the last one hidden has the keys. */
export function showAll(place: string): void {
  void loadLayout(place).then(() => {
    const { spots, terminals } = deskData.get();
    const hidden = hiddenIn(terminals.values(), place).map((terminal) => terminal.id);
    const last = idOf((spots.get(place) ?? []).at(-1)?.leaf ?? hidden.at(-1) ?? '');
    for (const id of hidden) setHidden(id, false).catch(report);
    if (last !== '') goTo(place, last);
  });
}

// ------------------------------------------------------------------ opening

/**
 * An empty place among the terminals, to choose from; the empty screen is one already. One that
 * waits to be chosen in is used before another is made.
 */
export function newTerminal(
  asked: { readonly projectId?: string; readonly where?: PutWhere } = {},
): void {
  openView('terminals');
  shell.closeSidebarSheet();
  const from = placeNow();
  if (from === null) return;
  const place = asked.projectId ?? from;
  if (place !== from) void setSetting('code.deskPlace', place);
  void loadLayout(place).then(() => {
    const data = deskData.get();
    const layout = data.layouts.get(place);
    if (layout === undefined) return;
    // The empty screen asks already; the one with everything hidden does not.
    if (layout.pages.length === 0 && hiddenIn(data.terminals.values(), place).length === 0) return;
    const near = projectOfLeaf(data, asked.where?.beside?.leaf ?? focusOf(layout));
    const projectId = asked.projectId ?? near ?? (place === DESK_ALL ? null : place);
    if (projectId === null) return;
    for (const [leaf, blank] of data.blanks) {
      if (blank.ask !== null || leafOf(layout, leaf) === null) continue;
      changeBlank(leaf, { projectId });
      stand(place, leaf, asked.where);
      return;
    }
    stand(place, makeBlank(projectId), asked.where);
  });
}

/**
 * Opens what was chosen on a screen, in a place of its own: the place is there at once, and the
 * terminal starts in it with the size it has (`launch`).
 */
export async function openHere(projectId: string, ask: Ask, where?: PutWhere): Promise<void> {
  openView('terminals');
  const from = placeNow();
  const place = from === DESK_ALL ? DESK_ALL : projectId;
  if (place !== from) void setSetting('code.deskPlace', place);
  await loadLayout(place);
  stand(place, makeBlank(projectId, ask), where);
}

/** What was chosen in an empty place: it becomes that, where it stands. */
export function chooseIn(
  leaf: string,
  tool: DeskToolId | null,
  chosen: { readonly projectId: string; readonly worktree: boolean },
): void {
  changeBlank(leaf, {
    projectId: chosen.projectId,
    ask: { kind: 'open', tool, worktree: chosen.worktree },
    failed: null,
  });
}

/** A conversation that goes on in an empty place, where it stands. */
export function resumeIn(leaf: string, ask: Ask): void {
  changeBlank(leaf, { ask, failed: null });
}

/** The system's folder dialog, then the project, whose screen it shows. */
export async function addDeskProject(): Promise<Project | undefined> {
  const path = await bridge.files.pickFolder();
  if (path === null) return undefined;
  const project = await addProjectAt(path);
  if (project !== undefined) goTo(project.id);
  return project;
}

// ------------------------------------------------------------------ waking

const waking = new Set<string>();

/** Starts one again that is asleep, with the size it will be drawn in. */
export async function wake(
  id: string,
  size: { readonly cols: number; readonly rows: number } | null,
): Promise<void> {
  const before = deskData.get().terminals.get(id);
  if (before === undefined || waking.has(id)) return;
  waking.add(id);
  showTerminal(id, { state: 'starting' });
  try {
    putTerminal(await host.call('desk.wake', { id, ...size }));
  } catch (error) {
    showTerminal(id, { state: before.state });
    report(error);
  } finally {
    waking.delete(id);
  }
}

// ------------------------------------------------------------------ naming

export async function rename(id: string, title: string): Promise<void> {
  const before = deskData.get().terminals.get(id);
  if (before === undefined) return;
  const next = title.trim();
  if (next !== '') showTerminal(id, { title: next });
  try {
    putTerminal(await host.call('desk.rename', { id, title: next }));
  } catch (error) {
    showTerminal(id, { title: before.title });
    report(error);
  }
}

export function copyPath(path: string): void {
  void copyText(path).then((copied) => {
    if (copied) toast(words().copied);
  });
}

// ------------------------------------------------------------------ closing

export const addressOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** What closing it would stop; null: nothing, and it closes at once. */
export function lostWith(terminal: DeskTerminal): string | null {
  const s = words();
  if (terminal.state === 'working' || terminal.state === 'needs') return s.closeWorking;
  return terminal.serves === null ? null : s.closeServing(addressOf(terminal.serves.url));
}

/** Closes what stands in a place: an empty one at once, a terminal that works after a yes. */
export async function closeLeaf(leaf: string): Promise<void> {
  const id = idOf(leaf);
  const terminal = deskData.get().terminals.get(id);
  if (terminal === undefined) {
    dropLeaf(leaf);
    return;
  }
  const s = words();
  const lost = lostWith(terminal);
  if (lost !== null) {
    const sure = await confirm({
      title: s.closeTitle(terminal.title),
      body: lost,
      confirmLabel: s.close,
      danger: true,
    });
    if (!sure) return;
  }
  const { ended } = deskData.get();
  const sessions = [terminal.terminalId, ended.get(id) ?? null];
  // Off the screen now; the host ends what runs in it behind.
  const putBack = dismiss(id);
  const closing = host.call('desk.close', { id });
  if (terminal.resumes) {
    toast({
      id: `desk.closed:${id}`,
      about: terminal.title,
      text: s.closed,
      action: {
        label: s.undo,
        run: () => {
          // It comes back once it is gone, where it stood.
          void closing.then(
            () => {
              const back = makeBlank(terminal.projectId, { kind: 'reopen', terminal });
              putBack();
              openView('terminals');
              const place = placeNow() === DESK_ALL ? DESK_ALL : terminal.projectId;
              if (place !== placeNow()) void setSetting('code.deskPlace', place);
              void loadLayout(place).then(() => stand(place, back));
            },
            () => undefined,
          );
        },
      },
    });
  }
  try {
    const { kept } = await closing;
    for (const session of sessions) if (session !== null) forgetTerminal(session);
    if (kept !== null) {
      toast({
        about: terminal.title,
        text: s.copyStays,
        action: { label: s.showFolder, run: () => revealFolder(kept) },
      });
    }
  } catch (error) {
    putBack();
    putTerminal(terminal);
    report(error);
  }
}

// ------------------------------------------------------------------ chat and back

const movingStore = createStore<ReadonlySet<string>>(new Set());
const moving = {
  has: (id: string): boolean => movingStore.get().has(id),
  add: (id: string): void => movingStore.set((before) => new Set(before).add(id)),
  delete: (id: string): void =>
    movingStore.set((before) => new Set([...before].filter((one) => one !== id))),
};

/** Its conversation is on its way from a terminal to a chat. */
export function useMoving(id: string): boolean {
  return useStore(movingStore).has(id);
}

/** A thread the host has just made is told of a moment after the answer that names it. */
function threadIsHere(threadId: string): Promise<void> {
  return new Promise((done) => {
    const look = (): void => {
      if (!codeData.get().threads.has(threadId)) return;
      clearTimeout(limit);
      off();
      done();
    };
    const off = codeData.subscribe(look);
    const limit = setTimeout(() => {
      off();
      done();
    }, 3000);
    look();
  });
}

/** Its conversation goes on as a chat thread; the terminal ends. */
export async function toChat(id: string): Promise<void> {
  if (moving.has(id)) return;
  moving.add(id);
  try {
    const { threadId } = await host.call('desk.toChat', { id });
    await threadIsHere(threadId);
    openThread(threadId);
  } catch (error) {
    report(error);
  } finally {
    moving.delete(id);
  }
}

/** A thread's conversation goes on in a terminal of its project. */
export async function fromChat(threadId: string): Promise<void> {
  if (moving.has(threadId)) return;
  moving.add(threadId);
  try {
    const terminal = await host.call('desk.fromChat', { threadId });
    putTerminal(terminal);
    openTerminal(terminal.id);
  } catch (error) {
    report(error);
  } finally {
    moving.delete(threadId);
  }
}

export { explain, report };
