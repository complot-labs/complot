/**
 * The phones among a project's terminals: one place each, three at most. What each one is (its
 * model, how it is held, its page) is a tab of the project's own panel, one the panel never shows;
 * where it stands is a leaf `phone:<projectId>/<tabId>` of the screens, the project's and that of
 * all of them, as a terminal's is. A closed one is remembered, so they come back as they were.
 */
import {
  DESK_ALL,
  DESK_LIMITS,
  type DeskLayout,
  type DeskServes,
  type DeskTerminal,
  deskPanelId,
  PHONE_TAB,
  phoneLeaf,
} from '../../../shared/desk';
import {
  DEFAULT_PHONE,
  frameOf,
  MOST_DRAWN,
  type Orientation,
  PHONES,
  phoneById,
  secondPhone,
} from '../../../shared/device';
import type { DockLayout, DockTab } from '../../../shared/dock';
import { type ExpoProject, START_COMMAND } from '../../../shared/expo';
import type { Project } from '../../../shared/projects';
import { host } from '../../lib/host';
import { getSetting } from '../../lib/settings';
import { createStore } from '../../lib/store';
import { codeData } from '../code/state';
import { openView } from '../code/views';
import type { ThreadContext } from '../code/workbench';
import { rememberTab } from '../dock/actions';
import { projectContext, showServed } from '../dock/desk';
import { closedIn, detect, isClosedIn, openIn } from '../dock/device/projects';
import { awaitServer } from '../dock/device/server';
import { closePage, phonesOf, readDeviceState, readPhone } from '../dock/device/sources';
import { tabLeaf } from '../dock/door';
import {
  changeLayout as changePanel,
  getLayout as getPanel,
  loadLayout as loadPanel,
} from '../dock/store';
import { goTo, openHere, panelContext, placeNow } from './actions';
import {
  allLeaves,
  focusLeaf,
  focusOf,
  holds,
  pageOf,
  putLeaf,
  replaceLeaf,
  takeLeaf,
} from './grid/model';
import { type DeskRoom, gridRoom, type PhoneShape } from './grid/room';
import { changeLayout, deskData, leafOf, loadLayout } from './state';

/** Closed one after another, they are the ones the project had. */
const TOGETHER_MS = 120_000;

// ------------------------------------------------------------------ what they are

/** The room a phone's place is shaped after: the phone, border and all, as it is held. */
export function shapeOf(model: string, orientation: Orientation): PhoneShape {
  const phone = phoneById(model);
  const { width, height } = frameOf(phone, orientation);
  return { w: width + 2 * phone.bezel, h: height + 2 * phone.bezel, most: MOST_DRAWN };
}

const phoneTabs = (panel: DockLayout | undefined): readonly DockTab[] =>
  panel?.tabs.filter((tab) => tab.kind === PHONE_TAB) ?? [];

/** The phones of a project that stand among its terminals. */
export const standingPhones = (panel: DockLayout | undefined): readonly DockTab[] =>
  phoneTabs(panel).filter((tab) => tab.out === true);

/** The ones to bring back when none stands: closed together, as the last thing done to them. */
export function phonesBefore(panel: DockLayout | undefined): readonly DockTab[] {
  const closed = phoneTabs(panel).filter((tab) => tab.out !== true);
  const last = Math.max(0, ...closed.map((tab) => readPhone(tab.state).closedAt ?? 0));
  return closed
    .filter((tab) => (readPhone(tab.state).closedAt ?? 0) >= last - TOGETHER_MS)
    .slice(0, DESK_LIMITS.phones);
}

/** The phone one more starts as: one that is not there, of the family there are fewer of. */
export function nextPhone(models: readonly string[]): string {
  const count = (platform: string): number =>
    models.filter((id) => phoneById(id).platform === platform).length;
  const wanted = count('ios') > count('android') ? 'android' : 'ios';
  const left = PHONES.filter((phone) => !models.includes(phone.id));
  return (left.find((phone) => phone.platform === wanted) ?? left[0])?.id ?? DEFAULT_PHONE;
}

/** The phones as they are drawn now, by their leaf; one that is not drawn is not there. */
export const drawnPhones = createStore<
  ReadonlyMap<string, { readonly model: string; readonly orientation: Orientation }>
>(new Map());

export function phoneDrawn(leaf: string, model: string, orientation: Orientation): void {
  const known = drawnPhones.get().get(leaf);
  if (known?.model === model && known.orientation === orientation) return;
  drawnPhones.set((map) => new Map(map).set(leaf, { model, orientation }));
}

export function phoneGone(leaf: string): void {
  if (!drawnPhones.get().has(leaf)) return;
  drawnPhones.set((map) => new Map([...map].filter(([id]) => id !== leaf)));
}

const projectOf = (projectId: string): Project | undefined =>
  codeData.get().projects.find((project) => project.id === projectId);

/** What a phone is about: its project's panel, in the folder whose app it shows. */
export function phoneContext(project: Project, tab: DockTab): ThreadContext {
  const { cwd } = readPhone(tab.state);
  const own = projectContext(project);
  return cwd === null ? own : { ...own, cwd };
}

// ------------------------------------------------------------------ where they stand

/**
 * Puts phones on a screen: with the ones of theirs that stand there, else beside the terminal
 * they are of; all on that page while what is on it can still be read, else on a page of their
 * own. The keys and the page on screen stay as they are, unless the first one is to have them.
 */
export function putPhones(
  layout: DeskLayout,
  phones: readonly string[],
  near: string | null,
  keys: string | null,
  room: DeskRoom,
): DeskLayout {
  const missing = phones.filter((leaf) => pageOf(layout, leaf) < 0);
  let next = layout;
  if (missing.length > 0) {
    const beside = phones.find((leaf) => !missing.includes(leaf)) ?? near;
    const found = beside === null ? -1 : pageOf(layout, beside);
    let page = found < 0 ? layout.at : found;
    if (!holds(layout.pages[page], missing, room)) page = layout.pages.length;
    const had = focusOf(layout);
    for (const leaf of missing) next = putLeaf(next, leaf, { page, stay: true }, room);
    if (had !== null) next = focusLeaf(next, had);
  }
  return keys === null ? next : focusLeaf(next, keys);
}

const roomFor = (projectId: string, tabs: readonly DockTab[]): DeskRoom => {
  const room = gridRoom.get();
  const shapes = new Map(room.shapes);
  for (const tab of tabs) {
    const { model, orientation } = readPhone(tab.state);
    shapes.set(phoneLeaf(projectId, tab.id), shapeOf(model, orientation));
  }
  return { ...room, shapes };
};

/** Stands these on the project's screen and on that of all; `keys`: the one that gets the keys. */
async function stand(
  projectId: string,
  tabs: readonly DockTab[],
  near: string | null,
  keys: string | null,
): Promise<void> {
  const leaves = tabs.map((tab) => phoneLeaf(projectId, tab.id));
  const room = roomFor(projectId, tabs);
  const here = placeNow() === DESK_ALL ? DESK_ALL : projectId;
  await Promise.all([loadLayout(projectId), loadLayout(DESK_ALL)]);
  for (const place of [projectId, DESK_ALL]) {
    changeLayout(place, (layout) =>
      putPhones(
        layout,
        leaves,
        near === null ? null : leafOf(layout, near),
        place === here ? keys : null,
        room,
      ),
    );
  }
  if (keys === null) return;
  openView('terminals');
  if (here !== placeNow()) goTo(here);
}

// ------------------------------------------------------------------ opening

const opening = new Map<string, Promise<void>>();

/**
 * The phones of a project, as it last had them; the first time, the ones its Device tab draws, or
 * an iPhone and an Android phone. With them there it goes to them. `asked`: the person pressed for
 * them; by themselves they take neither the keys nor the page on screen.
 */
export function openPhones(
  project: Project,
  cwd: string,
  asked: boolean,
  near: string | null = null,
): Promise<void> {
  const run = async (): Promise<void> => {
    const panelId = deskPanelId(project.id);
    await loadPanel(panelId);
    const folder = cwd === project.path ? undefined : cwd;
    let tabs = standingPhones(getPanel(panelId));
    if (tabs.length === 0) {
      tabs = phonesBefore(getPanel(panelId));
      if (tabs.length === 0) {
        const pair = await host.call('device.phones', { project: project.id }).catch(() => null);
        const first = pair?.[0] ?? DEFAULT_PHONE;
        tabs = [first, pair?.[1] ?? secondPhone(first)].map((model, at) => ({
          id: `phone-${at + 1}`,
          kind: PHONE_TAB,
          state: { model },
        }));
      }
      const ids = tabs.map((tab) => tab.id);
      const back = tabs.map((tab): DockTab => {
        const { closedAt: _, cwd: __, ...state } = tab.state;
        return {
          ...tab,
          state: folder === undefined ? state : { ...state, cwd: folder },
          out: true,
        };
      });
      tabs = back;
      changePanel(panelId, (panel) => ({
        ...panel,
        tabs: [...panel.tabs.filter((tab) => !ids.includes(tab.id)), ...back],
      }));
    } else if (asked) {
      for (const tab of tabs) rememberTab(panelId, tab.id, { cwd: folder });
    }
    if (asked) openIn(projectContext(project));
    const [first] = tabs;
    const keys = asked && first !== undefined ? phoneLeaf(project.id, first.id) : null;
    await stand(project.id, tabs, near, keys);
  };
  // Pressed twice, they are opened once.
  const task = (opening.get(project.id) ?? Promise.resolve()).then(run, run);
  opening.set(project.id, task);
  return task;
}

/** One more, beside the ones there are. */
export async function addPhone(projectId: string): Promise<void> {
  const panelId = deskPanelId(projectId);
  const tabs = standingPhones(getPanel(panelId));
  const [one] = tabs;
  if (one === undefined || tabs.length >= DESK_LIMITS.phones) return;
  const taken = new Set(tabs.map((tab) => tab.id));
  const id = ['phone-1', 'phone-2', 'phone-3'].find((name) => !taken.has(name)) as string;
  const { appearance, cwd, sessionId } = readPhone(one.state);
  const added: DockTab = {
    id,
    kind: PHONE_TAB,
    state: {
      model: nextPhone(tabs.map((tab) => readPhone(tab.state).model)),
      appearance,
      ...(cwd === null ? {} : { cwd }),
      ...(sessionId === null ? {} : { sessionId }),
    },
    out: true,
  };
  changePanel(panelId, (panel) => ({
    ...panel,
    tabs: [...panel.tabs.filter((tab) => tab.id !== id || tab.kind !== PHONE_TAB), added],
  }));
  await stand(projectId, [...tabs, added], null, phoneLeaf(projectId, id));
}

/** Its place goes, on every screen, and its page with it; which phone it was is kept. */
export function closePhone(projectId: string, tabId: string): void {
  const leaf = phoneLeaf(projectId, tabId);
  for (const place of deskData.get().layouts.keys()) {
    changeLayout(place, (layout) => takeLeaf(layout, leaf));
  }
  putAway(projectId, [tabId]);
  const project = projectOf(projectId);
  if (project !== undefined && standingPhones(getPanel(deskPanelId(projectId))).length === 0) {
    closedIn(projectContext(project));
  }
}

function putAway(projectId: string, ids: readonly string[]): void {
  changePanel(deskPanelId(projectId), (panel) => ({
    ...panel,
    tabs: panel.tabs.map((tab) => {
      if (tab.kind !== PHONE_TAB || tab.out !== true || !ids.includes(tab.id)) return tab;
      const { tabId } = readPhone(tab.state);
      if (tabId !== null) closePage(tabId);
      const { tabId: _, sessionId: __, ...state } = tab.state;
      return { id: tab.id, kind: tab.kind, state: { ...state, closedAt: Date.now() } };
    }),
  }));
}

/** What a phone keeps; where its server was started is of all of them. */
export function changePhone(
  projectId: string,
  tabId: string,
  patch: Readonly<Record<string, unknown>>,
): void {
  const panelId = deskPanelId(projectId);
  if (!('sessionId' in patch)) {
    rememberTab(panelId, tabId, patch);
    return;
  }
  for (const tab of standingPhones(getPanel(panelId))) rememberTab(panelId, tab.id, patch);
}

// ------------------------------------------------------------------ what a terminal serves

/**
 * Shows what a terminal serves: its phones among the terminals, or its page in the side panel.
 * By itself (it has just begun to answer) that follows the setting, and phones the person closed
 * in this project come no more until they are asked for.
 */
export async function showWhatItServes(
  project: Project | undefined,
  terminal: DeskTerminal,
  serves: DeskServes,
  asked: boolean,
): Promise<void> {
  const context = panelContext(project, terminal);
  if (project === undefined || context === null || context.cwd === null) return;
  if (serves.kind === 'web' || (await detect(context.cwd)) === null) {
    await showServed(context, serves, asked);
    return;
  }
  if (!asked && (!getSetting('dock.autoPreview') || (await isClosedIn(context)))) return;
  await openPhones(project, context.cwd, asked, terminal.id);
}

/**
 * Starts the project's Expo app in a terminal, by its own script through its package manager, with
 * its phones beside it: they say so until it answers.
 */
export async function startExpo(projectId: string, expo: ExpoProject): Promise<void> {
  const { root, start } = expo;
  const scripts =
    start.kind === 'script' ? await host.call('terminal.scripts', { root }).catch(() => []) : [];
  const script = scripts.find((one) => start.kind === 'script' && one.name === start.name);
  const own = start.kind === 'command' ? start.command : START_COMMAND;
  await openHere(projectId, {
    kind: 'open',
    tool: null,
    worktree: false,
    command: script?.command ?? own,
  });
  const project = projectOf(projectId);
  if (project === undefined) return;
  awaitServer(root);
  openIn(projectContext(project));
  await openPhones(project, project.path, false);
}

// ------------------------------------------------------------------ after a start

/**
 * Once the screens of a project have been read: a phone that stands on none of them is put away,
 * and a Device tab its panel had becomes phones, in its place when it stood among the terminals.
 */
export async function settlePhones(projectId: string): Promise<void> {
  const panelId = deskPanelId(projectId);
  const panel = await loadPanel(panelId);
  const { layouts } = deskData.get();
  const own = [layouts.get(projectId), layouts.get(DESK_ALL)];
  const leaves = new Set(own.flatMap((layout) => (layout === undefined ? [] : allLeaves(layout))));
  const lost = standingPhones(panel).filter((tab) => !leaves.has(phoneLeaf(projectId, tab.id)));
  if (lost.length > 0) {
    putAway(
      projectId,
      lost.map((tab) => tab.id),
    );
  }
  const old = panel.tabs.find((tab) => tab.kind === 'device');
  if (old === undefined) return;
  const state = readDeviceState(old.state);
  const pages = [state.tabId, state.secondTabId];
  const free = phoneTabs(getPanel(panelId)).length === 0;
  const phones = phonesOf(null, state).map((model, at): DockTab => {
    const { orientation, appearance, sessionId } = state;
    const tabId = pages[at] ?? null;
    return {
      id: `phone-${at + 1}`,
      kind: PHONE_TAB,
      state: {
        model,
        orientation,
        appearance,
        ...(tabId === null ? {} : { tabId }),
        ...(sessionId === null ? {} : { sessionId }),
      },
      out: true,
    };
  });
  const leaf = tabLeaf(projectId, old.id);
  const [first] = phones;
  const stood = old.out === true || (panel.open === true && panel.activeId === old.id);
  // Its place first: a phone whose tab is not there yet has none.
  if (free && first !== undefined) {
    for (const place of [projectId, DESK_ALL]) {
      changeLayout(place, (layout) => replaceLeaf(layout, leaf, phoneLeaf(projectId, first.id)));
    }
  } else {
    for (const place of [projectId, DESK_ALL]) changeLayout(place, (now) => takeLeaf(now, leaf));
  }
  changePanel(panelId, (now) => ({
    ...now,
    activeId: now.activeId === old.id ? null : now.activeId,
    tabs: [...now.tabs.filter((tab) => tab.id !== old.id), ...(free ? phones : [])],
  }));
  if (!free) return;
  if (stood) await stand(projectId, phones, null, null);
  else
    putAway(
      projectId,
      phones.map((tab) => tab.id),
    );
}
