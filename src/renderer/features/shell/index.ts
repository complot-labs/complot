import {
  closeSidebarSheet,
  registerSection,
  showSection,
  showSidebar,
  togglePanel,
  toggleSidebar,
  yieldSidebar,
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
  showSidebar,
  toggleSidebar,
  closeSidebarSheet,
  togglePanel,
  yieldSidebar,
};

export { useHeaderNames, useNamedByHeader } from './heading';
export { currentPlace, onPlace, placeOf, usePlace } from './place';
export { PanelHead, PanelToggle, SidePanelFrame, type SidePanelFrameProps } from './SidePanelFrame';
export { isPanelOpen, usePanelOpen } from './section-context';
export type { SectionRegistration } from './state';
export { isSidebarSheetOpen } from './state';
export { sectionVisible, usePlaceVisible, useSectionVisible, useWhileVisible } from './visible';
