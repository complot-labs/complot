/**
 * Text that someone is about to allow, with nothing in it that can be there without being seen: a
 * character that draws nothing or turns the reading round is written by its number, and a run of
 * blanks that would push the rest out of sight by its length. What is not text of the call stands
 * between ⟨ ⟩.
 */

export interface BlankWords {
  readonly spaces: (count: number) => string;
  readonly emptyLines: (count: number) => string;
}

/** Blanks inside a line, and before its first word (an indent), that are still ordinary. */
const INSIDE = 15;
const INDENT = 60;
/** Empty lines in a row that are still ordinary. */
const EMPTY = 3;

/**
 * Control characters, those of no width, those that change the direction, the blanks that pass for
 * letters, and the tags nobody sees. The joiner between two pictures is part of the picture.
 */
const UNSEEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what it looks for
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: each is looked for by itself
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\uffff\u{e0000}-\u{e0fff}]|(?<![\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}\ufe0f])\u200d/gu;

const numbered = (found: string): string =>
  `⟨U+${(found.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`;

const BLANK = /[^\S\n]+/gu;

function blanks(line: string, words: BlankWords): string {
  return line.replace(BLANK, (run, at: number) => {
    // A tab is worth the two columns it is drawn with.
    const wide = run.length + (run.match(/\t/g)?.length ?? 0);
    if (wide <= (at === 0 ? INDENT : INSIDE)) return run;
    // At the end of a line it hides nothing.
    return at + run.length === line.length ? '' : ` ⟨${words.spaces(run.length)}⟩ `;
  });
}

export function visible(text: string, words: BlankWords): string {
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(UNSEEN, numbered)
    .split('\n')
    .map((line) => blanks(line, words));
  const out: string[] = [];
  let empty = 0;
  const flush = (): void => {
    if (empty > EMPTY) out.push(`⟨${words.emptyLines(empty)}⟩`);
    else for (let at = 0; at < empty; at++) out.push('');
    empty = 0;
  };
  for (const line of lines) {
    if (line.trim() === '') {
      empty++;
      continue;
    }
    flush();
    out.push(line);
  }
  flush();
  return out.join('\n');
}

/** The same for a patch, line by line: its lines are counted, so none is taken out. */
export function visiblePatch(patch: string, words: BlankWords): string {
  return patch
    .split('\n')
    .map((line) => {
      const text = line.endsWith('\r') ? line.slice(0, -1) : line;
      const sign = /^[-+ ]/.test(text) ? text.charAt(0) : '';
      return sign + blanks(text.slice(sign.length).replace(UNSEEN, numbered), words);
    })
    .join('\n');
}
