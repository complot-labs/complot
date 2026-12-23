import { useLayoutEffect, useRef } from 'react';
import { useHostStatus } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { titlePresence } from '../../registries/workspaces';
import { IconButton } from '../../ui/IconButton';
import { watchToastSlot } from '../../ui/toast-slot';
import { openSettings } from '../settings/dialog-store';
import { usePlace } from './place';
import { SectionSwitch } from './SectionSwitch';
import { keepKeys } from './SidePanelFrame';
import { SectionContext } from './section-context';
import { useSectionSlots } from './sections';
import { shellState, toggleSidebar } from './state';
import { shellStrings } from './strings';

/**
 * The window's title bar, 40 px. The whole bar is a native drag region
 * (double-click maximizes, Snap works); its controls opt out. The caption
 * buttons are the system's own, drawn in the overlay on the right, which
 * `caption-safe` keeps clear.
 *
 * Left to right: sidebar toggle · Code | Agents · the section's breadcrumb,
 * centered in what is left · what is present in every section · the
 * section's tools · the caption buttons.
 *
 * The one toast stands between the section switch and the tools (`ui/toast-slot.ts`): what is
 * free of the bar at that moment, a gap away from what stands at either end.
 */
export function TitleBar() {
  const s = useStrings(shellStrings);
  const status = useHostStatus();
  const section = useSetting('workspace.section');
  const place = usePlace();
  const collapsed = useSetting('workspace.sidebarCollapsed');
  const { mounted, narrow, sheetOpen, yielded } = useStore(shellState);
  const { breadcrumb: Breadcrumb, titleTools: TitleTools } = useSectionSlots(section);
  // Settings lives at the foot of the sidebar; it moves up here whenever that foot is not on screen.
  const sidebarShown = mounted && (narrow ? sheetOpen : !collapsed && !yielded);
  const tools = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const end = tools.current;
    const start = end?.previousElementSibling;
    return end !== null && start instanceof HTMLElement ? watchToastSlot(start, end) : undefined;
  }, []);
  return (
    <header className="shell-titlebar app-drag caption-safe">
      {/* First in the bar: its drag region covers the whole strip, and a later box wins (shell.css). */}
      <div className="shell-crumbs">
        {mounted && Breadcrumb !== undefined && (
          <SectionContext value={place}>
            <Breadcrumb />
          </SectionContext>
        )}
      </div>
      <IconButton
        className="ui-glass"
        label={s.toggleSidebar}
        icon="panel-left"
        shortcut="shell.toggleSidebar"
        aria-expanded={mounted ? sidebarShown : undefined}
        onMouseDown={keepKeys}
        onClick={toggleSidebar}
      />
      <SectionSwitch />
      <div className="shell-tools" ref={tools}>
        {status === 'disconnected' && (
          <span role="status" className="shell-status">
            {s.reconnecting}
          </span>
        )}
        {mounted && titlePresence.map((Presence) => <Presence key={Presence.name} />)}
        {mounted && TitleTools !== undefined && (
          // A section's tools in the bar act on its own side panel, as everything drawn in it does.
          <SectionContext value={place}>
            <TitleTools />
          </SectionContext>
        )}
        {!sidebarShown && (
          <IconButton
            className="shell-gear ui-glass"
            label={s.settings}
            icon="settings"
            shortcut="settings.open"
            onClick={() => openSettings()}
          />
        )}
      </div>
    </header>
  );
}
