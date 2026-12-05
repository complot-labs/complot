import type { Section } from '../../../shared/workspace';
import { useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { useWindowVisibility } from '../../lib/visibility';
import { workspaces } from '../../registries/workspaces';
import { type SectionRegistration, shellState } from './state';

/** A section's slots: what it registered with the shell, over what the static registry lists. */
export function useSectionSlots(section: Section): SectionRegistration {
  const registered = useStore(shellState).sections[section];
  const listed = workspaces[section];
  return {
    id: section,
    sidebar: registered?.sidebar ?? listed.Sidebar,
    main: registered?.main ?? listed.Main,
    ...pick('sidebarFoot', registered?.sidebarFoot ?? listed.SidebarFoot),
    ...pick('breadcrumb', registered?.breadcrumb ?? listed.Breadcrumb),
    ...pick('titleTools', registered?.titleTools ?? listed.TitleTools),
  };
}

function pick<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

/**
 * True while a section is the one on screen and the window is visible. A
 * hidden section stays mounted: use this to stop its timers, polling and
 * drawing until it is shown again.
 */
export function useSectionVisible(section: Section): boolean {
  const active = useSetting('workspace.section');
  const windowVisible = useWindowVisibility() === 'visible';
  return windowVisible && active === section;
}
