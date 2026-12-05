import type { ComposerCommand, FileHit, MentionChip } from '../types';
import {
  type EditorState,
  insertChips,
  isCollapsed,
  newChipId,
  OPENERS,
  replaceSelection,
  SLOT,
  textDoc,
} from './doc';

/**
 * The two menus the text opens: `@` for files and folders, `/` for commands.
 * A trigger is found by looking back from the caret; it closes as soon as the
 * text stops looking like one.
 */

export interface Trigger {
  readonly kind: 'mention' | 'command';
  /** Offset of the `@` or `/`. */
  readonly start: number;
  /** What was typed after it, up to the caret. */
  readonly query: string;
}

/** How far back a trigger is looked for. A longer word is not a query. */
const REACH = 160;

function isBreak(char: string): boolean {
  return char === ' ' || char === '\n' || char === '\t' || char === SLOT;
}

export function findTrigger(state: EditorState): Trigger | null {
  if (!isCollapsed(state.sel)) return null;
  const { text } = state.doc;
  const at = state.sel.focus;
  let start = at;
  while (start > 0 && !isBreak(text[start - 1] as string)) {
    if (at - start >= REACH) return null;
    start--;
  }
  // A mention may follow an opening bracket or quote: (@src/app.ts)
  let head = start;
  while (head < at && OPENERS.has(text[head] as string)) head++;
  const sign = text[head];
  if (sign === '@') {
    return { kind: 'mention', start: head, query: text.slice(head + 1, at) };
  }
  // A command starts its line and is one word: a path such as /usr/bin is not one.
  if (sign === '/' && head === start && (start === 0 || text[start - 1] === '\n')) {
    const query = text.slice(start + 1, at);
    return query.includes('/') ? null : { kind: 'command', start, query };
  }
  return null;
}

/** Two readings of the same trigger: the menu stays as it is, only the query moved on. */
export function sameTrigger(a: Trigger | null, b: Trigger | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.start === b.start && a.query === b.query;
}

function commandRank(command: ComposerCommand, query: string): number {
  const name = command.name.toLowerCase();
  if (name.startsWith(query)) return 0;
  // The start of a later word: "pr" finds "review-pr" and "git:pr".
  const inner = name.indexOf(query);
  if (inner > 0 && /[^a-z0-9]/.test(name[inner - 1] as string)) return 1;
  if (inner > 0) return 2;
  const title = command.title?.toLowerCase() ?? '';
  if (title.startsWith(query) || title.includes(` ${query}`)) return 3;
  return -1;
}

/** Commands that match what was typed after the slash, best first, the given order otherwise. */
export function filterCommands(
  commands: readonly ComposerCommand[],
  query: string,
): readonly ComposerCommand[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === '') return commands;
  return commands
    .map((command, index) => ({ command, index, rank: commandRank(command, wanted) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.command);
}

export function mentionChip(hit: FileHit): MentionChip {
  return { kind: 'mention', id: newChipId(), path: hit.path, name: hit.name, folder: hit.folder };
}

/** The typed `@query` becomes the chip of the picked file. */
export function acceptMention(state: EditorState, trigger: Trigger, hit: FileHit): EditorState {
  const range = { anchor: trigger.start, focus: state.sel.focus };
  return insertChips({ doc: state.doc, sel: range }, [mentionChip(hit)]);
}

/** A tool's own command is written out as text, ready for its arguments. */
export function acceptCommandText(
  state: EditorState,
  trigger: Trigger,
  command: ComposerCommand,
): EditorState {
  const range = { anchor: trigger.start, focus: state.sel.focus };
  return replaceSelection({ doc: state.doc, sel: range }, textDoc(`/${command.name} `));
}

/** An app command runs at once; what was typed to find it is taken out. */
export function clearTrigger(state: EditorState, trigger: Trigger): EditorState {
  const range = { anchor: trigger.start, focus: state.sel.focus };
  return replaceSelection({ doc: state.doc, sel: range }, textDoc(''));
}
