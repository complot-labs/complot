// Generates src/renderer/assets/marks/marks.ts from the SVG files beside it.
// Path data and every other attribute are copied byte for byte; only a color is
// written as the token that holds it (the token holds the maker's own value).
//
//   node scripts/gen-marks.mjs src/renderer/assets/marks
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const ids = ['claude', 'codex', 'grok', 'opencode', 'antigravity', 'cursor', 'github', 'pi'];
// The files of three makers carry clear space around the symbol; the view is fitted to the ink so every mark reads at the same size.
const view = {
  codex: '178 178 360 360',
  antigravity: '22.15 22.5 135 135',
  pi: '165.29 165.29 469.43 469.43',
};
/**
 * A color written in a file, and the token that holds it (src/renderer/styles/tokens.css).
 * A file drawn in one color has none: its color is `--mark-<id>`, per mode.
 */
const colors = {
  antigravity: {
    '#3186FF': '--mark-antigravity-blue',
    '#749BFF': '--mark-antigravity-sky',
    '#FFE432': '--mark-antigravity-yellow',
    '#FFEE48': '--mark-antigravity-lemon',
    '#FBBC04': '--mark-antigravity-amber',
    '#FC413D': '--mark-antigravity-red',
    '#00B95C': '--mark-antigravity-green',
  },
  pi: {
    '#F09082': '--mark-pi-coral',
    '#4D9ABF': '--mark-pi-blue',
    '#F1BE58': '--mark-pi-amber',
  },
};
/** The inner shade of a one-color file, where the maker's file for the other mode uses another. */
const shades = {
  opencode: { 0.2: '--mark-opencode-shade' },
};

/** The elements a mark may contain. Anything else stops the generator. */
const TAGS = new Set(['svg', 'path', 'g', 'mask', 'ellipse', 'defs', 'filter', 'feGaussianBlur']);

/** A small reader for the makers' files: elements, attributes in double quotes, no text. */
function parseSvg(svg) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const tag = /<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;
  const attribute = /([\w:-]+)="([^"]*)"/g;
  let last = 0;
  for (const match of svg.matchAll(tag)) {
    const between = svg.slice(last, match.index).trim();
    if (between !== '') throw new Error(`unexpected text: ${between.slice(0, 40)}`);
    last = match.index + match[0].length;
    const [, closing, name, rest, selfClosing] = match;
    if (!TAGS.has(name)) throw new Error(`unexpected element <${name}>`);
    if (closing) {
      const open = stack.pop();
      if (open?.tag !== name) throw new Error(`</${name}> closes <${open?.tag}>`);
      continue;
    }
    const attrs = {};
    for (const [, key, value] of rest.matchAll(attribute)) attrs[key] = value;
    const node = { tag: name, attrs, children: [] };
    stack.at(-1).children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (svg.slice(last).trim() !== '') throw new Error('unexpected text at the end');
  if (stack.length !== 1) throw new Error('an element is not closed');
  const [svgNode, ...more] = root.children;
  if (svgNode?.tag !== 'svg' || more.length > 0) throw new Error('the file is not one <svg>');
  return svgNode;
}

/** Event handlers, scripts, links and embedded pictures never enter the app. */
function refuse(node) {
  for (const [key, value] of Object.entries(node.attrs)) {
    if (/^on/i.test(key) || /href/i.test(key)) throw new Error(`refused attribute ${key}`);
    if (/url\((?!#)/.test(value)) throw new Error(`refused external reference in ${key}`);
  }
  for (const child of node.children) refuse(child);
}

function convert(id, node) {
  const attrs = {};
  for (const [key, value] of Object.entries(node.attrs)) {
    if (key === 'fill' && value.startsWith('#')) {
      const token = colors[id]?.[value.toUpperCase()];
      if (token === undefined) throw new Error(`${id}: ${value} has no token`);
      attrs[key] = `var(${token})`;
    } else if (key === 'fill-opacity' && shades[id]?.[value] !== undefined) {
      attrs[key] = `var(${shades[id][value]})`;
    } else {
      attrs[key] = value;
    }
  }
  const out = { tag: node.tag, attrs };
  if (node.children.length > 0) out.children = node.children.map((child) => convert(id, child));
  return out;
}

function literal(value, indent) {
  const pad = ' '.repeat(indent);
  if (typeof value === 'string') return `'${value.replaceAll("'", "\\'")}'`;
  if (Array.isArray(value))
    return `[\n${value.map((item) => `${pad}  ${literal(item, indent + 2)},\n`).join('')}${pad}]`;
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  return `{\n${entries
    .map(([key, item]) => {
      const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`;
      return `${pad}  ${name}: ${literal(item, indent + 2)},\n`;
    })
    .join('')}${pad}}`;
}

let out = `/**
 * Provider marks. GENERATED from ./svg/*.svg by scripts/gen-marks.mjs — the shapes are the
 * makers' own, unmodified (docs/assets.md lists each source and its terms). Do not edit this by
 * hand; replace the SVG file and regenerate.
 */
export interface MarkNode {
  readonly tag: 'path' | 'g' | 'mask' | 'ellipse' | 'defs' | 'filter' | 'feGaussianBlur';
  /**
   * The file's attributes, as written there. A color is the token that holds the maker's
   * value (\`var(--mark-…)\`), never a value of ours.
   */
  readonly attrs: Readonly<Record<string, string>>;
  readonly children?: readonly MarkNode[];
}

export interface MarkShape {
  /** The view the mark is drawn in: the file's own, or fitted to the ink where the file carries clear space. */
  readonly viewBox: string;
  /**
   * \`one\`: the file is one color, drawn in \`--mark-<id>\` (the maker's color for the mode).
   * \`own\`: the file carries its own colors, the same in both modes.
   */
  readonly colors: 'one' | 'own';
  readonly nodes: readonly MarkNode[];
}

export const MARKS = {
`;
for (const id of ids) {
  const svg = parseSvg(readFileSync(join(dir, 'svg', `${id}.svg`), 'utf8'));
  refuse(svg);
  const viewBox = svg.attrs.viewBox;
  if (viewBox === undefined) throw new Error(`${id}: no viewBox`);
  const shape = {
    viewBox: view[id] ?? viewBox,
    colors: svg.attrs.fill === 'currentColor' ? 'one' : 'own',
    nodes: svg.children.map((child) => convert(id, child)),
  };
  out += `  ${id}: ${literal(shape, 2)},\n`;
}
out += `} as const satisfies Record<string, MarkShape>;

export type ProviderMarkId = keyof typeof MARKS;
`;
writeFileSync(join(dir, 'marks.ts'), out);
console.log('written', out.length);
