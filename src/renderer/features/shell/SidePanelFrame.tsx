import {
  type CSSProperties,
  createContext,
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
import { slideX, tokenMs, usePresence, windowShown } from './motion';
import { shellInternals, shellState, togglePanel } from './state';
import { shellStrings } from './strings';

const PANEL = {
  /** Never narrower than this. */
  min: 340,
  /** What the panel leaves to the content beside it. */
  keep: 360,
  /** Default share of the card. */
  share: 0.44,
  /** Under this card width the panel overlays the content as a sheet. */
  sheetUnder: 900,
  /** A sheet's share of the card. */
  sheetShare: 0.6,
} as const;

/** The left of the head of the panel a component is inside of. */
const HeadSlot = createContext<HTMLElement | null>(null);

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
}

/**
 * A resizable panel on the right, inside the content card, separated from
 * the content by one hairline. Default 44 % of the card, never under 340 px.
 * When the card is narrower than 900 px it overlays the content as a sheet.
 *
 * Open state and width are the shell's (`workspace.panelOpen`, shared by
 * every panel): toggle with `shell.togglePanel()`, `<PanelToggle />` or the
 * shortcut. Mount one frame per section, inside the section's main area.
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
}: SidePanelFrameProps) {
  const s = useStrings(shellStrings);
  const open = useSetting('workspace.panelOpen') && !disabled;
  const stored = useSetting('workspace.panelWidth');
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

  // The shell counts mounted panels so its toggle knows there is something to toggle.
  useEffect(() => {
    if (disabled) return;
    shellInternals.patch({ panels: shellState.get().panels + 1 });
    return () => shellInternals.patch({ panels: Math.max(0, shellState.get().panels - 1) });
  }, [disabled]);

  const sheet = space > 0 && space < PANEL.sheetUnder;
  const auto = Math.round(space * PANEL.share);
  const max = Math.max(PANEL.min, space - PANEL.keep);
  const width = sheet
    ? Math.min(space, Math.max(PANEL.min, Math.round(space * PANEL.sheetShare)))
    : Math.min(max, Math.max(PANEL.min, dragged ?? (stored === 0 ? auto : stored)));

  const presence = usePresence(open, sheet, (opening) => {
    const duration = tokenMs('--dur-slide');
    if (duration === 0 || !windowShown() || !aside.current) return [];
    return [slideX(aside.current, opening ? '100%' : '0%', opening ? '0%' : '100%', duration)];
  });
  const present = presence !== 'closed';

  return (
    <div
      ref={frame}
      className="shell-split"
      data-docked={!sheet && presence === 'open' ? '' : undefined}
      data-sheet={sheet ? '' : undefined}
      style={{ '--panel-live': `${width}px` } as CSSProperties}
    >
      <div className="shell-split-main">{children}</div>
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
          {!sheet && presence === 'open' && (
            <Splitter
              className="shell-panel-grip"
              label={s.resizePanel}
              pane="after"
              value={width}
              onValueChange={setDragged}
              onCommit={(next) => {
                setDragged(null);
                // The default share is stored as 0, so it keeps following the card's width.
                void setSetting('workspace.panelWidth', next === auto ? 0 : next);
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

/** The glyph that opens and closes the side panel; put it in a header or in the title tools. */
export function PanelToggle() {
  const s = useStrings(shellStrings);
  const open = useSetting('workspace.panelOpen');
  return (
    <IconButton
      label={s.togglePanel}
      icon="panel-right"
      shortcut="shell.togglePanel"
      pressed={open}
      onClick={togglePanel}
    />
  );
}
