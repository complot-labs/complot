import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { DESK_ALL, type DeskLayout, isPhoneLeaf, readPhoneLeaf } from '../../../shared/desk';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { effectiveBinding } from '../../lib/shortcuts';
import { useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';
import { WindowKeys } from '../browser/views';
import { orderedProjects } from '../code/derive';
import { useCodeData } from '../code/state';
import { codeStrings } from '../code/strings';
import { activeThread } from '../code/workbench';
import {
  closeTab,
  leaveToPanel,
  projectContext,
  readTabLeaf,
  registerDeskDoor,
  settleTabs,
} from '../dock';
import { useTabLeaves } from '../dock/TabLeaf';
import { setVisibleTerminals } from '../notify/seams';
import { useSectionVisible, useWhileVisible } from '../shell';
import { afterFirstPicture, useHoldFirstPicture } from '../shell/first-picture';
import { SectionContext } from '../shell/section-context';
import { bareCard } from '../shell/state';
import { AllHidden } from './AllHidden';
import {
  closeLeaf,
  goTo,
  hide,
  newTerminal,
  panelContext,
  placeNow,
  projectOnScreen,
  useDeskPlace,
} from './actions';
import { DeskDictation } from './DeskDictation';
import { DeskFrame } from './DeskFrame';
import { DeskGrid, deskGridShortcuts } from './grid';
import { allLeaves, focusLeaf, focusOf, leavesOf, putLeaf, takeLeaf, whereOf } from './grid/model';
import type { DeskGridHandle, DeskLeaf } from './grid/props';
import { describeLeaf } from './leaves';
import { followMessages } from './messages';
import { hiddenIn } from './model';
import { usePhoneLeaves } from './phone-leaves';
import { closePhone, settlePhones, showWhatItServes } from './phones';
import { renaming } from './renaming';
import { Start } from './Start';
import { useShellName } from './shell-name';
import {
  changeLayout,
  type DeskData,
  deskData,
  flushLayouts,
  followDesk,
  idOf,
  leafOf,
  loadLayout,
  showTerminal,
  takeLayout,
  useDeskData,
  useLayoutOf,
} from './state';
import { deskStrings } from './strings';
import './desk.css';

/** The Terminals view of Code: the terminals of a project, or of all of them, and its side panel. */
export default function DeskMain() {
  followDesk();
  const s = useStrings(deskStrings);
  const c = useStrings(codeStrings);
  const data = useDeskData();
  const code = useCodeData();
  const place = useDeskPlace();
  const layout = useLayoutOf(place);
  const shell = useShellName();
  const naming = useStore(renaming);
  const tabs = useTabLeaves();
  const phones = usePhoneLeaves(place);
  const grid = useRef<DeskGridHandle>(null);

  const ready = code.ready && data.ready && (place === null || layout !== undefined);
  useHoldFirstPicture(!ready);

  usePanelProject(data, place, layout);
  useSeen(data, layout);
  useServed(data);
  useDoor(grid, data.layouts);
  useWhileVisible('terminals', takeKeys, []);
  useEffect(followMessages, []);
  // What was moved a moment ago is saved before the window goes.
  useEffect(
    () =>
      onWindowVisibility((visibility) => {
        if (visibility === 'hidden') flushLayouts();
      }),
    [],
  );

  const words = c.rename;
  const leaf = useCallback(
    (id: string): DeskLeaf | null => {
      const tab = isPhoneLeaf(id) ? phones(id) : tabs(id);
      if (tab !== null) return whileSeen(tab);
      return describeLeaf(id, {
        data,
        projects: code.projects,
        place: place ?? '',
        shell,
        naming,
        words: s,
        renameLabel: words,
      });
    },
    [tabs, phones, data, code.projects, place, shell, naming, s, words],
  );

  const empty = place === null || layout === undefined || layout.pages.length === 0;
  useLayoutEffect(() => bareCard(ready && !empty), [ready, empty]);
  if (!ready) return <div className="desk" />;
  return (
    <SectionContext value="terminals">
      <div className="desk" data-empty={empty ? '' : undefined}>
        <DeskFrame>
          {empty ? (
            <EmptyScreen place={place} data={data} />
          ) : (
            <DeskGrid
              place={place}
              layout={layout}
              onLayout={(next) => takeLayout(place, next)}
              leaf={leaf}
              onSplit={(id, zone) => newTerminal({ where: { beside: { leaf: id, zone } } })}
              onClose={(id) => {
                const phone = readPhoneLeaf(id);
                if (phone !== null) {
                  closePhone(phone.projectId, phone.tabId);
                  return;
                }
                const tab = readTabLeaf(id);
                if (tab === null) {
                  void closeLeaf(id);
                  return;
                }
                const project = code.projects.find((one) => one.id === tab.projectId);
                if (project !== undefined) void closeTab(projectContext(project), tab.tabId);
              }}
              onHide={(id) => hide(idOf(id))}
              onLeave={leaveToPanel}
              handle={grid}
            />
          )}
        </DeskFrame>
        <DeskDictation />
      </div>
    </SectionContext>
  );
}

function EmptyScreen({ place, data }: { readonly place: string | null; readonly data: DeskData }) {
  const { projects } = useCodeData();
  const visible = useSectionVisible('terminals');
  if (place !== null && hiddenIn(data.terminals.values(), place).length > 0) {
    return <AllHidden place={place} />;
  }
  const project =
    projects.find((one) => one.id === place) ??
    (place === DESK_ALL ? orderedProjects(projects)[0] : undefined);
  return <Start project={project ?? null} tools={data.tools} visible={visible} />;
}

/** A tab of a panel among the terminals: behind another view, nothing in it is shown. */
function whileSeen(leaf: DeskLeaf): DeskLeaf {
  return {
    ...leaf,
    body: (state) => (
      <WhileSeen shown={state.shown} draw={(shown) => leaf.body({ ...state, shown })} />
    ),
  };
}

function WhileSeen({
  shown,
  draw,
}: {
  readonly shown: boolean;
  readonly draw: (shown: boolean) => ReactNode;
}) {
  const visible = useSectionVisible('terminals');
  // The grid's own keys work from inside a page too: a press in one gives its place the keys.
  const overrides = useSetting('shortcuts.bindings');
  const keys = useMemo(
    () =>
      Object.entries(deskGridShortcuts)
        .map(([id, shortcut]) => effectiveBinding(id, shortcut, overrides))
        .filter((binding) => binding !== ''),
    [overrides],
  );
  return <WindowKeys value={keys}>{draw(shown && visible)}</WindowKeys>;
}

/**
 * On screen again, the keyboard is the terminal's that had it. Whoever walks the views with the
 * keyboard, or writes somewhere that is still there, keeps it.
 */
function takeKeys(): () => void {
  const look = (): void => {
    const active = document.activeElement;
    const lost = active === null || active === document.body || !active.checkVisibility();
    const pressed = active?.matches('.shell-titlebar *, .code-views *') === true;
    if (!lost && !(pressed && !active.matches(':focus-visible'))) return;
    document
      .querySelector('.desk-pane[data-active] > .desk-body')
      ?.querySelector<HTMLElement>('.xterm-helper-textarea, [data-desk-keys]')
      ?.focus({ preventScroll: true });
  };
  // Once the view has been drawn: a focus in the frame that shows it can leave it blank.
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(look);
  });
  return () => cancelAnimationFrame(frame);
}

/** The side panel is of the project of the terminal with the keys. */
function usePanelProject(
  data: DeskData,
  place: string | null,
  layout: DeskLayout | undefined,
): void {
  const { projects } = useCodeData();
  const projectId = projectOnScreen(
    data,
    place,
    layout,
    (leaf) => readTabLeaf(leaf)?.projectId ?? null,
  );
  const project = projects.find((one) => one.id === projectId);
  const keys = layout === undefined ? null : focusOf(layout);
  const terminal = keys === null ? undefined : data.terminals.get(idOf(keys));
  // A tab among them that has the keys is of the folder it was opened on: the last terminal's.
  const last = useRef(new Map<string, string>());
  if (terminal !== undefined) last.current.set(terminal.projectId, terminal.id);
  const before =
    keys === null || projectId === null || (readTabLeaf(keys) ?? readPhoneLeaf(keys)) === null
      ? undefined
      : data.terminals.get(last.current.get(projectId) ?? '');
  const next = panelContext(project, terminal ?? before ?? null);
  // Four facts make it: it is a new one only when one of them changes.
  const { threadId, cwd, repository } = next ?? { threadId: null, cwd: null, repository: false };
  const context = useMemo(
    () =>
      threadId === null || projectId === null ? null : { threadId, cwd, projectId, repository },
    [threadId, cwd, projectId, repository],
  );
  useLayoutEffect(() => activeThread.setDesk(context), [context]);
}

/** What the person sees is not news: the terminals of the page on screen. */
function useSeen(data: DeskData, layout: DeskLayout | undefined): void {
  const page = layout?.pages[layout.at];
  const ids = useMemo(
    () =>
      page === undefined
        ? []
        : leavesOf(page.tree)
            .map(idOf)
            .filter((id) => data.terminals.has(id)),
    [page, data.terminals],
  );
  useEffect(() => setVisibleTerminals(ids), [ids]);
  const latest = useRef(ids);
  latest.current = ids;
  const unread = ids.filter((id) => data.terminals.get(id)?.unread === true).join(' ');
  useWhileVisible('terminals', () => {
    const look = (): void => {
      if (!document.hasFocus()) return;
      for (const id of latest.current) {
        if (deskData.get().terminals.get(id)?.unread !== true) continue;
        showTerminal(id, { unread: false });
        host.call('desk.seen', { id }).catch(() => undefined);
      }
    };
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [unread]);
}

/** What a terminal begins to serve shows by itself: its page in the panel, or its phones. */
function useServed(data: DeskData): void {
  const { projects } = useCodeData();
  const known = useRef<Map<string, string | null> | null>(null);
  useEffect(() => {
    const before = known.current;
    const now = new Map<string, string | null>();
    for (const terminal of data.terminals.values()) {
      now.set(terminal.id, terminal.serves?.url ?? null);
      // What already served when the window came is no news.
      if (before === null || terminal.serves === null) continue;
      if (before.get(terminal.id) === terminal.serves.url) continue;
      const project = projects.find((one) => one.id === terminal.projectId);
      void showWhatItServes(project, terminal, terminal.serves, false);
    }
    if (data.ready) known.current = now;
  }, [data, projects]);
}

/** How the side panel reaches this screen: a tab carried out of it, and back. */
function useDoor(grid: React.RefObject<DeskGridHandle | null>, layouts: DeskData['layouts']): void {
  useWhileVisible(
    'terminals',
    () =>
      registerDeskDoor({
        over: (x, y) => grid.current?.over(x, y) ?? null,
        out: () => grid.current?.out(),
        put: (leaf, at) => {
          const place = placeNow();
          if (place === null || !deskData.get().layouts.has(place)) return false;
          changeLayout(place, (layout) =>
            putLeaf(layout, leaf, at === null ? undefined : whereOf(at)),
          );
          return true;
        },
        show: (leaf) => {
          const { layouts: all } = deskData.get();
          const here = placeNow();
          const stands = [here, ...all.keys()].find(
            (place) => place !== null && allLeaves(all.get(place) ?? EMPTY).includes(leaf),
          );
          if (stands == null) return false;
          changeLayout(stands, (layout) => focusLeaf(layout, leaf));
          if (stands !== here) goTo(stands);
          return true;
        },
        take: (leaf) => {
          for (const place of deskData.get().layouts.keys()) {
            changeLayout(place, (layout) => takeLeaf(layout, leaf));
          }
        },
        terminal: (sessionId) => {
          const { terminals, layouts: all } = deskData.get();
          const terminal = [...terminals.values()].find((one) => one.terminalId === sessionId);
          const here = placeNow();
          if (terminal === undefined || here === null) return false;
          const layout = all.get(here);
          const on =
            (terminal.hidden === true && here === DESK_ALL) ||
            (layout !== undefined && leafOf(layout, terminal.id) !== null);
          goTo(on ? here : terminal.projectId, terminal.id);
          return true;
        },
      }),
    [],
  );
  // A tab that says it is out and stands on none of a project's screens goes back to its panel.
  const told = useRef(new Set<string>());
  useEffect(() => {
    const all = layouts.get(DESK_ALL);
    if (all === undefined) {
      // It may stand on the screen of all of them: that one is read too, once there is time.
      if (layouts.size === 0) return undefined;
      return afterFirstPicture(() => void loadLayout(DESK_ALL));
    }
    for (const [place, layout] of layouts) {
      if (place === DESK_ALL || told.current.has(place)) continue;
      told.current.add(place);
      void settleTabs(place, new Set([...allLeaves(layout), ...allLeaves(all)]));
      void settlePhones(place);
    }
    return undefined;
  }, [layouts]);
}

const EMPTY: DeskLayout = { pages: [], at: 0 };
