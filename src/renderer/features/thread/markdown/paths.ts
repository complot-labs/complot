/**
 * File references in an answer: `src/app/main.ts`, `C:\work\notes.md`,
 * `README.md:12`, `lib/a.ts:40:7`. They become quiet links that open the file.
 *
 * A reference is a path with at least one separator and an extension, or a
 * bare file name with an extension that is unmistakably a source file. An
 * optional `:line` or `:line:column` follows.
 */

export interface FileRef {
  readonly path: string;
  readonly line: number | null;
  readonly column: number | null;
}

export type TextPart = string | (FileRef & { readonly text: string });

const SEGMENT = '[\\w.@()\\[\\]+-]+';
const KNOWN =
  'tsx?|jsx?|mjs|cjs|json|jsonc|md|mdx|css|scss|html?|py|rs|go|java|kt|rb|php|c|h|cc|cpp|hpp|cs|swift|sh|ps1|bat|ya?ml|toml|lock|sql|txt|vue|svelte|xml|ini|env|gradle|proto|graphql';
const PATH = `(?:[A-Za-z]:[\\\\/]|\\.{1,2}[\\\\/]|~[\\\\/]|[\\\\/])?(?:${SEGMENT}[\\\\/])+${SEGMENT}\\.[A-Za-z0-9]{1,10}`;
const BARE = `[\\w@+-][\\w.@+-]*\\.(?:${KNOWN})`;
const SUFFIX = '(?::(\\d{1,7})(?::(\\d{1,5}))?)?';
const BODY = `(${PATH}|${BARE})${SUFFIX}`;

/** Not inside a longer word, a URL or another path. */
const FIND = new RegExp(`(?<![\\w\\\\/.:@-])${BODY}(?![\\w\\\\/-])`, 'g');
const WHOLE = new RegExp(`^${BODY}$`);

function toRef(match: RegExpExecArray): FileRef {
  return {
    path: match[1] as string,
    line: match[2] === undefined ? null : Number(match[2]),
    column: match[3] === undefined ? null : Number(match[3]),
  };
}

/** The whole text is one file reference (used for inline code). */
export function asFileRef(text: string): FileRef | null {
  const match = WHOLE.exec(text.trim());
  if (match === null) return null;
  // A version number or a decimal is not a file.
  if (/^[\d.]+$/.test(match[1] as string)) return null;
  return toRef(match);
}

/** Splits a text into plain pieces and file references, in order. */
export function splitFileRefs(text: string): TextPart[] {
  if (!text.includes('.')) return [text];
  const parts: TextPart[] = [];
  let from = 0;
  FIND.lastIndex = 0;
  for (let match = FIND.exec(text); match !== null; match = FIND.exec(text)) {
    if (/^[\d.]+$/.test(match[1] as string)) continue;
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push({ ...toRef(match), text: match[0] });
    from = match.index + match[0].length;
  }
  if (from === 0) return [text];
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
