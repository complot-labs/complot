/** A piece of a text, and whether it is what the person typed. */
export interface Mark {
  readonly text: string;
  readonly hit: boolean;
}

/**
 * A title in pieces, with every word that was typed marked where it stands. The search looks for
 * each word anywhere, in any case; so do these. Pure.
 */
export function marksIn(text: string, query: string): readonly Mark[] {
  const words = [...new Set(query.toLowerCase().split(/\s+/))]
    .filter((word) => word !== '')
    // The longest first: "checkout" is one mark, not "check" and the rest.
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0) return [{ text, hit: false }];
  return text
    .split(new RegExp(`(${words.join('|')})`, 'gi'))
    .map((piece, index) => ({ text: piece, hit: index % 2 === 1 }))
    .filter((piece) => piece.text !== '');
}
