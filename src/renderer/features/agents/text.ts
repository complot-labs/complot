/** Small readings of message text: what a one-line preview shows, and which message is the app's own. */
import { agentsStrings } from './strings';

/** The message the app sends on an agent's behalf when it is created, in either language. */
const HELLOS: ReadonlySet<string> = new Set([
  agentsStrings.en.firstMessage,
  agentsStrings.es.firstMessage,
]);

export function isHello(text: string): boolean {
  return HELLOS.has(text.trim());
}

const FENCE = /```[\s\S]*?(```|$)/g;
const LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const MARKS = /(\*\*|__|~~|`)/g;
const LEAD = /^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm;
const SPACE = /\s+/g;

/** A message as plain words on one line: no code fences, no emphasis marks, no list or heading marks. */
export function plainLine(text: string): string {
  return text
    .replace(FENCE, ' ')
    .replace(LINK, '$1')
    .replace(MARKS, '')
    .replace(LEAD, '')
    .replace(SPACE, ' ')
    .trim();
}
