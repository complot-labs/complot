/**
 * The highlighter's markup, read into lines of tokens. The library writes
 * nested `<span class="hljs-…">` elements and escaped text and nothing else;
 * this turns that into plain data, so the thread never injects markup.
 */

/** A run of text and its scope (`keyword`, `string`, `title-function`…), or `''` for plain text. */
export type HighlightToken = readonly [text: string, scope: string];
export type HighlightLines = readonly (readonly HighlightToken[])[];

const ENTITY: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
};

function decode(text: string): string {
  return text.includes('&')
    ? text.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (entity) => ENTITY[entity] ?? entity)
    : text;
}

/** `hljs-title function_` becomes `title-function`. */
function scopeOf(classes: string): string {
  const [first = '', second] = classes.split(' ');
  const main = first.replace(/^hljs-/, '');
  if (second === undefined || second === '') return main;
  return `${main}-${second.replace(/_+$/, '')}`;
}

const TAG = /<span class="([^"]*)">|<\/span>/g;

export function linesFromMarkup(markup: string): HighlightLines {
  const lines: HighlightToken[][] = [[]];
  const stack: string[] = [];
  const push = (raw: string): void => {
    if (raw === '') return;
    const scope = stack.at(-1) ?? '';
    const parts = decode(raw).split('\n');
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part === '') return;
      const line = lines[lines.length - 1] as HighlightToken[];
      const last = line.at(-1);
      if (last !== undefined && last[1] === scope) line[line.length - 1] = [last[0] + part, scope];
      else line.push([part, scope]);
    });
  };
  let from = 0;
  TAG.lastIndex = 0;
  for (let match = TAG.exec(markup); match !== null; match = TAG.exec(markup)) {
    push(markup.slice(from, match.index));
    from = match.index + match[0].length;
    if (match[1] === undefined) stack.pop();
    else stack.push(scopeOf(match[1]));
  }
  push(markup.slice(from));
  return lines;
}
