/**
 * Repairs the live tail of a markdown text that is still arriving, so what is
 * on screen only ever grows: no stray `**`, no paragraph that turns into a
 * heading for one frame, no table that starts as a line of pipes.
 *
 * Two moves, nothing else:
 *   - close what is open (emphasis, inline code, a link whose address is
 *     still arriving, a table whose header has no rule under it yet);
 *   - hold back the few characters that cannot be read yet (a marker with
 *     nothing after it, half a closing fence, a link text without its end).
 *
 * It is applied only to the last open block, and never to a finished text.
 */

const FENCE = /^(\s*(?:>\s?)*)(`{3,}|~{3,})(.*)$/;

/** A last line that is only the beginning of a block marker. */
const MARKER_LINE =
  /^\s*(?:>\s?)*(?:(?:[-+*]|\d{1,9}[.)])(?:\s+\[[ xX]?\]?)?|\d{1,9}|#{1,6}|=+|-+|_+|\*+|`{1,2}|~{1,2}|\|)?\s*$/;

/** Where a list item, a heading or a quote starts its text. */
const LEAF = /^(\s*(?:>\s?)*(?:(?:[-+*]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+)?)/;

const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const DELIMITER_START = /^\s*\|?[\s:|-]*$/;

function isSpace(char: string): boolean {
  return char === '' || char === ' ' || char === '\n' || char === '\t' || char === '\r';
}

function isWord(char: string): boolean {
  return /[\p{L}\p{N}]/u.test(char);
}

/** The end of a code span opened with `size` backticks, or -1. */
function codeClose(text: string, from: number, size: number): number {
  let index = from;
  while (index < text.length) {
    if (text[index] !== '`') {
      index++;
      continue;
    }
    let run = 1;
    while (text[index + run] === '`') run++;
    if (run === size) return index;
    index += run;
  }
  return -1;
}

/** The `]` that closes the bracket at `open`, or -1. Code spans and escapes do not count. */
function bracketClose(text: string, open: number): number {
  let depth = 0;
  let index = open;
  while (index < text.length) {
    const char = text[index] as string;
    if (char === '\\') {
      index += 2;
      continue;
    }
    if (char === '`') {
      let size = 1;
      while (text[index + size] === '`') size++;
      const close = codeClose(text, index + size, size);
      index = close === -1 ? index + size : close + size;
      continue;
    }
    if (char === '[') depth++;
    else if (char === ']') {
      depth--;
      if (depth === 0) return index;
    } else if (char === '\n' && text[index + 1] === '\n') return -1;
    index++;
  }
  return -1;
}

/** The `)` that closes the parenthesis at `open`, or -1. */
function parenClose(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '\\') {
      index++;
      continue;
    }
    if (char === '\n') return -1;
    if (char === '(') depth++;
    else if (char === ')') {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

interface Open {
  readonly char: string;
  size: number;
  /** Where the marker starts in the text. */
  readonly at: number;
}

function lastOpen(stack: readonly Open[], char: string): number {
  for (let index = stack.length - 1; index >= 0; index--) {
    if ((stack[index] as Open).char === char) return index;
  }
  return -1;
}

/** Closes and holds back inline syntax in one run of inline text. */
export function repairInline(text: string): string {
  const stack: Open[] = [];
  const length = text.length;
  let cut = length;
  let suffix = '';
  let index = 0;

  scan: while (index < length) {
    const char = text[index] as string;

    if (char === '\\') {
      if (index + 1 >= length) {
        cut = index;
        break;
      }
      index += 2;
      continue;
    }

    if (char === '`') {
      let size = 1;
      while (text[index + size] === '`') size++;
      const close = codeClose(text, index + size, size);
      if (close !== -1) {
        index = close + size;
        continue;
      }
      // The span is open. Backticks at its very end are a closer that is still arriving.
      let end = length;
      while (end > index + size && text[end - 1] === '`') end--;
      if (text.slice(index + size, end).trim() === '') {
        cut = index;
      } else {
        cut = end;
        suffix = '`'.repeat(size);
      }
      break;
    }

    if (char === '*' || char === '_') {
      let size = 1;
      while (text[index + size] === char) size++;
      const before = index === 0 ? '' : (text[index - 1] as string);
      const after = index + size >= length ? '' : (text[index + size] as string);
      const atEnd = index + size >= length;
      const canOpen = !atEnd && !isSpace(after) && (char === '*' || !isWord(before));
      const canClose =
        !isSpace(before) &&
        lastOpen(stack, char) !== -1 &&
        (char === '*' || atEnd || !isWord(after));
      if (canClose) {
        let left = size;
        while (left > 0) {
          const at = lastOpen(stack, char);
          if (at === -1) break;
          const entry = stack[at] as Open;
          if (entry.size <= left) {
            left -= entry.size;
            stack.length = at;
          } else if (atEnd) {
            // Fewer markers than the opener has: the rest of the closer is still arriving.
            cut = index;
            break scan;
          } else {
            break;
          }
        }
        if (left > 0) {
          if (atEnd) {
            // More markers than there was to close: the extra ones wait for what follows.
            cut = index + (size - left);
            break;
          }
          if (canOpen) stack.push({ char, size: Math.min(left, 3), at: index + (size - left) });
        }
        index += size;
        continue;
      }
      if (atEnd) {
        // A marker with nothing after it yet.
        cut = index;
        break;
      }
      if (canOpen) stack.push({ char, size: Math.min(size, 3), at: index });
      index += size;
      continue;
    }

    if (char === '~') {
      if (text[index + 1] === '~') {
        const before = index === 0 ? '' : (text[index - 1] as string);
        const at = lastOpen(stack, '~');
        if (at !== -1 && !isSpace(before)) {
          stack.length = at;
          index += 2;
          continue;
        }
        if (index + 2 >= length) {
          cut = index;
          break;
        }
        if (!isSpace(text[index + 2] as string)) stack.push({ char: '~', size: 2, at: index });
        index += 2;
        continue;
      }
      if (index === length - 1) {
        // Half of `~~`, perhaps.
        cut = index;
        break;
      }
      index++;
      continue;
    }

    if (char === '[' || (char === '!' && text[index + 1] === '[')) {
      const image = char === '!';
      const open = image ? index + 1 : index;
      const close = bracketClose(text, open);
      if (close === -1) {
        // The text of a link is still arriving. A bracket far behind is just a bracket.
        if (length - open <= 160) {
          cut = index;
          break;
        }
        index = open + 1;
        continue;
      }
      const next = text[close + 1];
      if (next === undefined) {
        // "]" is the last character: an address may follow.
        cut = index;
        break;
      }
      if (next === '(') {
        const end = parenClose(text, close + 1);
        if (end === -1) {
          if (image) {
            cut = index;
          } else {
            // The address is still arriving: the text shows as a link that leads nowhere yet.
            cut = close + 1;
            suffix = '()';
          }
          break;
        }
        index = end + 1;
        continue;
      }
      if (next === '[') {
        const end = text.indexOf(']', close + 2);
        if (end === -1) {
          cut = index;
          break;
        }
        index = end + 1;
        continue;
      }
      index = open + 1;
      continue;
    }

    if (char === '<') {
      const rest = text.slice(index, index + 64);
      const tagLike =
        /^<(?:\/?[A-Za-z][\w-]*(?:\s[^<>\n]*)?|[A-Za-z][A-Za-z0-9+.-]*:[^\s<>]*)?$/.test(
          text.slice(index),
        );
      if (tagLike && length - index <= 64) {
        cut = index;
        break;
      }
      const end = /^<\/?[A-Za-z][^<>\n]*>/.exec(rest);
      index += end === null ? 1 : end[0].length;
      continue;
    }

    if (char === '&') {
      if (length - index <= 10 && /^&#?[A-Za-z0-9]*$/.test(text.slice(index))) {
        cut = index;
        break;
      }
      index++;
      continue;
    }

    index++;
  }

  let body = text.slice(0, cut);
  // An opener whose content was held back has nothing to wrap yet.
  for (;;) {
    const top = stack.at(-1);
    if (top === undefined) break;
    if (body.slice(top.at + top.size).trim() !== '') break;
    body = body.slice(0, top.at);
    stack.pop();
  }
  if (stack.length === 0 && suffix === '') return body;
  // A closer sits against the text, never after a space.
  const core = body.trimEnd();
  const space = body.slice(core.length);
  let closers = '';
  for (let at = stack.length - 1; at >= 0; at--) {
    const entry = stack[at] as Open;
    closers += entry.char.repeat(entry.size);
  }
  return core + suffix + closers + space;
}

/** Splits a table row into its cells, ignoring the outer pipes and escaped ones. */
function cellCount(row: string): number {
  const inner = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  if (inner.trim() === '' && !row.includes('|', row.indexOf('|') + 1)) return 0;
  let count = 1;
  for (let index = 0; index < inner.length; index++) {
    if (inner[index] === '\\') index++;
    else if (inner[index] === '|') count++;
  }
  return count;
}

/** Where the inline text that is still open begins. */
function inlineStart(text: string): number {
  let start = 0;
  const blank = /\n[ \t]*\n/g;
  for (let match = blank.exec(text); match !== null; match = blank.exec(text)) {
    start = match.index + match[0].length;
  }
  let at = start;
  let from = start;
  while (at <= text.length) {
    const end = text.indexOf('\n', at);
    const line = text.slice(at, end === -1 ? text.length : end);
    const lead = LEAF.exec(line)?.[1] ?? '';
    if (lead.trim() !== '') from = at + lead.length;
    else if (/^\s*\|/.test(line)) from = at + line.lastIndexOf('|') + 1;
    if (end === -1) break;
    at = end + 1;
  }
  return from;
}

function repairInlineTail(text: string): string {
  const from = inlineStart(text);
  return text.slice(0, from) + repairInline(text.slice(from));
}

/** Drops a last line that is only the start of a marker. */
function holdMarkerLine(text: string): string {
  const at = text.lastIndexOf('\n');
  const line = text.slice(at + 1);
  if (line.trim() === '' || !MARKER_LINE.test(line)) return text;
  return text.slice(0, at + 1);
}

/**
 * A header row with no rule under it yet becomes a table at once: the rule is
 * supplied, so cells fill in as they arrive instead of pipes turning into a
 * table later.
 */
function repairTable(lines: readonly string[]): string | null {
  // A text that ends with a line break has one empty line after its last row.
  const end = lines.at(-1) === '' ? lines.length - 1 : lines.length;
  let start = end;
  while (start > 0 && /^\s*\|/.test(lines[start - 1] as string)) start--;
  const rows = lines.slice(start, end);
  if (rows.length === 0 || rows.length > 2) return null;
  const header = rows[0] as string;
  const rule = rows[1];
  if (rule !== undefined) {
    if (!DELIMITER_START.test(rule)) return null;
    // The rule is whole: the parser reads the table by itself.
    if (DELIMITER_ROW.test(rule) && cellCount(rule) === cellCount(header)) return null;
  }
  if (rule === undefined && DELIMITER_ROW.test(header) && start > 0) return null;
  let head = header.trimEnd();
  if (!head.endsWith('|') || head.endsWith('\\|') || head.trim() === '|') {
    const cellAt = head.lastIndexOf('|') + 1;
    head = `${head.slice(0, cellAt)}${repairInline(head.slice(cellAt))}`.trimEnd();
    if (head.trim() === '|' || head.trim() === '') return lines.slice(0, start).join('\n');
    head += ' |';
  }
  const cells = cellCount(head);
  if (cells === 0) return lines.slice(0, start).join('\n');
  const before = lines.slice(0, start);
  return [...before, head, `|${' --- |'.repeat(cells)}`, ''].join('\n');
}

interface OpenFence {
  readonly char: string;
  readonly size: number;
  /** The line the fence opens on. */
  readonly line: number;
}

/** The fence that is still open at the end of these lines, if any. */
function openFence(lines: readonly string[]): OpenFence | null {
  let open: OpenFence | null = null;
  for (let index = 0; index < lines.length; index++) {
    const match = FENCE.exec(lines[index] as string);
    if (match === null) continue;
    const marker = match[2] as string;
    const info = match[3] as string;
    if (open === null) {
      if (marker[0] === '`' && info.includes('`')) continue;
      open = { char: marker[0] as string, size: marker.length, line: index };
    } else if (marker[0] === open.char && marker.length >= open.size && info.trim() === '') {
      open = null;
    }
  }
  return open;
}

/** A code block of this text is still being written: its closing fence has not arrived. */
export function isFenceOpen(source: string): boolean {
  return openFence(source.split('\n')) !== null;
}

export function repairTail(source: string): string {
  if (source === '') return source;
  const lines = source.split('\n');

  // Fences first: inside one, nothing is markdown.
  const open = openFence(lines);
  if (open !== null) {
    const last = lines.length - 1;
    if (open.line === last) {
      // The opening line is still arriving: the language shows once the line is whole.
      const match = FENCE.exec(lines[last] as string);
      if (match !== null) lines[last] = `${match[1]}${match[2]}`;
      return lines.join('\n');
    }
    // Half a closing fence is not code.
    const tail = (lines[last] as string).replace(/^\s*(?:>\s?)*/, '');
    if (tail !== '' && tail.split('').every((char) => char === open.char)) {
      lines[last] = '';
      return lines.join('\n');
    }
    return source;
  }

  const table = repairTable(lines);
  if (table !== null) return holdMarkerLine(table);
  return holdMarkerLine(repairInlineTail(source));
}
