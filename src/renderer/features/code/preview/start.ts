import { host } from '../../../lib/host';
import { openTab, showTab } from '../../dock/actions';
import type { ThreadContext } from '../workbench';
import type { PreviewStartInfo } from './tab-state';

/**
 * Runs a web project's own script in a terminal tab the person sees and can
 * stop, and keeps the tab that asked in front: it shows the page once the
 * server answers. Returns the terminal's id.
 */
export async function startServer(
  context: ThreadContext,
  tabId: string,
  start: Pick<PreviewStartInfo, 'root' | 'script'>,
): Promise<string> {
  const info = await host.call('terminal.runScript', {
    root: start.root,
    name: start.script,
    owner: context.threadId,
  });
  openTab(context, 'terminal', { sessions: [info.id] }, { intent: null });
  showTab(context, tabId, null);
  return info.id;
}
