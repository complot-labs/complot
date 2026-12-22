/**
 * An agent's first minute: until the person writes, its room is not a conversation yet. What it
 * said on arriving stands over the field, its question the largest thing on the screen, and three
 * things to hand over under it (docs/design.md §5.10).
 */
import type { Item } from '../../../../shared/sessions';

/** The longest question drawn as the headline; a longer one reads as the rest of its words. */
const MOST_ASK = 120;

export interface Hello {
  /** Who it is, in its own words. */
  readonly intro: string;
  /** What it asks first. */
  readonly ask: string;
}

/** The marks of a document, left out: its hello is read as a sentence. */
function plain(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Its words, with the question it ends in apart. */
export function helloOf(text: string): Hello {
  const said = plain(text);
  if (said === '') return { intro: '', ask: '' };
  // The last sentence begins after the last end of one, in either language's marks.
  const inner = said.slice(0, -1);
  const starts = [...inner.matchAll(/[.!?…:](?:["”»)]*)\s+(?=\S)/g)];
  const last = starts.at(-1);
  const from = last === undefined ? 0 : last.index + last[0].length;
  const end = said.slice(from);
  if (end.length <= MOST_ASK && (end.endsWith('?') || from === 0)) {
    return { intro: said.slice(0, from).trim(), ask: end };
  }
  return { intro: said, ask: '' };
}

/**
 * The conversation holds nothing but the agent's arrival: what the app asked it to say, its
 * words, and the end of a turn that went well. Anything else (a message of the person's, a
 * routine, a card, a turn that failed) is a conversation, and is drawn as one.
 */
export function isArrival(items: readonly Item[]): boolean {
  let greeted = false;
  for (const item of items) {
    switch (item.kind) {
      case 'user':
        if (item.origin?.kind !== 'greeting') return false;
        greeted = true;
        break;
      case 'text':
      case 'reasoning':
        break;
      case 'tool':
        if (item.tool.status === 'failed') return false;
        break;
      case 'turnEnd':
        if (item.summary.status !== 'completed') return false;
        break;
      default:
        return false;
    }
  }
  return greeted;
}

/** What it said on arriving, once it is all said: the words never grow under the reader's eye. */
export function arrivalWords(items: readonly Item[]): string {
  const last = items.findLast((item) => item.kind === 'text');
  return last?.kind === 'text' && !last.streaming ? last.text : '';
}
