/** Lowercase, without accents: what a person types is compared in this form. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && ((char >= 'a' && char <= 'z') || (char >= '0' && char <= '9'));

/**
 * Letters in order, where each one either continues the run or starts a word:
 * "tosi" finds "Toggle sidebar", "set" does not find "Show Agents". Returns the
 * number of jumps between words, or -1 when the letters do not fit.
 */
function initials(text: string, query: string): number {
  const walk = (q: number, t: number): number => {
    if (q === query.length) return 0;
    const letter = query.charAt(q);
    if (letter === ' ') return walk(q + 1, t);
    let best = -1;
    if (q > 0 && text.charAt(t) === letter) best = walk(q + 1, t + 1);
    for (let at = t; at < text.length && best !== 0; at++) {
      if (text.charAt(at) !== letter || (at > 0 && isWordChar(text[at - 1]))) continue;
      if (at === t && q > 0) continue;
      const rest = walk(q + 1, at + 1);
      if (rest >= 0 && (best < 0 || rest + 1 < best)) best = rest + 1;
    }
    return best;
  };
  return walk(0, 0);
}

/**
 * How well `text` answers `query`: 0 is no match, higher is better. A match at
 * the start beats one at the start of a word, which beats one inside a word,
 * which beats the first letters of several words.
 */
export function matchScore(text: string, query: string): number {
  const q = fold(query).trim();
  if (q === '') return 1;
  const t = fold(text);
  if (t.startsWith(q)) return 100;
  if (` ${t}`.includes(` ${q}`)) return 80;
  if (t.includes(q)) return 60;
  const jumps = initials(t, q);
  return jumps < 0 ? 0 : Math.max(1, 40 - jumps);
}

export interface Rankable {
  readonly title: string;
  readonly keywords?: readonly string[];
}

/** The items that match, best first; equal scores keep their given order. */
export function rank<T extends Rankable>(items: readonly T[], query: string): T[] {
  if (query.trim() === '') return [...items];
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    let score = matchScore(item.title, query);
    for (const keyword of item.keywords ?? []) {
      score = Math.max(score, matchScore(keyword, query) / 2);
    }
    if (score > 0) scored.push({ item, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}
