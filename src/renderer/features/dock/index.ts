/**
 * The side panel of the Code section: the tab system and its Files, Terminal
 * and Browser tabs.
 *
 *   import { registerDock } from 'features/dock';
 *   registerDock();   // once, when the Code section loads
 *
 * Another feature adds a tab kind through the seam and asks the panel to show
 * something the same way (`features/code/workbench`):
 *
 *   registerPanelTab({ id: 'changes', title, icon, order: 10, when, Component });
 *   panel.open({ kind: 'file', path: 'src/app.ts', line: 12 });
 *
 * A kind that opens several tabs, names them itself or guards their closing
 * registers with `registerDockKind` instead, which adds those extras.
 */
export {
  closeTab,
  frontTab,
  openTab,
  rememberTab,
  showKind,
  showTab,
} from './actions';
export { useIntent } from './hooks';
export {
  type DockKindExtra,
  type DockTabProps,
  type Route,
  registerDockKind,
  type TabLook,
  type TabMark,
} from './kinds';
export { registerDock } from './register';
export type { Intent } from './store';
