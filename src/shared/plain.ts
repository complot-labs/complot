/** Words without their markup: what a one-line preview, a toast or a list row shows of a message. */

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
