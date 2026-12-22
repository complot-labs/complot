/**
 * Whether what an agent said reads as a page and not as a line: it holds a table, code, a picture
 * or a heading, or runs past half a dozen lines. A line is a bubble; a page stands on the surface,
 * as an answer does in Code (docs/design.md §5.10).
 */

/** Letters on a line of a bubble at its widest. */
const PER_LINE = 92;
const MOST_LINES = 6;

const TABLE = /^\s*\|.*\|\s*\n\s*\|?\s*:?-{2,}/m;
const FENCE = /^\s*(?:```|~~~)/m;
const PICTURE = /!\[[^\]]*\]\(/;
const HEADING = /^#{1,6}\s/m;

export function readsAsPage(text: string): boolean {
  if (TABLE.test(text) || FENCE.test(text) || PICTURE.test(text) || HEADING.test(text)) return true;
  let lines = 0;
  for (const line of text.trim().split('\n')) {
    if (line.trim() !== '') lines += Math.ceil(line.length / PER_LINE);
    if (lines > MOST_LINES) return true;
  }
  return false;
}
