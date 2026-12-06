// Generates src/renderer/assets/marks/marks.ts from the SVG files beside it (path data copied byte for byte).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const ids = ['claude', 'codex', 'grok', 'opencode', 'antigravity', 'cursor', 'github'];
// The files of two makers carry clear space around the symbol; the view is fitted to the ink so every mark reads at the same size.
const view = {
  codex: '178 178 360 360',
  antigravity: '22.15 22.5 135 135',
};
let out = `/**
 * Provider marks. GENERATED from ./svg/*.svg — the shapes are the makers' own,
 * unmodified (docs/assets.md lists each source and its terms). Do not edit the
 * path data by hand; replace the SVG file and regenerate.
 */
export interface MarkPath {
  readonly d: string;
  /** Part of the mark itself (an inner shade), not a style of ours. */
  readonly opacity?: number;
}

export interface MarkShape {
  /** The view the mark is drawn in: the file's own, or fitted to the ink where the file carries clear space. */
  readonly viewBox: string;
  readonly paths: readonly MarkPath[];
}

export const MARKS = {
`;
for (const id of ids) {
  const svg = readFileSync(join(dir, 'svg', `${id}.svg`), 'utf8');
  const viewBox = /viewBox="([^"]+)"/.exec(svg)[1];
  const paths = [...svg.matchAll(/<path([^>]*)\/>/g)].map((match) => {
    const d = / d="([^"]+)"/.exec(match[1])[1];
    const opacity = /fill-opacity="([^"]+)"/.exec(match[1])?.[1];
    return { d, opacity };
  });
  out += `  ${id}: {\n    viewBox: '${view[id] ?? viewBox}',\n    paths: [\n`;
  for (const path of paths) {
    out += `      {\n        d: '${path.d}',\n${path.opacity ? `        opacity: ${path.opacity},\n` : ''}      },\n`;
  }
  out += '    ],\n  },\n';
}
out += `} as const satisfies Record<string, MarkShape>;

export type ProviderMarkId = keyof typeof MARKS;
`;
writeFileSync(join(dir, 'marks.ts'), out);
console.log('written', out.length);
