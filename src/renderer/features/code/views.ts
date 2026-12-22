import type { CodeViewId } from '../../../shared/code';
import { getSetting, setSetting } from '../../lib/settings';
import { currentPlace, onPlace, placeOf } from '../shell/place';
import { activeThread } from './workbench';

/*
 * Code's two views of the same projects: Chat, the threads, and Terminals, the coding tools
 * themselves. Code opens on the one it was left on. It imports no interface code.
 */

/** Shows a view of Code; the section itself is the shell's to show. */
export function showView(view: CodeViewId): void {
  if (getSetting('code.view') !== view) void setSetting('code.view', view);
}

/** Puts one of the two views on screen, whatever is there now. */
export function openView(view: CodeViewId): void {
  showView(view);
  if (getSetting('workspace.section') !== 'code') void setSetting('workspace.section', 'code');
}

/** From Chat to Terminals and back; from Agents, to the view Code was left on. */
export function switchView(): void {
  const place = currentPlace();
  if (place === 'agents') openView(getSetting('code.view'));
  else showView(place === 'terminals' ? 'chat' : 'terminals');
}

let following = false;

/** What the side panel is about follows the view on screen. Safe to call more than once. */
export function followViews(): void {
  if (following) return;
  following = true;
  const read = (): void => activeThread.onDesk(placeOf('code') === 'terminals');
  read();
  onPlace(read);
}
