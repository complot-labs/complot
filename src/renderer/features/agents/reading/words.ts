/**
 * The words of a turn's work: the one line a closed group is, and the line of
 * the step under way. Made from the steps themselves (the sites, files and
 * commands they touched), in the screen's language.
 */

import type { Language } from '../../../../shared/i18n';
import type { ToolCall } from '../../../../shared/sessions';
import { actionName, appStepSpanish } from '../../../../shared/wording';
import type { WorkNode } from '../../thread';
import { ownCall, siteOf } from '../tool-words';
import type { Phrase } from './fold';
import type { ReadingStrings } from './strings';

/** A tool the app has no words of its own for, named as a step row names it. */
export function toolLabel(tool: ToolCall, language: Language): string {
  return (language === 'es' ? appStepSpanish(tool.name) : null) ?? actionName(tool.name);
}

function many(things: readonly string[], one: (thing: string) => string, w: ReadingStrings) {
  const [first, second] = things;
  if (first === undefined) return null;
  if (second === undefined) return one(first);
  return one(things.length === 2 ? w.both(first, second) : w.sitesMore(first, things.length - 1));
}

/** One phrase in words, and whether it starts with a name (which keeps its capital in a list). */
export function phraseWords(
  phrase: Phrase,
  w: ReadingStrings,
): { readonly text: string; readonly named: boolean } {
  const plain = (text: string) => ({ text, named: false });
  const only = phrase.things.length === 1 ? (phrase.things[0] ?? null) : null;
  switch (phrase.kind) {
    case 'browse':
      return plain(many(phrase.things, w.browsed, w) ?? w.usedBrowser);
    case 'fetch':
      return plain(many(phrase.things, w.fetched, w) ?? w.fetched(w.files(phrase.count)));
    case 'edit':
      return plain(w.edited(only ?? w.files(Math.max(phrase.things.length, phrase.count))));
    case 'read':
      return plain(w.read(only ?? w.files(Math.max(phrase.things.length, phrase.count))));
    case 'run':
      return plain(w.ran(only ?? w.commands(phrase.count)));
    case 'search':
      return plain(only === null ? w.searchedTimes(phrase.count) : w.searchedFor(only));
    case 'memory':
      return plain(w.checkedMemory);
    case 'remember':
      return plain(w.savedMemory);
    case 'routines':
      return plain(w.workedRoutines);
    case 'watches':
      return plain(w.workedWatches);
    case 'team':
      return plain(w.checkedTeam);
    case 'plan':
      return plain(w.updatedPlan);
    case 'think':
      return plain(w.thoughtOver);
    case 'app':
    case 'other':
      return { text: phrase.label ?? '', named: true };
  }
}

/**
 * What a closed group did, in one line: its first two phrases ("Browsed shop.example and
 * read notes.md"). `null` when the steps did nothing the line can name.
 */
export function summaryWords(phrases: readonly Phrase[], w: ReadingStrings): string | null {
  const [first, second] = phrases
    .map((phrase) => phraseWords(phrase, w))
    .filter((words) => words.text !== '');
  if (first === undefined) return null;
  if (second === undefined) return first.text;
  // Two steps of one app name it once: "Mail: list messages and read message".
  const app = /^([^:]+): /.exec(first.text)?.[1];
  if (first.named && second.named && app !== undefined && second.text.startsWith(`${app}: `)) {
    return w.both(first.text, second.text.slice(app.length + 2));
  }
  const rest = second.named
    ? second.text
    : `${second.text.charAt(0).toLocaleLowerCase()}${second.text.slice(1)}`;
  return w.both(first.text, rest);
}

const READS = new Set(['read', 'text', 'find', 'screenshot']);

/**
 * The step under way, in a few words: what it does and where ("Reading shop.example").
 * `site` is the page the steps before it were on; `other` names any other step.
 */
export function liveWords(
  node: WorkNode,
  site: string | null,
  w: ReadingStrings,
  other: (tool: ToolCall) => string,
): string {
  const { item } = node;
  if (item.kind === 'reasoning') return w.thinking;
  if (item.kind !== 'tool') return w.thinking;
  const own = ownCall(item.tool.name);
  if (own?.toolset !== 'browser') return other(item.tool);
  let where = site;
  if (own.tool === 'navigate' && item.tool.detail?.type === 'generic') {
    try {
      const input = JSON.parse(item.tool.detail.input) as { url?: unknown };
      where = siteOf(input.url) ?? where;
    } catch {
      // Not a call the app made: the place it was on stands.
    }
  }
  if (own.tool === 'navigate') return where === null ? w.openingPage : w.opening(where);
  if (own.tool === 'tabs') return w.changingPages;
  if (own.tool === 'wait') return where === null ? w.waitingPage : w.waitingFor(where);
  if (READS.has(own.tool)) return where === null ? w.readingPage : w.reading(where);
  return where === null ? w.workingPage : w.workingOn(where);
}
