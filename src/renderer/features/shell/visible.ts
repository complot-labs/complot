import type { Section } from '../../../shared/workspace';
import { useSetting } from '../../lib/settings';
import { useWindowVisibility } from '../../lib/visibility';

/**
 * True while a section is the one on screen and the window is visible. A
 * hidden section stays mounted: use this to stop its timers, polling and
 * drawing until it is shown again.
 *
 * It lives apart from the section slots on purpose: the shell's public surface
 * must not import the registry of sections, because every section imports the
 * shell to register itself.
 */
export function useSectionVisible(section: Section): boolean {
  const active = useSetting('workspace.section');
  const windowVisible = useWindowVisibility() === 'visible';
  return windowVisible && active === section;
}
