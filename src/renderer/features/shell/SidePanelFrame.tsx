import {
  type CSSProperties,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { IconButton } from '../../ui/IconButton';
import { Splitter } from '../../ui/Splitter';
import { slideMs, slideX, usePresence, windowShown } from './motion';
import { PANEL, sheetWidth } from './panel-size';
import { SectionContext, usePanelKeys, usePanelOpen } from './section-context';
import { countPanel, togglePanel } from './state';
import { shellStrings } from './strings';

/** The left of the head of the panel a component is inside of: any frame gives its own. */
export const HeadSlot = createContext<HTMLElement | null>(null);

/**
 * Draws its children in the head of the side panel it is mounted in, where
 * `tabs` would go: for a panel body that owns its own tab strip. Outside a
 * panel it draws nothing.
 */
export function PanelHead({ children }: { readonly children: ReactNode }) {
  const slot = useContext(HeadSlot);
  return slot === null ? null : createPortal(children, slot);
}

export interface SidePanelFrameProps {
  /** The content the panel sits beside (a thread, a conversation). */
  readonly children: ReactNode;
  /** The panel's content. */
  readonly panel: ReactNode;
  /** The left of the panel's 44 px header: usually a `TabList`. */
  readonly tabs?: ReactNode;
  /** The right of the header, before the close glyph. */
  readonly tools?: ReactNode;
  /** Names the panel: "Changes", "The agent's computer". */
  readonly label?: string;
  /**
   * There is no panel right now (nothing to show for what is on screen): only
   * the content is drawn, and it stays mounted when the panel comes and goes.
   */
  readonly disabled?: boolean;
  /** The open panel takes the whole area; the content stays mounted under it, hidden and inert. */
  readonly filled?: boolean;
}

/**
 * A resizable panel on the right, inside the content card, separated from
 * the content by one hairline. Default 44 % of the card, never under 340 px.
 * When the card is narrower than 900 px it overlays the content as a sheet.
 *
 * Open state and width are the shell's, one pair per section (`panelKeys`):
 * a trip to the other section leaves them as they were. Toggle with
 * `shell.togglePanel()`, `<PanelToggle />` or the shortcut. Mount one frame
 * per section, inside the section's main area.
 *
 * With tabs, put one `<Tabs className="contents">` around the frame: the tab
 * list goes in `tabs` (the panel head) and the tab panels in `panel`.
 */
export function SidePanelFrame({
  children,
  panel,
  tabs,
  tools,
  label,
  disabled = false,
  filled = false,
}: SidePanelFrameProps) {
  const s = useStrings(shellStrings);
  const keys = usePanelKeys();
  const open = useSetting(keys.open) && !disabled;
  const stored = useSetting(keys.width);
  const frame = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const [space, setSpace] = useState(0);
  const [dragged, setDragged] = useState<number | null>(null);
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    setSpace(element.clientWidth);
    const observer = new ResizeObserver(() => setSpace(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The shell counts mounted panels, each section its own, so its toggle knows there is
  // something to toggle in the section on screen (the other one stays mounted behind it).
  const section = useContext(SectionContext);
  useEffect(() => {
    if (disabled) return;
    countPanel(section, 1);
    return () => countPanel(section, -1);
  }, [disabled, section]);

  const sheet = space > 0 && space < PANEL.sheetUnder;
  const auto = Math.round(space * PANEL.share);
  const max = Math.max(PANEL.min, space - PANEL.keep);
  const width = sheet
    ? sheetWidth(space)
    : Math.min(max, Math.max(PANEL.min, dragged ?? (stored === 0 ? auto : stored)));

  // Docked, the panel is at its size and the content beside it from the first frame: a slide
  // showed the content under a panel not yet placed, then moved it once the slide ended. Only
  // the sheet, which floats over the content, slides.
  const presence = usePresence(open, sheet, (opening) => {
    const duration = slideMs();
    if (!sheet || duration === 0 || !windowShown() || !aside.current) return [];
    return [slideX(aside.current, opening ? '100%' : '0%', opening ? '0%' : '100%', duration)];
  });
  const present = presence !== 'closed';
  const fill = filled && presence === 'open';

  return (
    <div
      ref={frame}
      className="shell-split"
      data-docked={!sheet && presence === 'open' ? '' : undefined}
      data-sheet={sheet ? '' : undefined}
      data-filled={fill ? '' : undefined}
      style={{ '--panel-live': `${width}px` } as CSSProperties}
    >
      <div className="shell-split-main" inert={fill || undefined}>
        {children}
      </div>
      {sheet && present && (
        <button
          type="button"
          className="shell-scrim"
          data-open={open ? '' : undefined}
          tabIndex={-1}
          aria-label={s.closePanel}
          onClick={togglePanel}
        />
      )}
      {present && (
        <aside ref={aside} className="shell-panel" aria-label={label ?? s.sidePanel}>
          <header className="shell-panel-head">
            <div ref={setHeadSlot} className="shell-panel-tabs">
              {tabs}
            </div>
            {tools}
            <IconButton
              label={s.closePanel}
              icon="x"
              shortcut="shell.togglePanel"
              onClick={togglePanel}
            />
          </header>
          <div className="shell-panel-body">
            <HeadSlot value={headSlot}>{panel}</HeadSlot>
          </div>
          {!sheet && presence === 'open' && !fill && (
            <Splitter
              className="shell-panel-grip"
              label={s.resizePanel}
              pane="after"
              value={width}
              onValueChange={setDragged}
              onCommit={(next) => {
                setDragged(null);
                // The default share is stored as 0, so it keeps following the card's width.
                void setSetting(keys.width, next === auto ? 0 : next);
              }}
              min={PANEL.min}
              max={max}
              defaultValue={Math.min(max, Math.max(PANEL.min, auto))}
              snap={[auto]}
            />
          )}
        </aside>
      )}
    </div>
  );
}

/** A press on a glyph of the window's bar leaves the keys where the person writes. */
export const keepKeys = (event: MouseEvent): void => event.preventDefault();

/** The glyph that opens and closes the side panel; put it in a header or in the title tools. */
export function PanelToggle() {
  const s = useStrings(shellStrings);
  const open = usePanelOpen();
  return (
    <IconButton
      label={s.togglePanel}
      icon="panel-right"
      shortcut="shell.togglePanel"
      pressed={open}
      onMouseDown={keepKeys}
      onClick={togglePanel}
    />
  );
}
