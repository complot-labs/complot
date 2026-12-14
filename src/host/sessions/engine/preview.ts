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

/** A routine or a watch a turn ended, as its line in the conversation says it. */
export interface Ended {
  readonly name: string;
  readonly reason: string;
  /** The line in words: "Order check ended: every order arrived". */
  readonly text: string;
}

/**
 * What the list of conversations shows for a turn that ended: its last words, unless they only
 * said again what its notification told the person, or what the end of a routine it ended
 * said. The conversation folds such words behind that line (the news, said once; the end beats
 * the notification), so the list shows the line instead: never words the conversation does not
 * draw. `''` when the turn said nothing.
 */
export function turnPreview(
  lastText: string,
  toolItems: readonly Item[],
  ends: readonly Ended[] = [],
): string {
  const told = toldIn(toolItems);
  const end = ends.at(-1);
  if (end !== undefined) {
    const said = [...told, ...ends.map((entry) => `${entry.name}. ${entry.reason}`)];
    return lastText !== '' && addsTo(lastText, said, true) ? lastText : end.text;
  }
  if (told.length === 0 || addsTo(lastText, told)) return lastText;
  return told.at(-1) ?? lastText;
}
