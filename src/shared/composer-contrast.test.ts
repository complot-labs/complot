import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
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
 * step of Appearance → Contrast, at rest and under the pointer's fill; and it keeps them where
 * the pill's own light is at its brightest and where its foot's shade is at its darkest.
 */

const here = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(join(here, '../renderer/styles/tokens.css'), 'utf8');
const composerCss = readFileSync(join(here, '../renderer/features/composer/composer.css'), 'utf8');
const THEMES: readonly ThemeName[] = ['dark', 'light'];

/** The text typed in the box: the level for small body text, with room to spare. */
const TEXT_FLOOR = 7;
/** The placeholder, the effort beside the model, the glyphs: the level for body text. */
const QUIET_FLOOR = 4.5;
/** A glyph under the pill's light at full strength, which only its top edge has: a shape that reads. */
const SHAPE_FLOOR = 3;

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

/**
 * What the pill lays over its body, as composer.css asks for it: its light and its shade. Each
 * is a gradient from a token to nothing, so the token is the wash at its strongest.
 */
function pillWashes(css: string): string[] {
  const card = /\.composer-card\s*\{([^}]*)/.exec(css)?.[1] ?? '';
  const sheen = /--glass-sheen:([^;]*);/.exec(card)?.[1] ?? '';
  return [...sheen.matchAll(/gradient\([^,]*,\s*var\((--[a-z0-9-]+)\)/g)].map(
    (match) => match[1] ?? '',
  );
}

/** Send with nothing to send, as composer.css draws it: its fill and the ink of its arrow. */
function sleepingSend(css: string): { fill: string; ink: string } {
  const found = /&:disabled \{\s*background: var\((--[\w-]+)\);\s*color: var\((--[\w-]+)\);/.exec(
    css,
  );
  if (found === null) throw new Error('Send has no rule for the time it has nothing to send');
  return { fill: found[1] ?? '', ink: found[2] ?? '' };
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
  const washes = pillWashes(composerCss);

  it('reads the light and the shade the pill asks for', () => {
    expect(washes).toEqual(['--pill-light', '--pill-shade']);
  });

  for (const theme of THEMES) {
    for (const step of CONTRAST_STEPS) {
      it(`${theme}, contrast ${step}: text, placeholder and controls on the pill's own body`, () => {
        const tokens = tokensFor(tokensCss, theme, 'mono', step);
        const plain = body(tokens, weight, harshestBackdrop(theme));
        // The body as it is, then under each wash at full strength (it only fades from there).
        const grounds = [plain, ...washes.map((wash) => over(tokenColor(tokens, wash), plain))];
        for (const ground of grounds) {
          expect(lowest(tokens, '--text', ground), 'the text').toBeGreaterThanOrEqual(TEXT_FLOOR);
          expect(lowest(tokens, placeholder, ground), 'the placeholder').toBeGreaterThanOrEqual(
            QUIET_FLOOR,
          );
          expect(lowest(tokens, '--text-2', ground), 'the second ink').toBeGreaterThanOrEqual(
            QUIET_FLOOR,
          );
        }
      });
    }
  }

  /**
   * Send asleep is the quiet fill; every accent preset is still measured, in case a theme ever
   * tints what its arrow stands on: on the pill's body as it is and under its shade, where Send
   * stands. Under the light at full strength, which only the pill's top edge has, it stays a
   * shape that reads.
   */
  const send = sleepingSend(composerCss);
  for (const theme of THEMES) {
    for (const accent of ACCENT_PRESETS) {
      it(`${theme}, ${accent}: Send asleep keeps its arrow on the pill`, () => {
        for (const step of CONTRAST_STEPS) {
          const tokens = tokensFor(tokensCss, theme, accent, step);
          const plain = body(tokens, weight, harshestBackdrop(theme));
          const ink = tokenColor(tokens, send.ink);
          const on = (ground: Rgba): number => {
            const fill = over(tokenColor(tokens, send.fill), ground);
            return ratio(ink.a < 1 ? over(ink, fill) : ink, fill);
          };
          const shade = over(tokenColor(tokens, '--pill-shade'), plain);
          const light = over(tokenColor(tokens, '--pill-light'), plain);
          expect(on(plain), `contrast ${step}, on the body`).toBeGreaterThanOrEqual(QUIET_FLOOR);
          expect(on(shade), `contrast ${step}, under the shade`).toBeGreaterThanOrEqual(
            QUIET_FLOOR,
          );
          expect(on(light), `contrast ${step}, under the light`).toBeGreaterThanOrEqual(
            SHAPE_FLOOR,
          );
        }
      });
    }
  }

  it('fails the ink of what cannot be used on Send asleep: the check of Send is not vacuous', () => {
    const tokens = tokensFor(tokensCss, 'dark', 'mono', 0);
    const plain = body(tokens, weight, harshestBackdrop('dark'));
    const fill = over(tokenColor(tokens, send.fill), plain);
    const quiet = tokenColor(tokens, '--text-4');
    expect(ratio(quiet.a < 1 ? over(quiet, fill) : quiet, fill)).toBeLessThan(QUIET_FLOOR);
  });

  it('fails the regular body the pill had: the check is not vacuous', () => {
    const tokens = tokensFor(tokensCss, 'dark', 'mono', 0);
    const ground = body(tokens, 'regular', harshestBackdrop('dark'));
    expect(lowest(tokens, '--text-3', ground)).toBeLessThan(QUIET_FLOOR);
  });
});
