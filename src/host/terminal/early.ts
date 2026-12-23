/**
 * What is typed into a terminal before its program reads. Some programs throw away what waited for
 * them as they take the keys, so it is held and given once they read: one line, with no Enter in
 * it, so nothing is ever sent by itself.
 *
 * Pure: the session feeds it (`holdsKeys`).
 */

/** Characters kept: a line's worth. */
export const MAX_EARLY = 400;

/** Escape sequences: what a terminal says by itself, and the keys that write nothing. */
export const ESCAPES =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they begin with one.
  /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\[[0-?]*[ -/]*[@-~]|O.|.)?/g;

/** The line held so far, after what was typed now. */
export function holdKeys(held: string, data: string): string {
  const text = data.replace(ESCAPES, '');
  let line = held;
  for (const char of text) {
    if (char === '\u007f' || char === '\b') line = [...line].slice(0, -1).join('');
    // Pasted lines become one; Enter by itself is nothing.
    else if (char === '\r' || char === '\n' || char === '\t') line += text.length > 1 ? ' ' : '';
    else if (char >= ' ' && line.length + char.length <= MAX_EARLY) line += char;
  }
  return line.slice(0, MAX_EARLY);
}

/** Whether it is a key that writes nothing (an arrow, Escape), not text nor a paste. */
export const writesNothing = (data: string): boolean =>
  data.startsWith('\u001b') && data.replace(ESCAPES, '') === '';
