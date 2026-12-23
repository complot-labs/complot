import {
  type CSSProperties,
  type ReactNode,
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { IconButton } from '../../ui/IconButton';
import { Splitter } from '../../ui/Splitter';
import { coverBrowserViews } from '../browser/views';
import { useActiveThread, usePanelHost } from '../code/workbench';
import { panelOver } from '../dock/browser/useCoverWhenOverlapped';
import { placeMs, slideX, usePresence, windowShown } from '../shell/motion';
import { panelKeys } from '../shell/panel-keys';
import { HeadSlot } from '../shell/SidePanelFrame';
import { countPanel, shellState, togglePanel } from '../shell/state';
import { shellStrings } from '../shell/strings';
import { terminalWithKeys } from './actions';
import { DESK_PANEL, deskPanelWidth, panelFits } from './panel-room';
import { programOf } from './programs';

const KEYS = panelKeys('terminals');

/**
 * The room of the Terminals view: the terminals, and beside them the side panel of the project
 * one is in, a card of its own. The panel comes in from the window's side while the terminals
 * give it its room in the same motion: their box takes its new width once, at the start, and the
 * grid carries each one to its new place. Where the two do not fit, the panel stands over them.
 */
export function DeskFrame({ children }: { readonly children: ReactNode }) {
  const s = useStrings(shellStrings);
  const open = useSetting(KEYS.open);
  const stored = useSetting(KEYS.width);
  const context = useActiveThread();
  const PanelHost = usePanelHost();
  const stage = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const [space, setSpace] = useState(0);
  const [dragged, setDragged] = useState<number | null>(null);
  const [head, setHead] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const element = stage.current;
    if (element === null) return;
    const measure = (): void => setSpace(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A native page in the panel or among the terminals is a picture while the edge is dragged.
  const dragging = dragged !== null;
  useEffect(() => (dragging ? coverBrowserViews() : undefined), [dragging]);

  // The shell's toggle knows there is a panel here to open.
  useEffect(() => {
    countPanel('terminals', 1);
    return () => countPanel('terminals', -1);
  }, []);

  const beside = panelFits(space);
  const width = deskPanelWidth(space, dragged ?? stored);
  const presence = usePresence(open, beside, (opening) => {
    const duration = placeMs();
    const element = aside.current;
    if (duration === 0 || element === null || !windowShown()) return [];
    return [slideX(element, opening ? '103%' : '0%', opening ? '0%' : '103%', duration)];
  });
  const present = presence !== 'closed';
  // The pages among the terminals are drawn over all that the window draws: under the panel, or
  // under the sidebar where that is a sheet too, they give way to their pictures.
  const over = present && !beside;
  useEffect(() => {
    if (!over) return;
    panelOver.set(aside.current);
    return () => panelOver.set(null);
  }, [over]);
  const { narrow, sheetOpen } = useStore(shellState);
  const sidebarOver = narrow && sheetOpen;
  useEffect(() => (sidebarOver ? coverBrowserViews() : undefined), [sidebarOver]);
  // What the panel holds is made once it moves, the first time it is opened: made in the same
  // step, nothing on screen would move until it was there. Later openings find its parts read.
  const [made, setMade] = useState(open);
  useEffect(() => {
    if (!present || made) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => startTransition(() => setMade(true)));
    });
    return () => cancelAnimationFrame(frame);
  }, [present, made]);
  // Closed with the keys in it, they go back to the terminal that had them.
  useEffect(() => {
    if (present || document.activeElement !== document.body) return;
    const terminal = terminalWithKeys();
    if (terminal !== null) programOf(terminal.id)?.view.focus();
  }, [present]);

  return (
    <div
      ref={stage}
      className="desk-stage"
      data-still={dragged !== null ? '' : undefined}
      style={{ '--desk-panel': `${width}px` } as CSSProperties}
    >
      <div className="desk-box" data-beside={open && beside ? '' : undefined}>
        {children}
      </div>
      {present && !beside && (
        <button
          type="button"
          className="desk-scrim"
          data-open={open ? '' : undefined}
          tabIndex={-1}
          aria-label={s.closePanel}
          onClick={togglePanel}
        />
      )}
      {present && (
        <aside
          ref={aside}
          className="desk-panel shell-panel"
          data-dock-panel=""
          data-over={beside ? undefined : ''}
          aria-label={s.sidePanel}
        >
          <header className="shell-panel-head">
            <div ref={setHead} className="shell-panel-tabs" />
            <IconButton
              label={s.closePanel}
              icon="x"
              shortcut="shell.togglePanel"
              onClick={togglePanel}
            />
          </header>
          <div className="shell-panel-body">
            {made && PanelHost !== null && context !== null && (
              <HeadSlot value={head}>
                <PanelHost context={context} />
              </HeadSlot>
            )}
          </div>
        </aside>
      )}
      {open && beside && presence === 'open' && (
        <Splitter
          className="desk-panel-grip"
          label={s.resizePanel}
          pane="after"
          value={width}
          onValueChange={setDragged}
          onCommit={(next) => {
            setDragged(null);
            // The default share is kept as 0, so it goes on following the room.
            const auto = deskPanelWidth(space, 0);
            void setSetting(KEYS.width, next === auto ? 0 : next);
          }}
          min={DESK_PANEL.min}
          max={Math.max(DESK_PANEL.min, space - DESK_PANEL.keep)}
          defaultValue={deskPanelWidth(space, 0)}
          snap={[deskPanelWidth(space, 0)]}
        />
      )}
    </div>
  );
}
