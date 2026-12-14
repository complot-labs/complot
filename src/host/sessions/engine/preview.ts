import { addsTo } from '../../../shared/said';
import type { Item } from '../../../shared/sessions';
import { appServerName } from '../../../shared/tools';

/** The app's own `notify` (`mcp__complot-person__notify`, `complot-person.notify`…). */
const NOTIFY = new RegExp(`${appServerName('person')}[._/:]+notify$`);

/** The words each finished notification of a turn told the person, in order. */
function toldIn(toolItems: readonly Item[]): string[] {
  return toolItems.flatMap((item) => {
    if (item.kind !== 'tool' || item.tool.status !== 'done' || !NOTIFY.test(item.tool.name)) {
      return [];
    }
    const { detail } = item.tool;
    if (detail?.type !== 'generic' || detail.input === undefined) return [];
    try {
      const value: unknown = JSON.parse(detail.input);
      const text = (value as { text?: unknown } | null)?.text;
      return typeof text === 'string' && text.trim() !== '' ? [text.trim()] : [];
    } catch {
      return [];
    }
  });
}

/**
 * What the list of conversations shows for a turn that ended: its last words, unless they only
 * said again what its notification told the person. The conversation folds such words behind
 * the notification's line (the news, said once), so the list shows that line instead: never
 * words the conversation does not draw. `''` when the turn said nothing.
 */
export function turnPreview(lastText: string, toolItems: readonly Item[]): string {
  const told = toldIn(toolItems);
  if (told.length === 0 || addsTo(lastText, told)) return lastText;
  return told.at(-1) ?? lastText;
}
