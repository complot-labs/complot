import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONTRAST_STEPS,
  GLASS_WEIGHTS,
  type GlassWeight,
  glassTint,
  harshestBackdrop,
  over,
  type Rgba,
  ratio,
  type ThemeName,
  tokenColor,
  tokensFor,
} from '../renderer/styles/token-contrast';

/**
 * The message box reads over anything (docs/design.md §5.5): the thread, a moving background,
 * a busy picture, with the blur or without it (over the empty thread's background the pill
 * drops its blur, so nothing tames what is behind it). Its own body carries the contrast: the
 * body the composer's sheet asks the material for, over the harshest backdrop of the mode taken
 * raw, keeps the text, the placeholder and the controls' second ink above their floors at every
 * step of Appearance → Contrast, at rest and under the pointer's fill.
 */

const here = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(join(here, '../renderer/styles/tokens.css'), 'utf8');
const composerCss = readFileSync(
  join(here, '../renderer/features/composer/composer.css'),
  'utf8',
);
const THEMES: readonly ThemeName[] = ['dark', 'light'];

/** The text typed in the box: the level for small body text, with room to spare. */
const TEXT_FLOOR = 7;
/** The placeholder, the effort beside the model, the glyphs: the level for body text. */
const QUIET_FLOOR = 4.5;

/** The weight of glass the pill's body is painted in, as composer.css asks for it. */
function pillWeight(css: string): GlassWeight {
  const card = /\.composer-card\s*\{([^}]*)/.exec(css)?.[1] ?? '';
  const paint = /--glass-paint:\s*var\(--glass-body-([a-z]+)\)/.exec(card)?.[1];
  if (paint === undefined) return 'regular';
  if (!(GLASS_WEIGHTS as readonly string[]).includes(paint)) {
    throw new Error(`The pill asks for an unknown glass weight "${paint}"`);
  }
  return paint as GlassWeight;
}

/** The ink of the placeholder, as composer.css draws it. */
function placeholderInk(css: string): string {
  const rule = /\[data-empty\]::before\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const ink = /(?:^|\s|;)color:\s*var\((--[a-z0-9-]+)\)/.exec(rule)?.[1];
  if (ink === undefined) throw new Error('The placeholder has no ink of the tokens');
  return ink;
}

/** The body over a backdrop with no filter at all: the share of the layer over the raw color. */
function body(tokens: ReadonlyMap<string, string>, weight: GlassWeight, backdrop: Rgba): Rgba {
  const layer = weight === 'bar' ? '--bg-surface' : '--bg-raised';
  return over({ ...tokenColor(tokens, layer), a: glassTint(tokens, weight) }, backdrop);
}

function lowest(tokens: ReadonlyMap<string, string>, ink: string, under: Rgba): number {
  const color = tokenColor(tokens, ink);
  const hover = over(tokenColor(tokens, '--fill-2'), under);
  const on = (ground: Rgba) => ratio(color.a < 1 ? over(color, ground) : color, ground);
  return Math.min(on(under), on(hover));
}

describe('the message box reads over any background', () => {
  const weight = pillWeight(composerCss);
  const placeholder = placeholderInk(composerCss);

  for (const theme of THEMES) {
    for (const step of CONTRAST_STEPS) {
      it(`${theme}, contrast ${step}: text, placeholder and controls on the pill's own body`, () => {
        const tokens = tokensFor(tokensCss, theme, 'mono', step);
        const ground = body(tokens, weight, harshestBackdrop(theme));
        expect(lowest(tokens, '--text', ground), 'the text').toBeGreaterThanOrEqual(TEXT_FLOOR);
        expect(lowest(tokens, placeholder, ground), 'the placeholder').toBeGreaterThanOrEqual(
          QUIET_FLOOR,
        );
        expect(lowest(tokens, '--text-2', ground), 'the second ink').toBeGreaterThanOrEqual(
          QUIET_FLOOR,
        );
      });
    }
  }

  it('fails the regular body the pill had: the check is not vacuous', () => {
    const tokens = tokensFor(tokensCss, 'dark', 'mono', 0);
    const ground = body(tokens, 'regular', harshestBackdrop('dark'));
    expect(lowest(tokens, '--text-3', ground)).toBeLessThan(QUIET_FLOOR);
  });
});
