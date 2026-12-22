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
 *
 * Beside the terminals of a project the panel is the project's (`projectContext`), and a tab of it
 * can stand among them: the Terminals view answers for its screen with `registerDeskDoor`, and
 * draws a tab with `DockTabBody` or a whole leaf of `useTabLeaves` (`features/dock/TabLeaf`, apart
 * so that a window that never shows them does not read them at its start).
 */
export {
  closeTab,
  frontTab,
  moveTabToGrid,
  moveTabToPanel,
  openTab,
  rememberTab,
  settleTabs,
  showKind,
  showTab,
} from './actions';
export { leaveToPanel, projectContext, showServed } from './desk';
export { type DeskDoor, readTabLeaf, registerDeskDoor, tabLeaf } from './door';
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
