import type { Attachment } from './sessions';

/**
 * Lines the person picked, as a coding tool reads them: where they are, the
 * lines themselves, and the person's note. One plain-text form for every
 * tool, so a note reads the same whichever tool the thread runs.
 */

export type SelectionAttachment = Extract<Attachment, { kind: 'selection' }>;

/** A quote longer than this many lines is cut in its middle. */
export const QUOTE_LINES = 30;
/** A quoted line longer than this many characters is cut in its middle. */
export const QUOTE_LINE_CHARS = 240;

/** The lines kept above the cut; the rest of `QUOTE_LINES` stays under it. */
const HEAD_LINES = 20;

function cutLine(line: string, max: number): string {
  if (line.length <= max) return line;
  const keep = max - 3;
  const head = Math.ceil(keep / 2);
  return `${line.slice(0, head)} … ${line.slice(line.length - (keep - head))}`;
}

/**
 * A quote made compact: a long one keeps its first and last lines with one
 * line in between that says how many were left out; a very long line keeps
 * both its ends. Short quotes come back as they are.
 */
export function cutQuote(
  text: string,
  maxLines: number = QUOTE_LINES,
  maxChars: number = QUOTE_LINE_CHARS,
): string {
  const lines = text.split('\n').map((line) => cutLine(line, maxChars));
  if (lines.length <= maxLines) return lines.join('\n');
  // The line that counts what was left out is one of the `maxLines`.
  const head = Math.max(1, Math.min(HEAD_LINES, maxLines - 2));
  const tail = Math.max(1, maxLines - 1 - head);
  const left = lines.length - head - tail;
  return [
    ...lines.slice(0, head),
    `… ${left} more lines …`,
    ...lines.slice(lines.length - tail),
  ].join('\n');
}

/** A fence longer than any run of backticks inside the quote, so the quote cannot close it. */
function fence(text: string): string {
  let longest = 0;
  for (const match of text.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return '`'.repeat(Math.max(3, longest + 1));
}

/** `src/a.ts:12` or `src/a.ts:12-14`; the file alone for a note on the whole file. */
export function selectionPlace(selection: SelectionAttachment): string {
  if (selection.on === 'file') return selection.path;
  const lines =
    selection.startLine === selection.endLine
      ? `${selection.startLine}`
      : `${selection.startLine}-${selection.endLine}`;
  return `${selection.path}:${lines}${selection.on === 'removed' ? ' (removed lines)' : ''}`;
}

/**
 * One selection as the text a tool receives: the place, the quoted lines in
 * a fence, then the person's note. The quote may be cut; the note never is.
 */
export function selectionText(selection: SelectionAttachment): string {
  const parts = [selectionPlace(selection)];
  if (selection.on !== 'file' && selection.text !== '') {
    const quote = cutQuote(selection.text);
    const marks = fence(quote);
    parts.push(marks, quote, marks);
  }
  const note = selection.note?.trim() ?? '';
  if (note !== '') parts.push(`Note: ${note}`);
  return parts.join('\n');
}
