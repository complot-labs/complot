/**
 * A markdown text as top-level blocks, parsed incrementally.
 *
 * While a text streams, blocks that are complete are committed once and keep
 * their identity, so they are never parsed or rendered again; only the open
 * block at the end is re-read on each update, after `repairTail` made it safe
 * to show. When the stream ends the whole text is read once more and blocks
 * that did not change keep their identity.
 */
import { Lexer, type Token, type Tokens } from 'marked';
import { repairTail } from './repair';

export type { Token, Tokens };

export interface Block {
  /** Stable for the life of the text: the block's position. */
  readonly key: string;
  readonly raw: string;
  readonly token: Token;
  /** The block is still being written. */
  readonly live: boolean;
}

/**
 * A line the tool ends is a line on screen, as on the tool's own screen: asked for one
 * number per line, the answer was drawn as one line of forty numbers.
 */
const OPTIONS = { gfm: true, breaks: true } as const;

/** Line endings as the parser counts them, so offsets into the text stay true. */
export function normalize(source: string): string {
  return source.includes('\r') ? source.replace(/\r\n?/g, '\n') : source;
}

export function lex(source: string): Token[] {
  return Lexer.lex(source, OPTIONS);
}

function isContent(token: Token): boolean {
  return token.type !== 'space' && token.type !== 'def';
}

/** A finished text, read in one pass. */
export function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  for (const token of lex(normalize(source))) {
    if (isContent(token)) {
      blocks.push({ key: `b${blocks.length}`, raw: token.raw, token, live: false });
    }
  }
  return blocks;
}

export class BlockStream {
  /** The part of the text that committed blocks cover. */
  #prefix = '';
  #done: Block[] = [];
  #live: Block[] = [];

  /** The blocks of `source` (already normalized), which is still growing. */
  update(source: string): readonly Block[] {
    if (!source.startsWith(this.#prefix)) {
      this.#prefix = '';
      this.#done = [];
    }
    const tail = source.slice(this.#prefix.length);
    const tokens = lex(tail);
    let last = tokens.length - 1;
    while (last >= 0 && !isContent(tokens[last] as Token)) last--;

    // Everything before the last block with content is complete.
    let consumed = '';
    const ready: Token[] = [];
    for (let index = 0; index < last; index++) {
      const token = tokens[index] as Token;
      consumed += token.raw;
      if (isContent(token)) ready.push(token);
    }
    // The parser may rewrite what it read (tabs, say); then offsets cannot be trusted this round.
    const exact = tail.startsWith(consumed);
    if (exact && ready.length > 0) {
      const done = [...this.#done];
      for (const token of ready) {
        done.push({ key: `b${done.length}`, raw: token.raw, token, live: false });
      }
      this.#done = done;
      this.#prefix += consumed;
    }

    const open = exact ? tail.slice(consumed.length) : tail;
    const live: Block[] = [];
    for (const token of lex(repairTail(open))) {
      if (!isContent(token)) continue;
      const key = `b${this.#done.length + live.length}`;
      const before = this.#live[live.length];
      // The same open block as last time keeps its identity when nothing in it moved.
      live.push(
        before !== undefined && before.key === key && before.raw === token.raw
          ? before
          : { key, raw: token.raw, token, live: true },
      );
    }
    this.#live = live;
    return live.length === 0 ? this.#done : [...this.#done, ...live];
  }

  /** The stream ended: the whole text, read once more. */
  finish(source: string): readonly Block[] {
    const tokens = lex(source);
    const hasDefinitions = tokens.some((token) => token.type === 'def');
    const blocks: Block[] = [];
    for (const token of tokens) {
      if (!isContent(token)) continue;
      const before = this.#done[blocks.length];
      blocks.push(
        !hasDefinitions && before !== undefined && before.raw === token.raw
          ? before
          : { key: `b${blocks.length}`, raw: token.raw, token, live: false },
      );
    }
    this.#prefix = '';
    this.#done = [];
    this.#live = [];
    return blocks;
  }
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  times: '×',
  middot: '·',
  bull: '•',
  deg: '°',
  plusmn: '±',
  le: '≤',
  ge: '≥',
  ne: '≠',
  check: '✓',
};

/** Character references in inline text, as a browser would read them. */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(\w{2,31}));/g,
    (whole, dec, hex, name) => {
      if (name !== undefined) return ENTITIES[name as string] ?? whole;
      const code = dec !== undefined ? Number(dec) : Number.parseInt(hex as string, 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    },
  );
}

/** What a reader sees of some tokens: the text without its markup. */
export function visibleText(tokens: readonly Token[]): string {
  let out = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'def':
      case 'hr':
      case 'checkbox':
        break;
      case 'br':
        out += '\n';
        break;
      case 'code':
        out += `${(token as Tokens.Code).text}\n`;
        break;
      case 'codespan':
        out += (token as Tokens.Codespan).text;
        break;
      case 'html':
        out += (token as Tokens.HTML).text;
        break;
      case 'escape':
        out += (token as Tokens.Escape).text;
        break;
      case 'image':
        out += (token as Tokens.Image).text;
        break;
      case 'table': {
        const table = token as Tokens.Table;
        for (const cell of table.header) out += `${visibleText(cell.tokens)}\n`;
        for (const row of table.rows)
          for (const cell of row) out += `${visibleText(cell.tokens)}\n`;
        break;
      }
      case 'list':
        for (const item of (token as Tokens.List).items) out += `${visibleText(item.tokens)}\n`;
        break;
      default: {
        const nested = (token as Tokens.Generic).tokens;
        if (nested !== undefined) out += visibleText(nested);
        else if ('text' in token) out += decodeEntities((token as Tokens.Text).text);
        const block =
          token.type === 'paragraph' ||
          token.type === 'heading' ||
          token.type === 'blockquote' ||
          (token.type === 'text' && nested !== undefined);
        if (block) out += '\n';
      }
    }
  }
  return out;
}
