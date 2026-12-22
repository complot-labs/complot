import { runInSight } from '../../dock/run';
import type { ThreadContext } from '../workbench';
import type { PreviewStartInfo } from './tab-state';

/**
 * Runs a web project's own script in a terminal the person sees and can stop,
 * and keeps the tab that asked in front: it shows the page once the server
 * answers. Returns the terminal's id.
 */
export function startServer(
  context: ThreadContext,
  tabId: string,
  start: Pick<PreviewStartInfo, 'root' | 'script'>,
): Promise<string> {
  return runInSight(context, { root: start.root, what: { script: start.script } }, tabId);
}
