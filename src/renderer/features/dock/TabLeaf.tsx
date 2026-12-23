import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { DockTab } from '../../../shared/dock';
import { useStrings } from '../../lib/i18n';
import { createStore, useStore } from '../../lib/store';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { MenuItem } from '../../ui/Menu';
import { coverBrowserViews, pagesMoved, views } from '../browser/views';
import { useCodeData } from '../code/state';
import type { ThreadContext } from '../code/workbench';
import type { DeskLeaf } from '../desk/grid/props';
import { moveTabToPanel } from './actions';
import { useStandingContexts } from './desk';
import { deskDoor, readTabLeaf, tabLeaf } from './door';
import { type DockKind, type DockKindExtra, findKind, kindInfos, useKinds } from './kinds';
import { Moving } from './parts/moving';
import { giveIntent, loadLayout, useLayout, useLayouts } from './store';
import { dockStrings } from './strings';
import { TabBody } from './TabBody';
import './dock.css';

/**
 * A tab of a project's panel that stands among the terminals: its leaf (a glyph, a name, the way
 * back) and its body. It is the same tab, with all it holds: only where it is drawn changes, so
 * the page in it is never loaded again.
 */

const NOT_YET: DeskLeaf = { lead: null, title: '', body: () => null };

/** The names the kinds give their tabs, read by each leaf's own glyph (`useLook` is a hook). */
const names = createStore<ReadonlyMap<string, string>>(new Map());

/**
 * The leaf of a tab for the screen of terminals; null for a leaf that is no tab, or whose tab is
 * gone from its project's panel.
 */
export function useTabLeaves(): (leaf: string) => DeskLeaf | null {
  const s = useStrings(dockStrings);
  const kinds = useKinds();
  const layouts = useLayouts();
  const { projects, ready } = useCodeData();
  const named = useStore(names);
  const contextOf = useStandingContexts();
  useEffect(coverWhileLifting, []);
  return useCallback(
    (leaf) => {
      const parts = readTabLeaf(leaf);
      if (parts === null) return null;
      const project = projects.find((item) => item.id === parts.projectId);
      // The projects are on their way: its place is kept until they say.
      if (project === undefined) return ready ? null : NOT_YET;
      const context = contextOf(project);
      const layout = layouts.get(context.threadId);
      if (layout === undefined) {
        void loadLayout(context.threadId);
        return NOT_YET;
      }
      const tab = layout.tabs.find((item) => item.id === parts.tabId);
      const kind = tab === undefined ? undefined : findKind(kinds, tab.kind);
      if (tab?.out !== true || kind === undefined) return null;
      const back = (): void => moveTabToPanel(context, parts.tabId);
      return {
        lead: <Lead leaf={leaf} tab={tab} kind={kind} context={context} />,
        title: named.get(leaf) ?? kind.seam.title(),
        state: <IconButton size={24} icon="panel-right" label={s.moveToPanel} onClick={back} />,
        menu: (
          <MenuItem icon="panel-right" onSelect={back}>
            {s.moveToPanel}
          </MenuItem>
        ),
        body: ({ shown, settled }) => (
          <DockTabBody context={context} tabId={parts.tabId} shown={shown} settled={settled} />
        ),
      };
    },
    [s, kinds, layouts, projects, ready, named, contextOf],
  );
}

/**
 * While something is carried over the terminals, every page on screen gives way to its picture,
 * the ones of the panel too: what is carried and where it would land are drawn over them. The
 * grid says so on its own element.
 */
function coverWhileLifting(): () => void {
  let uncover: (() => void) | null = null;
  const read = (): void => {
    const lifting = document.querySelector('.desk-grid[data-lifting]') !== null;
    if (lifting) uncover ??= coverBrowserViews();
    else {
      uncover?.();
      uncover = null;
    }
  };
  const watch = new MutationObserver(read);
  watch.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ['data-lifting'],
  });
  read();
  return () => {
    watch.disconnect();
    uncover?.();
  };
}

type LeadProps = {
  readonly leaf: string;
  readonly tab: DockTab;
  readonly kind: DockKind;
  readonly context: ThreadContext;
};

function Lead(props: LeadProps) {
  const useLook = props.kind.extra?.useLook;
  if (useLook === undefined) return <Icon name={props.kind.seam.icon} />;
  return <LookedLead key={props.kind.seam.id} {...props} useLook={useLook} />;
}

/** The kind's own look of the tab: its glyph here, its name for whoever draws the leaf. */
function LookedLead({
  leaf,
  tab,
  context,
  useLook,
}: LeadProps & { readonly useLook: NonNullable<DockKindExtra['useLook']> }) {
  const look = useLook(tab, context);
  const { title } = look;
  useEffect(() => {
    if (names.get().get(leaf) !== title) names.set((map) => new Map(map).set(leaf, title));
  }, [leaf, title]);
  return look.leading === undefined ? (
    <Icon name={look.icon} />
  ) : (
    <span className="dock-leaf-lead">{look.leading}</span>
  );
}

export interface DockTabBodyProps {
  readonly context: ThreadContext;
  readonly tabId: string;
  /** On the page on screen. While false nothing of it is drawn, and a page in it sleeps. */
  readonly shown: boolean;
  /** Its place is not changing. While false a page in it is drawn as its picture. */
  readonly settled: boolean;
}

/** One tab's body, with its tool row, outside the panel. */
export function DockTabBody({ context, tabId, shown, settled }: DockTabBodyProps) {
  const kinds = useKinds();
  const layout = useLayout(context.threadId);
  const tab = layout?.tabs.find((item) => item.id === tabId);
  const kind = tab === undefined ? undefined : findKind(kinds, tab.kind);
  const applies = useMemo(
    () => kindInfos(kinds, context).some((info) => info.id === kind?.seam.id && info.applies),
    [kinds, context, kind],
  );
  const root = useRef<HTMLDivElement>(null);
  const travels = useTravels(root);
  const { threadId, projectId } = context;
  // A press in a page is told by the page alone: its place takes the keys as any other does.
  useEffect(
    () =>
      views.onFocused((pageId) => {
        const mine = root.current?.querySelector(`[data-browser-view="${CSS.escape(pageId)}"]`);
        if (mine != null && projectId !== null) deskDoor()?.show(tabLeaf(projectId, tabId));
      }),
    [projectId, tabId],
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only hands the keyboard on to what is in it
    <div
      ref={root}
      className="dock-body"
      data-out=""
      data-tab={tabId}
      // The place has the keys: what is in it takes them, as a tab reached by the keyboard does.
      data-desk-keys=""
      tabIndex={-1}
      onFocus={(event) => {
        if (event.target === event.currentTarget && keyboardLed()) {
          giveIntent(threadId, tabId, 'focus');
        }
      }}
    >
      {shown && travels !== null && tab !== undefined && kind !== undefined && applies && (
        <Moving value={!settled || travels}>
          <TabBody tab={tab} kind={kind} context={context} />
        </Moving>
      )}
    </div>
  );
}

const keyboardLed = (): boolean => document.documentElement.dataset.input === 'key';

/**
 * Whether the place this stands in is on its way, null until that is read (before the first
 * picture). A place that only changes where it stands stays settled, and its movement is a
 * script's: the page inside would be left behind. The place says so on its own element.
 */
function useTravels(root: RefObject<HTMLElement | null>): boolean | null {
  const [travels, setTravels] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const place = root.current?.closest<HTMLElement>('[data-leaf]') ?? null;
    if (place === null) {
      setTravels(false);
      return;
    }
    const read = (): void => {
      setTravels(place.dataset.moving !== undefined);
      pagesMoved();
    };
    const watch = new MutationObserver(read);
    watch.observe(place, { attributes: true, attributeFilter: ['data-moving', 'style'] });
    read();
    return () => watch.disconnect();
  }, [root]);
  return travels;
}
