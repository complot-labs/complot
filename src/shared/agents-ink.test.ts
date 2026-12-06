import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type Rgba,
  ratio,
  type ThemeName,
  tokenColor,
  tokensFor,
} from '../renderer/styles/token-contrast';

/**
 * A room writes each author's name over the bubble in the agent's own color, mixed toward the
 * text ink: the one place a room tints. The share of color is a single number, and it decides
 * whether the palest colors of the palette (amber, green) still read as small text on a light
 * surface. The floor for small text is 4.5:1, on the surface and on the window, in both modes.
 */
const here = dirname(fileURLToPath(import.meta.url));
const renderer = join(here, '..', 'renderer');
const tokensCss = readFileSync(join(renderer, 'styles', 'tokens.css'), 'utf8');
const sheet = readFileSync(join(renderer, 'features', 'agents', 'chief', 'chief.css'), 'utf8');

const FLOOR = 4.5;

/** The share of the agent's color in `.rm-author`, as written in the sheet. */
function authorShare(css: string): number {
  const at = css.indexOf('\n  .rm-author {');
  if (at < 0) throw new Error('.rm-author is gone');
  const rule = css.slice(at, css.indexOf('\n  }', at));
  const found = /color: color-mix\(in srgb, var\(--ag-color[^)]*\)\) (\d+)%, var\(--text\)\);/.exec(
    rule,
  );
  if (found?.[1] === undefined) throw new Error('.rm-author no longer mixes its color this way');
  return Number(found[1]) / 100;
}

function mix(color: Rgba, ink: Rgba, share: number): Rgba {
  return {
    r: color.r * share + ink.r * (1 - share),
    g: color.g * share + ink.g * (1 - share),
    b: color.b * share + ink.b * (1 - share),
    a: 1,
  };
}

const palette = [...tokensCss.matchAll(/^ {2}(--agent-[a-z]+): color-mix/gm)].map(
  (found) => found[1] as string,
);

/** The palest reading of an author's name in a mode: which color, on which surface. */
function palest(share: number, theme: ThemeName): { at: string; ratio: number } {
  const tokens = tokensFor(tokensCss, theme, 'mono', 0);
  const ink = tokenColor(tokens, '--text');
  let worst = { at: '', ratio: Number.POSITIVE_INFINITY };
  for (const name of palette) {
    const text = mix(tokenColor(tokens, name), ink, share);
    for (const surface of ['--bg-surface', '--bg-window-solid']) {
      const found = ratio(text, tokenColor(tokens, surface));
      if (found < worst.ratio) worst = { at: `${name} on ${surface} (${theme})`, ratio: found };
    }
  }
  return worst;
}

describe('the author name over a room bubble', () => {
  it('reads as small text in every color of the palette, in both modes', () => {
    expect(palette.length).toBeGreaterThanOrEqual(10);
    const share = authorShare(sheet);
    for (const theme of ['light', 'dark'] as const) {
      const worst = palest(share, theme);
      expect(worst.ratio, worst.at).toBeGreaterThanOrEqual(FLOOR);
    }
  });

  it('fails at the share it had before: amber and green fell under the floor on white', () => {
    const before = palest(0.7, 'light');
    expect(before.ratio).toBeLessThan(FLOOR);
    expect(before.at).toContain('--agent-amber');
  });
});
