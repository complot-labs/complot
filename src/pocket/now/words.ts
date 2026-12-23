import type { ThreadStrings } from '../../renderer/features/thread/strings';
import { pathsFromFolder } from '../../shared/paths';
import type { Item } from '../../shared/sessions';
import { actionName, repeatsAction } from '../../shared/wording';

/** What a turn is at, in one line: the step's own name and what it is about. */
export function stepWords(item: Item | null, cwd: string | null, t: ThreadStrings): string | null {
  if (item === null) return null;
  if (item.kind === 'reasoning') return t.thinking;
  if (item.kind === 'text') return t.writing;
  if (item.kind !== 'tool') return null;
  const { name, title } = item.tool;
  const said = pathsFromFolder(title, cwd).split('\n')[0] ?? '';
  return repeatsAction(name, title) || said === ''
    ? actionName(name)
    : `${actionName(name)} ${said}`;
}
