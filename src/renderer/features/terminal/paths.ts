/** Finding path-like text in a line of terminal output (no window or host needed). */

export interface PathCandidate {
  /** Index in the line text where the candidate starts (inclusive) and ends (exclusive). */
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const POSITION = String.raw`(?:(?::\d+){1,2}|\(\d+(?:,\s*\d+)?\))?`;
const PATTERNS = [
  // C:\x\y, C:/x/y, \\server\share\x
  /(?:\b[A-Za-z]:[\\/]|\\\\[\w.$-]+\\)[^\s"'<>|*?]*/g,
  // a/b.ts, ./x, ..\y\z.cs(10,5)
  new RegExp(String.raw`(?:\.{1,2}[\\/])?(?:[\w@.+~-]+[\\/])+[\w@.+~-]+${POSITION}`, 'g'),
  // app.ts:12, notes.md
  new RegExp(String.raw`\b[\w@+~-][\w@.+~-]*\.[A-Za-z][A-Za-z0-9]{0,7}${POSITION}`, 'g'),
];
const MAX_CANDIDATES = 20;
const TRAILING = /[.,;:!?'"\])}>]+$/;

/** Trims sentence punctuation off a match, keeping a `(line,col)` position. */
function trimEnd(text: string): string {
  if (/\(\d+(?:,\s*\d+)?\)$/.test(text)) return text;
  return text.replace(TRAILING, '');
}

/** Path-like pieces of a line of terminal text, left to right, never overlapping, never inside a URL. */
export function findPathCandidates(line: string): PathCandidate[] {
  const taken: [number, number][] = [];
  for (const match of line.matchAll(URL_PATTERN)) {
    taken.push([match.index ?? 0, (match.index ?? 0) + match[0].length]);
  }
  const overlaps = (start: number, end: number): boolean =>
    taken.some(([from, to]) => start < to && end > from);
  const found: PathCandidate[] = [];
  for (const pattern of PATTERNS) {
    for (const match of line.matchAll(pattern)) {
      const start = match.index ?? 0;
      const text = trimEnd(match[0]);
      const end = start + text.length;
      if (text.length < 3 || overlaps(start, end)) continue;
      taken.push([start, end]);
      found.push({ start, end, text });
    }
  }
  found.sort((a, b) => a.start - b.start);
  return found.slice(0, MAX_CANDIDATES);
}
