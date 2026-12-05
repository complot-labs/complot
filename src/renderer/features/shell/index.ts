import {
  closeSidebarSheet,
  registerSection,
  showSection,
  togglePanel,
  toggleSidebar,
} from './state';

/**
 * The window shell's public surface.
 *
 *   import { shell, SidePanelFrame, PanelToggle, useSectionVisible } from '../shell';
 *
 *   shell.registerSection({ id: 'code', sidebar, main, titleTools, breadcrumb, sidebarFoot });
 */
export const shell = {
  registerSection,
  showSection,
  toggleSidebar,
  closeSidebarSheet,
  togglePanel,
};

export {
  PanelHead,
  PanelToggle,
  SidePanelFrame,
  type SidePanelFrameProps,
} from './SidePanelFrame';
export { useSectionVisible } from './sections';
export type { SectionRegistration } from './state';
