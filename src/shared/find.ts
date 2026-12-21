/**
 * Comparing words the way a person means them: capitals and accents set aside ("configuracion"
 * finds "Configuración"). One letter stays one letter, so a place found in the folded text is the
 * same place in the text as it is written.
 */

const MARKS = /[\u0300-\u036f]/g;

export function fold(text: string): string {
  let out = '';
  for (const letter of text) {
    // Plain letters, which are almost all of them, take no other look.
    if (letter <= '\u007f') {
      out += letter.toLowerCase();
      continue;
    }
    const bare = letter.normalize('NFD').replace(MARKS, '').toLowerCase();
    // A letter that would become two (or none) stays as it was: places must not move.
    out += bare.length === letter.length ? bare : letter;
  }
  return out;
}

export interface Match {
  readonly start: number;
  readonly end: number;
}

/** Where `query` stands in `text`, left to right, never two over one another. */
export function matchesIn(text: string, query: string, limit = 1000): Match[] {
  const wanted = fold(query);
  if (wanted === '') return [];
  const inside = fold(text);
  const matches: Match[] = [];
  for (
    let at = inside.indexOf(wanted);
    at >= 0 && matches.length < limit;
    at = inside.indexOf(wanted, at + wanted.length)
  ) {
    matches.push({ start: at, end: at + wanted.length });
  }
  return matches;
}

/** The words of a query, each once. */
export function wordsOf(query: string): string[] {
  return [
    ...new Set(
      query
        .trim()
        .split(/\s+/)
        .filter((word) => word !== ''),
    ),
  ];
}

const LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const LINE_START = /^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm;
const FENCE_LINE = /^[ \t]*```.*$/gm;
const EMPHASIS = /\*\*|__|~~|`/g;

/** An answer's words as the page draws them: its marks taken out, the code kept, lines kept. */
export function plainText(text: string): string {
  return text
    .replace(FENCE_LINE, '')
    .replace(LINK, '$1')
    .replace(LINE_START, '')
    .replace(EMPHASIS, '');
}
