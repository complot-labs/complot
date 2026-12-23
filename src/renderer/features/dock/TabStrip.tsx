import {
  type ComponentProps,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { DockTab } from '../../../shared/dock';
import { useStrings } from '../../lib/i18n';
import { ContextMenu } from '../../ui/ContextMenu';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Menu, MenuItem } from '../../ui/Menu';
import { type Side, Tooltip } from '../../ui/Tooltip';
import { isDesk, type ThreadContext } from '../code/workbench';
import { closeOtherTabs, closeTab, moveTabTo, moveTabToGrid, openTab, showTab } from './actions';
import { Carried, startCarry } from './carry';
import { useDeskDoor } from './door';
import { type DockKind, type DockKindExtra, findKind, type TabLook } from './kinds';
import { dropIndex, type KindInfo } from './model';
import { dockStrings } from './strings';

/** A drag starts after the pointer travelled this far, so a press is still a press. */
const DRAG_AFTER_PX = 5;

export const tabDomId = (tabId: string): string => `dock-tab-${tabId.replace(/[^\w-]/g, '-')}`;

export interface TabStripProps {
  readonly context: ThreadContext;
  readonly tabs: readonly DockTab[];
  readonly activeId: string | null;
  readonly kinds: readonly DockKind[];
  readonly infos: readonly KindInfo[];
  /** Kinds with a tab that stands among the terminals: one tab of those is all there is. */
  readonly away?: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The tabs of the side panel, in the panel's head: press to show, drag to
 * reorder, the middle button (or the glyph at the end) to close, the arrow
 * keys to move along, and `+` to add one. Beside a project's terminals a tab
 * can also be carried out of the strip, to stand among them (`carry.tsx`).
 */
export function TabStrip({ context, tabs, activeId, kinds, infos, away = NONE }: TabStripProps) {
  const s = useStrings(dockStrings);
  const list = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const door = useDeskDoor();
  /** The tabs can stand somewhere else. */
  const leaves = door !== null && isDesk(context);
  const [dragging, setDragging] = useState<string | null>(null);
  /** Where a tab carried out of the strip is; null while none is. */
  const [carried, setCarried] = useState<{ readonly x: number; readonly y: number } | null>(null);
  /** The press that ended a drag must not also show the tab. */
  const swallowClick = useRef(false);
  const focusAfter = useRef<string | null>(null);
  /** The ends of the strip with tabs scrolled out behind them: those ends fade. */
  const [more, setMore] = useState('');

  // biome-ignore lint/correctness/useExhaustiveDependencies: the tabs' boxes are watched again when a tab comes or goes
  useEffect(() => {
    const strip = list.current;
    if (strip === null) return;
    const read = (): void => {
      const start = strip.scrollLeft > 1;
      const end = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
      setMore(start && end ? 'start end' : start ? 'start' : end ? 'end' : '');
    };
    const watch = new ResizeObserver(read);
    watch.observe(strip);
    for (const tab of strip.children) watch.observe(tab);
    strip.addEventListener('scroll', read, { passive: true });
    read();
    return () => {
      watch.disconnect();
      strip.removeEventListener('scroll', read);
    };
  }, [tabs.length]);

  // The tab in front is always in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll again when the tabs change, too
  useEffect(() => {
    if (activeId === null) return;
    const element = document.getElementById(tabDomId(activeId));
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focusAfter.current === activeId) {
      focusAfter.current = null;
      element?.focus();
    }
  }, [activeId, tabs.length]);

  const startDrag = (event: ReactPointerEvent<HTMLElement>, tabId: string): void => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('.dock-tab-close')) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const { pointerId } = event;
    const whole = strip.current;
    const carry = leaves && whole !== null ? startCarry(context, tabId, whole, setCarried) : null;
    let moved = false;
    const onMove = (move: PointerEvent): void => {
      if (move.pointerId !== pointerId) return;
      // The button was let go where nothing told of it.
      if (move.buttons === 0) {
        end(move);
        return;
      }
      const far =
        carry === null
          ? Math.abs(move.clientX - startX)
          : Math.hypot(move.clientX - startX, move.clientY - startY);
      if (!moved && far < DRAG_AFTER_PX) return;
      const row = list.current;
      if (row === null) return;
      if (!moved) {
        moved = true;
        setDragging(tabId);
      }
      if (carry?.move(move.clientX, move.clientY) === true) return;
      const elements = [...row.querySelectorAll<HTMLElement>('[role="tab"]')];
      const from = elements.findIndex((element) => element.dataset.tab === tabId);
      if (from < 0) return;
      const boxes = elements.map((element) => element.getBoundingClientRect());
      const to = dropIndex(boxes, from, move.clientX);
      if (to !== from) moveTabTo(context, tabId, to);
    };
    const onKey = (key: globalThis.KeyboardEvent): void => {
      if (key.key !== 'Escape' || !moved) return;
      key.preventDefault();
      key.stopPropagation();
      end(null);
    };
    const taken = (): void => end(null);
    /** `up`: the pointer was let go there; null: the drag was taken back. */
    const end = (up: Event | null): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', taken);
      window.removeEventListener('blur', taken);
      window.removeEventListener('keydown', onKey, true);
      if (up === null) carry?.cancel();
      else carry?.drop();
      if (moved) {
        swallowClick.current = true;
        // The click that follows the release arrives before this runs out.
        setTimeout(() => {
          swallowClick.current = false;
        }, 0);
        setDragging(null);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', taken);
    window.addEventListener('blur', taken);
    window.addEventListener('keydown', onKey, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    const tabId = target.dataset.tab;
    if (tabId === undefined || target.getAttribute('role') !== 'tab') return;
    const at = tabs.findIndex((tab) => tab.id === tabId);
    if (at < 0) return;
    const go = (index: number): void => {
      const next = tabs[Math.max(0, Math.min(tabs.length - 1, index))];
      if (next === undefined || next.id === tabId) return;
      event.preventDefault();
      focusAfter.current = next.id;
      // The arrows only look: nothing starts because the focus passed over a tab.
      showTab(context, next.id, null);
    };
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowLeft': {
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        if (event.ctrlKey && event.shiftKey) {
          event.preventDefault();
          moveTabTo(context, tabId, at + delta);
        } else if (!event.ctrlKey && !event.altKey && !event.metaKey) {
          go((at + delta + tabs.length) % tabs.length);
        }
        break;
      }
      case 'Home':
        go(0);
        break;
      case 'End':
        go(tabs.length - 1);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        showTab(context, tabId, 'ask');
        break;
      case 'Delete':
        event.preventDefault();
        void closeTab(context, tabId);
        break;
    }
  };

  // Over a native view a tooltip would be drawn under the page: it goes above the strip instead.
  const front = tabs.find((tab) => tab.id === activeId);
  const tipSide: Side =
    front !== undefined && findKind(kinds, front.kind)?.extra?.nativeView === true
      ? 'top'
      : 'bottom';

  const addable = kinds.filter(({ seam, extra }) => {
    const info = infos.find((item) => item.id === seam.id);
    if (info === undefined || !info.applies || extra?.addable === false) return false;
    return info.multiple || !(away.has(seam.id) || tabs.some((tab) => tab.kind === seam.id));
  });
  const lifted = carried === null ? undefined : tabs.find((tab) => tab.id === dragging);

  return (
    <div ref={strip} className="dock-strip" data-dock-panel="">
      <div
        ref={list}
        role="tablist"
        aria-label={s.tabs}
        aria-orientation="horizontal"
        className="dock-tabs"
        data-more={more === '' ? undefined : more}
        onKeyDown={onKeyDown}
        onWheel={(event) => {
          if (event.deltaY !== 0 && event.deltaX === 0)
            event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {tabs.map((tab) => {
          const kind = findKind(kinds, tab.kind);
          if (kind === undefined) return null;
          const props = {
            tab,
            kind,
            context,
            tipSide,
            active: tab.id === activeId,
            dragging: dragging === tab.id,
            alone: tabs.length === 1,
            leaves,
            onPointerDown: (event: ReactPointerEvent<HTMLElement>) => startDrag(event, tab.id),
            onPress: () => {
              if (!swallowClick.current) showTab(context, tab.id, 'ask');
            },
          };
          const useLook = kind.extra?.useLook;
          return useLook === undefined ? (
            <StripTab key={tab.id} {...props} look={plainLook(kind)} />
          ) : (
            <LookedTab key={tab.id} {...props} useLook={useLook} />
          );
        })}
      </div>
      {addable.length > 0 && (
        <Menu
          align="end"
          trigger={<IconButton label={s.addTab} icon="plus" tooltipSide={tipSide} />}
        >
          {addable.map(({ seam, extra }) => (
            <MenuItem
              key={seam.id}
              icon={seam.icon}
              {...(extra?.shortcut === undefined ? {} : { shortcut: extra.shortcut })}
              onSelect={() => openTab(context, seam.id)}
            >
              {seam.title()}
            </MenuItem>
          ))}
        </Menu>
      )}
      {leaves && activeId !== null && (
        <IconButton
          className="dock-strip-out"
          label={s.moveToTerminals}
          icon="app-window"
          tooltipSide={tipSide}
          onClick={() => void moveTabToGrid(context, activeId)}
        />
      )}
      {carried !== null && lifted !== undefined && (
        <CarriedTab tab={lifted} context={context} kinds={kinds} at={carried} />
      )}
    </div>
  );
}

/** The tab under the pointer, as its own tab reads. */
function CarriedTab({
  tab,
  context,
  kinds,
  at,
}: {
  readonly tab: DockTab;
  readonly context: ThreadContext;
  readonly kinds: readonly DockKind[];
  readonly at: { readonly x: number; readonly y: number };
}) {
  const kind = findKind(kinds, tab.kind);
  if (kind === undefined) return null;
  const useLook = kind.extra?.useLook;
  return (
    <Carried at={at}>
      {useLook === undefined ? (
        <CarriedLook look={plainLook(kind)} />
      ) : (
        <LookedCarried tab={tab} context={context} useLook={useLook} />
      )}
    </Carried>
  );
}

function LookedCarried({
  tab,
  context,
  useLook,
}: {
  readonly tab: DockTab;
  readonly context: ThreadContext;
  readonly useLook: NonNullable<DockKindExtra['useLook']>;
}) {
  return <CarriedLook look={useLook(tab, context)} />;
}

function CarriedLook({ look }: { readonly look: TabLook }) {
  return (
    <>
      {look.leading ?? <Icon name={look.icon} size={14} />}
      <span className="ui-label">{look.title}</span>
    </>
  );
}

function plainLook(kind: DockKind): TabLook {
  return { title: kind.seam.title(), icon: kind.seam.icon };
}

interface StripTabProps {
  readonly tab: DockTab;
  readonly kind: DockKind;
  readonly look: TabLook;
  readonly context: ThreadContext;
  readonly tipSide: Side;
  readonly active: boolean;
  readonly dragging: boolean;
  readonly alone: boolean;
  /** It can stand among the terminals. */
  readonly leaves: boolean;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPress: () => void;
}

/** A tab whose kind names it itself: the kind's hook runs here, for every tab of the kind. */
function LookedTab({
  useLook,
  ...rest
}: Omit<StripTabProps, 'look'> & { readonly useLook: NonNullable<DockKindExtra['useLook']> }) {
  const look = useLook(rest.tab, rest.context);
  return <StripTab {...rest} look={look} />;
}

function StripTab({
  tab,
  look,
  context,
  tipSide,
  active,
  dragging,
  alone,
  leaves,
  onPointerDown,
  onPress,
}: StripTabProps) {
  const s = useStrings(dockStrings);
  const mark = look.mark ?? null;

  return (
    <ContextMenu
      menu={
        <>
          {leaves && (
            <MenuItem icon="app-window" onSelect={() => void moveTabToGrid(context, tab.id)}>
              {s.moveToTerminals}
            </MenuItem>
          )}
          <MenuItem icon="x" onSelect={() => void closeTab(context, tab.id)}>
            {s.close}
          </MenuItem>
          {!alone && (
            <MenuItem icon="circle-x" onSelect={() => void closeOtherTabs(context, tab.id)}>
              {s.closeOthers}
            </MenuItem>
          )}
        </>
      }
    >
      <TabElement
        tip={look.tip ?? look.title}
        tipSide={tipSide}
        role="tab"
        id={tabDomId(tab.id)}
        aria-selected={active}
        aria-controls="dock-body"
        tabIndex={active ? 0 : -1}
        className="ui-tab dock-tab"
        data-tab={tab.id}
        data-kind={tab.kind}
        data-mark={mark ?? undefined}
        data-named={look.named === true ? '' : undefined}
        data-dragging={dragging ? '' : undefined}
        onPointerDown={onPointerDown}
        onClick={onPress}
        onMouseDown={(event) => {
          // The middle button closes; it must not start the page's own scrolling.
          if (event.button === 1) event.preventDefault();
        }}
        onAuxClick={(event) => {
          if (event.button === 1) void closeTab(context, tab.id);
        }}
      >
        {look.leading ?? <Icon name={look.icon} filled={active} />}
        <span className="ui-label">{look.title}</span>
        <span className="dock-tab-end">
          {mark !== null && <span className="dock-tab-mark" />}
          <button
            type="button"
            tabIndex={-1}
            className="dock-tab-close"
            aria-label={s.closeNamed(look.title)}
            onClick={(event) => {
              event.stopPropagation();
              void closeTab(context, tab.id);
            }}
          >
            <Icon name="x" size={12} />
          </button>
        </span>
      </TabElement>
    </ContextMenu>
  );
}

/** The tab itself, with its tooltip: whatever wraps it (the context menu) reaches the element through the props. */
function TabElement({
  tip,
  tipSide,
  children,
  ...rest
}: ComponentProps<'div'> & { readonly tip: string; readonly tipSide: Side }) {
  return (
    <Tooltip label={tip} side={tipSide}>
      <div {...rest}>{children}</div>
    </Tooltip>
  );
}
