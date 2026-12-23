import type { DeskEarlier, DeskTerminal, DeskTool, DeskToolId } from '../../../shared/desk';
import type { Ask } from './state';

/** A conversation that can go on in a place: one of a closed terminal, or one of the tool's own. */
export interface Resumable {
  readonly key: string;
  readonly tool: DeskToolId | null;
  /** Null: it has no name. */
  readonly title: string | null;
  readonly at: number | null;
  readonly ask: Ask;
}

/** Over this many, a field finds one. */
export const FIND_ABOVE = 8;

/** Everything that can go on in a project, newest first; what says no time, last. */
export function resumables(
  closed: readonly DeskTerminal[],
  earlier: readonly DeskEarlier[],
): Resumable[] {
  return [
    ...closed.map(
      (terminal): Resumable => ({
        key: terminal.id,
        tool: terminal.tool,
        title: terminal.title,
        at: terminal.activeAt,
        ask: { kind: 'reopen', terminal },
      }),
    ),
    ...earlier.map(
      ({ tool, conversation, title, updatedAt }): Resumable => ({
        key: `${tool}/${conversation}`,
        tool,
        title,
        at: updatedAt,
        ask: { kind: 'open', tool, worktree: false, earlier: { conversation, title } },
      }),
    ),
  ].sort((a, b) => (b.at ?? -1) - (a.at ?? -1));
}

const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The ones whose name or tool has every word of what was typed. */
export function findResumable(
  all: readonly Resumable[],
  tools: readonly DeskTool[],
  query: string,
): readonly Resumable[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return all;
  return all.filter(({ title, tool }) => {
    const name = tools.find((one) => one.id === tool)?.name ?? '';
    const text = fold(`${title ?? ''} ${name}`);
    return words.every((word) => text.includes(word));
  });
}
