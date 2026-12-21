import { fold, matchesIn, plainText, wordsOf } from '../../shared/find';
import type { Item, Thread } from '../../shared/sessions';
import type { FoundItem, FoundWords } from '../../shared/work';

/**
 * Finding words in conversations, read straight from where they are kept: no index to build at a
 * launch or to keep in step. The database is asked per conversation, the latest worked in first,
 * for the messages and answers that may hold the words; what it returns is read here with accents
 * and capitals set aside. Between conversations the host goes on with everything else.
 */

/** Conversations with a match that one search returns. */
const FOUND_MAX = 30;
/** What is said around a match: little before it, so the match itself shows in a narrow list. */
const BEFORE = 14;
const AFTER = 90;

const ACCENTED: Readonly<Record<string, true>> = Object.fromEntries(
  [...'aeiouncy'].map((letter) => [letter, true]),
) as Record<string, true>;

/**
 * The pattern the database compares a stored message with. A letter that may carry an accent
 * matches any one letter there, so nothing is missed; what comes back is then compared in full.
 */
export function likePattern(word: string): string {
  let pattern = '';
  for (const letter of fold(word)) {
    // Outside plain letters the database tells capitals apart, which a person does not.
    if (ACCENTED[letter] === true || letter > '\u007f') pattern += '_';
    else if (letter === '%' || letter === '_') pattern += `\\${letter}`;
    // Quotes and the like are written another way inside the stored text.
    else if (letter === '"' || letter === '\\' || letter < ' ') pattern += '%';
    else pattern += letter;
  }
  return `%${pattern}%`;
}

type Words = Extract<Item, { kind: 'user' | 'text' }>;

const isWords = (item: Item): item is Words =>
  (item.kind === 'user' && (item.origin === undefined || item.origin === null)) ||
  item.kind === 'text';

export interface FindSource {
  readonly threads: () => readonly Thread[];
  /** Messages and answers of a conversation that match every pattern, newest first. */
  readonly items: (threadId: string, patterns: readonly string[], limit: number) => readonly Item[];
  /** Whether a later search took this one's place. */
  readonly over: () => boolean;
}

const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export async function findWords(source: FindSource, query: string): Promise<FoundWords[]> {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const patterns = words.map(likePattern);
  const found: FoundWords[] = [];
  let at = 0;
  for (const thread of source.threads()) {
    // The database answers on this thread: every few conversations the rest of the host has a turn.
    if (++at % 4 === 0) await breathe();
    if (source.over() || found.length >= FOUND_MAX) break;
    for (const item of source.items(thread.id, patterns, 40)) {
      if (!isWords(item)) continue;
      const line = around(plainText(item.text), words);
      if (line === null) continue;
      found.push({
        threadId: thread.id,
        itemId: item.id,
        seq: item.seq,
        at: item.at,
        by: item.kind === 'user' ? 'person' : 'agent',
        ...line,
      });
      break;
    }
  }
  return found;
}

/** The line around the first place that holds the words; null when one of them is not there. */
export function around(
  text: string,
  words: readonly string[],
): { before: string; match: string; after: string } | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  // The words together, as typed, are the better place; else the first of them, all being there.
  const whole = matchesIn(flat, words.join(' '))[0];
  const each = words.map((word) => matchesIn(flat, word)[0]);
  if (whole === undefined && each.some((match) => match === undefined)) return null;
  const match = whole ?? each[0];
  if (match === undefined) return null;
  let from = Math.max(0, match.start - BEFORE);
  if (from > 0) {
    const space = flat.indexOf(' ', from);
    if (space >= 0 && space < match.start) from = space + 1;
  }
  return {
    before: `${from > 0 ? '… ' : ''}${flat.slice(from, match.start)}`,
    match: flat.slice(match.start, match.end),
    after: flat.slice(match.end, match.end + AFTER),
  };
}

/** Every message and answer of one conversation that holds the query as it is written, in order. */
export function findInThread(items: readonly Item[], query: string): FoundItem[] {
  const found: FoundItem[] = [];
  for (const item of items) {
    if (!isWords(item)) continue;
    const count = matchesIn(plainText(item.text), query.trim()).length;
    if (count > 0) found.push({ itemId: item.id, seq: item.seq, count });
  }
  return found.sort((a, b) => a.seq - b.seq);
}
