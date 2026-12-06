import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONTRAST_STEPS,
  type Rgba,
  ratio,
  type ThemeName,
  tokenColor,
  tokensFor,
} from '../renderer/styles/token-contrast';

/**
 * The marks a terminal's find draws (`src/renderer/features/terminal/theme.ts`): every match
 * in the warning tone mixed into the terminal's ground, the selected one in more of it. The
 * terminal library keeps the text's own ink over them, so that ink must still read on both
 * marks, in both modes, at every step of Appearance → Contrast.
 */

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../renderer/styles/tokens.css'), 'utf8');
const THEMES: readonly ThemeName[] = ['dark', 'light'];

/** `color-mix(in srgb, top share%, under)` for opaque colors. */
function mix(top: Rgba, share: number, under: Rgba): Rgba {
  const at = (a: number, b: number) => a * share + b * (1 - share);
  return { r: at(top.r, under.r), g: at(top.g, under.g), b: at(top.b, under.b), a: 1 };
}

/** Body text on a mark: the level for body text. */
const FLOOR = 4.5;

describe('a terminal find marks its matches without hiding them', () => {
  for (const theme of THEMES) {
    for (const step of CONTRAST_STEPS) {
      it(`${theme}, contrast ${step}: the text reads on a match and on the selected one`, () => {
        const tokens = tokensFor(css, theme, 'mono', step);
        const ground = tokenColor(tokens, '--bg-inset');
        const warn = tokenColor(tokens, '--warn');
        const text = tokenColor(tokens, '--text');
        const match = mix(warn, 0.28, ground);
        const active = mix(warn, 0.55, ground);
        expect(ratio(text, match), 'text on a match').toBeGreaterThanOrEqual(FLOOR);
        expect(ratio(text, active), 'text on the selected match').toBeGreaterThanOrEqual(FLOOR);
      });
    }
  }
});
