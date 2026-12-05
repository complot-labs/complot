/**
 * Terminal output for the thread: SGR colors and weights become spans, every
 * other control sequence is dropped, and a carriage return rewrites its line
 * the way a terminal would (so a progress bar leaves one line, not hundreds).
 *
 * Colors are the eight basic names; the stylesheet maps them to tokens, so
 * the output follows the theme. Extended colors fall back to the nearest name.
 */

export type AnsiColor =
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'magenta'
  | 'cyan'
  | 'white';

const NAMES: readonly AnsiColor[] = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
];

export interface AnsiSpan {
  readonly text: string;
  readonly fg: AnsiColor | null;
  readonly bold: boolean;
  readonly dim: boolean;
  readonly underline: boolean;
}

interface Style {
  fg: AnsiColor | null;
  bold: boolean;
  dim: boolean;
  underline: boolean;
}

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
/** CSI … final byte, OSC … BEL or ST, and two-character escapes. */
const SEQUENCE = new RegExp(
  `${ESC}(?:\\[([0-9;:?<=>]*)([@-~])|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)?|[@-Z\\\\^_])`,
  'g',
);

/** The nearest basic name for a 24-bit color. */
function nearest(r: number, g: number, b: number): AnsiColor {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 40) return max < 110 ? 'black' : 'white';
  const high = (value: number): boolean => value > (max + min) / 2;
  const bits = (high(r) ? 1 : 0) | (high(g) ? 2 : 0) | (high(b) ? 4 : 0);
  return NAMES[bits] ?? 'white';
}

function fromPalette(index: number): AnsiColor | null {
  if (index < 0 || index > 255) return null;
  if (index < 16) return NAMES[index % 8] ?? null;
  if (index >= 232) return index < 244 ? 'black' : 'white';
  const cube = index - 16;
  const level = (value: number): number => (value === 0 ? 0 : 55 + value * 40);
  return nearest(level(Math.floor(cube / 36)), level(Math.floor(cube / 6) % 6), level(cube % 6));
}

function applySgr(style: Style, params: string): void {
  const codes = params === '' ? [0] : params.split(/[;:]/).map((part) => Number(part) || 0);
  for (let index = 0; index < codes.length; index++) {
    const code = codes[index] as number;
    if (code === 0) {
      style.fg = null;
      style.bold = false;
      style.dim = false;
      style.underline = false;
    } else if (code === 1) style.bold = true;
    else if (code === 2) style.dim = true;
    else if (code === 4) style.underline = true;
    else if (code === 22) {
      style.bold = false;
      style.dim = false;
    } else if (code === 24) style.underline = false;
    else if (code >= 30 && code <= 37) style.fg = NAMES[code - 30] ?? null;
    else if (code >= 90 && code <= 97) style.fg = NAMES[code - 90] ?? null;
    else if (code === 39) style.fg = null;
    else if (code === 38 || code === 48) {
      // Extended color: 5;n or 2;r;g;b. A background is read and dropped.
      const mode = codes[index + 1];
      let color: AnsiColor | null = null;
      if (mode === 5) {
        color = fromPalette(codes[index + 2] ?? -1);
        index += 2;
      } else if (mode === 2) {
        color = nearest(codes[index + 2] ?? 0, codes[index + 3] ?? 0, codes[index + 4] ?? 0);
        index += 4;
      }
      if (code === 38) style.fg = color;
    }
  }
}

/** A carriage return that is not part of a line ending starts the line again. */
function rewriteLines(text: string): string {
  if (!text.includes('\r')) return text;
  return text
    .split('\n')
    .map((line) => {
      const body = line.endsWith('\r') ? line.slice(0, -1) : line;
      const at = body.lastIndexOf('\r');
      return at === -1 ? body : body.slice(at + 1);
    })
    .join('\n');
}

/** Output with its control sequences removed. */
export function stripAnsi(text: string): string {
  return rewriteLines(text.replace(SEQUENCE, ''));
}

/** Styled runs of the output, in order. Adjacent text in the same style is one span. */
export function parseAnsi(input: string): AnsiSpan[] {
  const text = rewriteLines(input);
  const spans: AnsiSpan[] = [];
  const style: Style = { fg: null, bold: false, dim: false, underline: false };
  const push = (chunk: string): void => {
    if (chunk === '') return;
    const last = spans.at(-1);
    if (
      last !== undefined &&
      last.fg === style.fg &&
      last.bold === style.bold &&
      last.dim === style.dim &&
      last.underline === style.underline
    ) {
      spans[spans.length - 1] = { ...last, text: last.text + chunk };
    } else {
      spans.push({ text: chunk, ...style });
    }
  };
  SEQUENCE.lastIndex = 0;
  let from = 0;
  for (let match = SEQUENCE.exec(text); match !== null; match = SEQUENCE.exec(text)) {
    push(text.slice(from, match.index));
    from = match.index + match[0].length;
    if (match[2] === 'm') applySgr(style, match[1] ?? '');
  }
  push(text.slice(from));
  return spans;
}

/** The last `limit` lines of a text and how many came before them. */
export function tailLines(text: string, limit: number): { text: string; hidden: number } {
  // A trailing newline does not start a line of its own.
  const body = text.endsWith('\n') ? text.slice(0, -1) : text;
  const lines = body.split('\n');
  if (lines.length <= limit) return { text, hidden: 0 };
  return { text: lines.slice(-limit).join('\n'), hidden: lines.length - limit };
}
