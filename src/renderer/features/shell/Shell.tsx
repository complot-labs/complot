import {
  type CSSProperties,
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { SECTIONS, type Section } from '../../../shared/workspace';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { Row } from '../../ui/Row';
import { Splitter } from '../../ui/Splitter';
import { ShellBackdrop } from '../motif/backdrop/ShellBackdrop';
import { openSettings } from '../settings/dialog-store';
import { ToolUpdateRows, useRowsInSight } from '../toolUpdates';
import './commands';
import { afterFirstPicture } from './first-picture';
import { clipLeft, slideX, tokenMs, tokenPx, usePresence, windowShown } from './motion';
import { SectionContext } from './section-context';
import { useSectionSlots } from './sections';
import { closeSidebarSheet, shellInternals, shellState } from './state';
import { shellStrings } from './strings';
import { TitleBar } from './TitleBar';

const SIDEBAR = { min: 208, max: 420, default: 264 } as const;
const NARROW = '(width < 720px)';

/**
 * The window: a title bar over the sidebar (on the window layer) and the
 * content card. Each section keeps its own sidebar and main area; the one the
 * window opens in is mounted first, the others once the window is at rest, and
 * each stays mounted, hidden, so switching finds it exactly as it was left.
 */
export function Shell() {
  const s = useStrings(shellStrings);
  const active = useSetting('workspace.section');
  const collapsed = useSetting('workspace.sidebarCollapsed');
  const storedWidth = useSetting('workspace.sidebarWidth');
  const { narrow, sheetOpen, yielded } = useStore(shellState);
  const [width, setWidth] = useState(storedWidth);
  const [seenStored, setSeenStored] = useState(storedWidth);
  if (seenStored !== storedWidth) {
    setSeenStored(storedWidth);
    setWidth(storedWidth);
  }

  const root = useRef<HTMLDivElement>(null);
  const visited = useRef(new Set<Section>());
  visited.current.add(active);
  // Once the window shows the section it opened in, the others are drawn behind it while it
  // rests: a change of section finds its screen made, never built from nothing as it slides in.
  // Drawn in a transition: in slices between frames, never one long stop the person could feel.
  const [allMade, setAllMade] = useState(false);
  useEffect(() => afterFirstPicture(() => startTransition(() => setAllMade(true))), []);

  // The window under 720 px: the sidebar becomes a sheet over the card.
  useLayoutEffect(() => {
    const query = window.matchMedia(NARROW);
    const apply = (): void => shellInternals.patch({ narrow: query.matches, sheetOpen: false });
    apply();
    shellInternals.patch({ mounted: true });
    query.addEventListener('change', apply);
    return () => {
      query.removeEventListener('change', apply);
      shellInternals.patch({ mounted: false, sheetOpen: false });
    };
  }, []);

  // Section switch: the one that leaves stays on screen while the two cross.
  const [leaving, setLeaving] = useState<{ from: Section; to: Section } | null>(null);
  const [shown, setShown] = useState(active);
  if (shown !== active) {
    setShown(active);
    const crossing = windowShown() && tokenMs('--dur-swap') > 0;
    setLeaving(crossing ? { from: shown, to: active } : null);
  }
  useEffect(() => {
    if (leaving === null) return;
    const timer = setTimeout(() => setLeaving(null), tokenMs('--dur-swap'));
    return () => clearTimeout(timer);
  }, [leaving]);
  const direction =
    leaving === null || SECTIONS.indexOf(leaving.to) > SECTIONS.indexOf(leaving.from) ? 1 : -1;

  // The sidebar slides; the card's layout commits under it (docs/design.md §2.5).
  const open = narrow ? sheetOpen : !collapsed && !yielded;
  // The tools' update rows sit at the foot of the column: in sight, no notice repeats them.
  useRowsInSight(open);
  const presence = usePresence(open, narrow, (opening) => {
    const duration = tokenMs('--dur-slide');
    const shell = root.current;
    const aside = shell?.querySelector<HTMLElement>(
      '.shell-section:not([hidden]) > .shell-sidebar',
    );
    if (duration === 0 || !windowShown() || !shell || !aside) return [];
    if (narrow) {
      // The sheet floats one gap from the edge and casts a shadow: it leaves a little further than its width.
      return [slideX(aside, opening ? '-110%' : '0%', opening ? '0%' : '-110%', duration)];
    }
    // Docked, the card starts where the sidebar ends; undocked, one gap from the window edge.
    const covered = aside.offsetWidth - tokenPx('--card-gap');
    const animations = [
      slideX(aside, opening ? '-100%' : '0%', opening ? '0%' : '-100%', duration),
    ];
    for (const element of shell.querySelectorAll(
      '.shell-card, .shell-section:not([hidden]) > .shell-main',
    )) {
      animations.push(clipLeft(element, opening ? 0 : covered, opening ? covered : 0, duration));
    }
    return animations;
  });
  const present = presence !== 'closed';
  const docked = !narrow && presence === 'open';

  // The sheet closes on Escape.
  useEffect(() => {
    if (!narrow || !sheetOpen) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) closeSidebarSheet();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [narrow, sheetOpen]);

  return (
    <div
      ref={root}
      className="shell"
      data-docked={docked ? '' : undefined}
      data-narrow={narrow ? '' : undefined}
      style={{ '--sidebar-live': `${width}px`, '--dir': direction } as CSSProperties}
    >
      {/* The translucent window's living background, behind everything in the shell. */}
      <ShellBackdrop />
      <TitleBar />
      <div className="shell-body">
        <div className="shell-card" data-main-area="" />
        {SECTIONS.filter((section) => allMade || visited.current.has(section)).map((section) => (
          <SectionFrame
            key={section}
            section={section}
            phase={
              leaving === null
                ? section === active
                  ? 'shown'
                  : 'hidden'
                : section === leaving.to
                  ? 'in'
                  : section === leaving.from
                    ? 'out'
                    : 'hidden'
            }
            sidebarPresent={present}
            settingsLabel={s.settings}
            sidebarLabel={s.sidebar}
          />
        ))}
        {narrow && present && (
          <button
            type="button"
            className="shell-scrim"
            data-open={sheetOpen ? '' : undefined}
            tabIndex={-1}
            aria-label={s.toggleSidebar}
            onClick={closeSidebarSheet}
          />
        )}
        {docked && (
          <Splitter
            className="shell-sidebar-grip"
            label={s.resizeSidebar}
            value={width}
            onValueChange={setWidth}
            onCommit={(next) => void setSetting('workspace.sidebarWidth', next)}
            min={SIDEBAR.min}
            max={SIDEBAR.max}
            defaultValue={SIDEBAR.default}
            snap={[SIDEBAR.default]}
            collapseAfter={72}
            onCollapse={() => {
              setWidth(storedWidth);
              void setSetting('workspace.sidebarCollapsed', true);
            }}
          />
        )}
      </div>
    </div>
  );
}

interface SectionFrameProps {
  readonly section: Section;
  readonly phase: 'shown' | 'hidden' | 'in' | 'out';
  readonly sidebarPresent: boolean;
  readonly settingsLabel: string;
  readonly sidebarLabel: string;
}

function SectionFrame({
  section,
  phase,
  sidebarPresent,
  settingsLabel,
  sidebarLabel,
}: SectionFrameProps) {
  const { sidebar: Sidebar, sidebarFoot: Foot, main: Main } = useSectionSlots(section);
  return (
    // Everything drawn in a section knows which: its side panel is its own (`panelKeys`).
    <SectionContext value={section}>
      <section
        id={`section-${section}`}
        role="tabpanel"
        aria-labelledby={`section-tab-${section}`}
        data-section={section}
        data-phase={phase === 'in' || phase === 'out' ? phase : undefined}
        hidden={phase === 'hidden'}
        className="shell-section"
      >
        <aside className="shell-sidebar" aria-label={sidebarLabel} hidden={!sidebarPresent}>
          <div className="shell-sidebar-content">{Sidebar !== undefined && <Sidebar />}</div>
          {/* The same in every section: drawn once, by the section on screen. */}
          {(phase === 'shown' || phase === 'in') && <ToolUpdateRows />}
          <div className="shell-sidebar-foot">
            <Row
              className="shell-gear"
              icon="settings"
              title={settingsLabel}
              onClick={() => openSettings()}
            />
            {Foot !== undefined && <Foot />}
          </div>
        </aside>
        <main className="shell-main">{Main !== undefined && <Main />}</main>
      </section>
    </SectionContext>
  );
}
