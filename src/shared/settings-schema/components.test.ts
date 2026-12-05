import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CARDS, ROWS } from './index';

/**
 * The registry of components lives with the interface (it cannot be loaded
 * here), so it is read as text: every component the schema names must be in it, and it must hold
 * nothing the schema does not name.
 */
const here = dirname(fileURLToPath(import.meta.url));
const settings = join(here, '../../renderer/features/settings');
const read = (path: string): string => readFileSync(join(settings, path), 'utf8');

function namesIn(source: string, constant: string): string[] {
  const start = source.indexOf(`export const ${constant}`);
  expect(start).toBeGreaterThan(-1);
  const body = source.slice(start, source.indexOf('\n};', start));
  return [...body.matchAll(/^\s*'([a-z]+\.[A-Za-z]+)':/gm)].map((match) => match[1] as string);
}

describe('the registry of components', () => {
  const source = read('registry.tsx');

  it('has the component of every custom control the schema names, and no other', () => {
    const named = ROWS.flatMap((row) =>
      row.control.kind === 'custom' ? [row.control.component] : [],
    );
    expect(named.length).toBeGreaterThan(0);
    expect(namesIn(source, 'CONTROLS').sort()).toEqual([...new Set(named)].sort());
  });

  it('has the component of every card the schema names, and no other', () => {
    const named = CARDS.flatMap((card) => (card.component === undefined ? [] : [card.component]));
    expect(named.length).toBeGreaterThan(0);
    expect(namesIn(source, 'BLOCKS').sort()).toEqual([...new Set(named)].sort());
  });
});

describe('the theme previews', () => {
  // The previews show a mode from inside the other one, so they carry each
  // mode's seeds themselves. They must be the seeds the tokens start from.
  const tokens = read('../../styles/tokens.css');
  const pages = read('pages/pages.css');

  const seed = (css: string, name: string): string[] =>
    [...css.matchAll(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`, 'g'))].map((match) =>
      (match[1] as string).toLowerCase(),
    );

  it('use the surface and ink the tokens define for dark and light', () => {
    const surfaces = seed(pages, '--p-surface');
    const inks = seed(pages, '--p-ink');
    expect(surfaces).toHaveLength(2);
    expect(inks).toHaveLength(2);
    // Dark first, then light, in both files.
    expect(surfaces).toEqual(seed(tokens, '--seed-surface'));
    expect(inks).toEqual(seed(tokens, '--seed-ink'));
  });
});
