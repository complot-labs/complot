/**
 * What OpenCode adds to its tool calls, as seen on the wire: the first report
 * of a call carries the tool's own name (`bash`, `read`, `edit`) as its
 * title; later updates replace the title with the command or the path.
 */

import { isPageServer } from '../../../../shared/tools.ts';
import type { ToolHooks } from '../acp/tools.ts';

export const openCodeToolHooks: ToolHooks = {
  name: (fields, previous) => {
    if (previous !== null) return previous;
    const title = typeof fields.title === 'string' ? fields.title.trim() : '';
    return /^[a-z][a-z0-9_-]*$/i.test(title) ? title : null;
  },
  category: (_fields, name) => {
    if (name === 'todowrite') return 'todo';
    if (name === 'task') return 'agent';
    // OpenCode names a server's tool `<server>_<tool>`: the app's page tools are the browser's.
    const cut = name.indexOf('_');
    if (cut > 0 && isPageServer(name.slice(0, cut))) return 'browser';
    return null;
  },
};
