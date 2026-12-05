import { useHostStatus } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { getSetting, setSetting } from '../../lib/settings';
import { IconButton } from '../../ui/IconButton';
import { SettingsGlyph, SidebarGlyph } from '../../ui/icons';
import { openSettings } from '../settings/dialog-store';
import { SectionSwitch } from './SectionSwitch';
import { shellStrings } from './strings';

/**
 * The window's title bar. The whole bar is a native drag region (double-click
 * maximizes, Snap works); the caption buttons are the system's own, drawn in
 * the overlay on the right, which `caption-safe` keeps clear.
 */
export function TitleBar() {
  const s = useStrings(shellStrings);
  const status = useHostStatus();
  return (
    <header className="app-drag caption-safe flex h-(--titlebar-h) shrink-0 items-center gap-4 ps-8">
      <IconButton
        label={s.toggleSidebar}
        onClick={() =>
          void setSetting('workspace.sidebarCollapsed', !getSetting('workspace.sidebarCollapsed'))
        }
      >
        <SidebarGlyph />
      </IconButton>
      <SectionSwitch />
      <div className="min-w-0 flex-1" />
      {status === 'disconnected' && (
        <span role="status" className="truncate text-meta text-warn">
          {s.reconnecting}
        </span>
      )}
      <IconButton label={s.settings} onClick={() => openSettings()}>
        <SettingsGlyph />
      </IconButton>
    </header>
  );
}
