import { isDesk, type ThreadContext } from '../code/workbench';
import { type PanelKeys, panelKeys } from '../shell/panel-keys';

/**
 * Where the open state and the width of a context's panel are kept while it is on screen: the
 * threads share one pair, the projects beside their terminals another. Read from the context
 * itself, never from what is on screen at that moment: a panel that was just left still writes.
 */
export const keysOf = (context: ThreadContext | null): PanelKeys =>
  panelKeys(context !== null && isDesk(context) ? 'terminals' : 'code');
