/** Who a message written in a room addresses, read from its text. */
import type { Agent } from '../../../../shared/agents';

/** The words that address every member, in either language. */
export const EVERYONE_WORDS: readonly string[] = ['everyone', 'todos'];

/** The word a person types after `@` to address every member: a token, not a label. */
export function everyoneWord(language: string): string {
  return language === 'es' ? 'todos' : 'everyone';
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `@` followed by one of the names, not inside a word, longest name first. */
function finder(names: readonly string[]): RegExp | null {
  const known = names.filter((name) => name.trim() !== '');
  if (known.length === 0) return null;
  const longestFirst = [...known].sort((a, b) => b.length - a.length).map(escaped);
  return new RegExp(`(^|[^\\p{L}\\p{N}_])@(${longestFirst.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
}

/**
 * The agents a text addresses with `@name`, in the order of the room, or
 * `everyone` when it says so. A name matches whatever its case.
 */
export function mentionsIn(text: string, members: readonly Agent[]): readonly string[] {
  const find = finder([...members.map((agent) => agent.name), ...EVERYONE_WORDS]);
  if (find === null) return [];
  const named = new Set<string>();
  for (const match of text.matchAll(find)) named.add((match[2] ?? '').toLowerCase());
  if (EVERYONE_WORDS.some((word) => named.has(word))) return ['everyone'];
  return members.filter((agent) => named.has(agent.name.toLowerCase())).map((agent) => agent.id);
}

export interface TextPart {
  readonly text: string;
  /** The member this part names, `everyone`, or `null` for plain words. */
  readonly mention: Agent | 'everyone' | null;
}

/** A message's text cut where it names someone, to draw the names apart. */
export function partsOf(text: string, members: readonly Agent[]): readonly TextPart[] {
  const find = finder([...members.map((agent) => agent.name), ...EVERYONE_WORDS]);
  if (find === null) return [{ text, mention: null }];
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(find)) {
    const start = (match.index ?? 0) + (match[1] ?? '').length;
    const name = (match[2] ?? '').toLowerCase();
    if (start > at) parts.push({ text: text.slice(at, start), mention: null });
    const end = start + 1 + (match[2] ?? '').length;
    parts.push({
      text: text.slice(start, end),
      mention: EVERYONE_WORDS.includes(name)
        ? 'everyone'
        : (members.find((agent) => agent.name.toLowerCase() === name) ?? null),
    });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), mention: null });
  return parts;
}
