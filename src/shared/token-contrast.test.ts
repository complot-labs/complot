import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  baseSurfaces,
  CONTRAST_STEPS,
  evaluateMath,
  GLASS_WEIGHTS,
  type GlassWeight,
  glassSurfaces,
  glassTint,
  harshestBackdrop,
  measure,
  over,
  parseColor,
  ratio,
  surfaces,
  type ThemeName,
  tintToHold,
  tokenColor,
  tokensFor,
  WHITE,
  worst,
} from '../renderer/styles/token-contrast';

/**
 * The legibility of the app's text, held as numbers: every ink level on every
 * surface, in both modes, with every accent, at every step of Appearance →
 * Contrast. `node scripts/contrast-table.ts` prints the same as a table. The
 * test lives beside the shared code because it reads a file from disk, which
 * the tests of the interface cannot.
 */

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../renderer/styles/tokens.css'), 'utf8');
const THEMES: readonly ThemeName[] = ['dark', 'light'];

/** The ratio each ink level keeps on every surface it is drawn on. */
const FLOOR = {
  /** Names: close to the most the mode can give. */
  text: 12,
  /** Explanations: the enhanced level for body text. */
  text2: 7,
  /** Metadata: the level for body text. */
  text3: 4.5,
  /** What cannot be used now: still a shape that reads, on the plain layers. */
  text4: 3,
  /** A state or an accent drawn as words. */
  colored: 4.5,
} as const;

describe('ink levels', () => {
  for (const theme of THEMES) {
    for (const step of CONTRAST_STEPS) {
      it(`${theme}, contrast ${step}: every level reads on every surface`, () => {
        const tokens = tokensFor(css, theme, 'mono', step);
        const on = surfaces(tokens);
        const low = (ink: string) => worst(measure(tokens, ink, on));
        expect(low('--text').ratio, `--text on ${low('--text').surface}`).toBeGreaterThanOrEqual(
          FLOOR.text,
        );
        expect(
          low('--text-2').ratio,
          `--text-2 on ${low('--text-2').surface}`,
        ).toBeGreaterThanOrEqual(FLOOR.text2);
        expect(
          low('--text-3').ratio,
          `--text-3 on ${low('--text-3').surface}`,
        ).toBeGreaterThanOrEqual(FLOOR.text3);
        const disabled = worst(measure(tokens, '--text-4', baseSurfaces(tokens)));
        expect(disabled.ratio, `--text-4 on ${disabled.surface}`).toBeGreaterThanOrEqual(
          FLOOR.text4,
        );
      });

      it(`${theme}, contrast ${step}: the levels stay in order`, () => {
        const tokens = tokensFor(css, theme, 'mono', step);
        const surface = [{ name: 'surface', color: tokenColor(tokens, '--bg-surface') }];
        const at = (ink: string) => worst(measure(tokens, ink, surface)).ratio;
        expect(at('--text')).toBeGreaterThan(at('--text-2'));
        expect(at('--text-2')).toBeGreaterThan(at('--text-3'));
        expect(at('--text-3')).toBeGreaterThan(at('--text-4'));
      });
    }
  }

  it('gains contrast with every step up, and never loses it under the floor going down', () => {
    for (const theme of THEMES) {
      const at = (step: number, ink: string) => {
        const tokens = tokensFor(css, theme, 'mono', step);
        return worst(measure(tokens, ink, surfaces(tokens))).ratio;
      };
      for (const ink of ['--text-2', '--text-3']) {
        expect(at(1, ink)).toBeGreaterThan(at(0, ink));
        expect(at(2, ink)).toBeGreaterThan(at(1, ink));
        expect(at(-2, ink)).toBeLessThanOrEqual(at(0, ink));
      }
    }
  });
});

describe('colors drawn as words', () => {
  for (const theme of THEMES) {
    it(`${theme}: a state color reads on the layers and on its own soft chip`, () => {
      const tokens = tokensFor(css, theme, 'mono', 0);
      const layers = baseSurfaces(tokens);
      for (const state of ['--ok', '--warn', '--bad', '--busy']) {
        const low = worst(measure(tokens, state, layers));
        expect(low.ratio, `${state} on ${low.surface}`).toBeGreaterThanOrEqual(FLOOR.colored);
        for (const layer of layers) {
          const chip = over(tokenColor(tokens, `${state}-soft`), layer.color);
          expect(
            ratio(tokenColor(tokens, state), chip),
            `${state} on its chip over ${layer.name}`,
          ).toBeGreaterThanOrEqual(FLOOR.colored);
        }
      }
    });

    for (const accent of ACCENT_PRESETS) {
      it(`${theme}, ${accent}: the accent reads as text and carries its own text`, () => {
        const tokens = tokensFor(css, theme, accent, 0);
        const low = worst(measure(tokens, '--accent-text', surfaces(tokens)));
        expect(low.ratio, `--accent-text on ${low.surface}`).toBeGreaterThanOrEqual(FLOOR.colored);
        expect(
          ratio(tokenColor(tokens, '--on-accent'), tokenColor(tokens, '--accent')),
          '--on-accent on --accent',
        ).toBeGreaterThanOrEqual(FLOOR.colored);
      });
    }
  }
});

describe('fills that carry words', () => {
  for (const theme of THEMES) {
    it(`${theme}: the confirm button of a loss and of a lifted limit carries its label`, () => {
      const tokens = tokensFor(css, theme, 'mono', 0);
      for (const [text, fill] of [
        ['--on-bad', '--bad'],
        ['--on-warn', '--warn'],
      ] as const) {
        expect(
          ratio(tokenColor(tokens, text), tokenColor(tokens, fill)),
          `${text} on ${fill}`,
        ).toBeGreaterThanOrEqual(FLOOR.colored);
      }
    });
  }
});

describe('ink over glass', () => {
  /**
   * With a picture or a page behind it, the material cannot keep every level: at 7:1 over white
   * an explanation would need a dark body that is 91 % its own layer. What it keeps is this.
   */
  const OVER_ANYTHING = {
    /** A name on what is read (menus, popovers, dialogs, toasts): body text, on every row state. */
    thickName: 4.5,
    /** An explanation there: still a shape that reads. */
    thickExplanation: 3,
    /** A name on what only holds a few controls (the pill, the chips, a header bar). */
    name: 3,
  } as const;

  for (const theme of THEMES) {
    it(`${theme}: over the app's own layers every level keeps its floor on every weight`, () => {
      for (const step of CONTRAST_STEPS) {
        const tokens = tokensFor(css, theme, 'mono', step);
        for (const weight of GLASS_WEIGHTS) {
          const on = baseSurfaces(tokens).flatMap((layer) =>
            glassSurfaces(tokens, weight, layer.color).map((surface) => ({
              ...surface,
              name: `${surface.name} over ${layer.name}, contrast ${step}`,
            })),
          );
          const low = (ink: string) => worst(measure(tokens, ink, on));
          expect(low('--text').ratio, `--text on ${low('--text').surface}`).toBeGreaterThanOrEqual(
            FLOOR.text,
          );
          expect(
            low('--text-2').ratio,
            `--text-2 on ${low('--text-2').surface}`,
          ).toBeGreaterThanOrEqual(FLOOR.text2);
          expect(
            low('--text-3').ratio,
            `--text-3 on ${low('--text-3').surface}`,
          ).toBeGreaterThanOrEqual(FLOOR.text3);
        }
      }
    });

    it(`${theme}: over the harshest backdrop a name still reads on every weight`, () => {
      const tokens = tokensFor(css, theme, 'mono', 0);
      const behind = harshestBackdrop(theme);
      const low = (weight: GlassWeight, ink: string) =>
        worst(measure(tokens, ink, glassSurfaces(tokens, weight, behind)));
      expect(
        low('thick', '--text').ratio,
        `--text on ${low('thick', '--text').surface}`,
      ).toBeGreaterThanOrEqual(OVER_ANYTHING.thickName);
      expect(
        low('thick', '--text-2').ratio,
        `--text-2 on ${low('thick', '--text-2').surface}`,
      ).toBeGreaterThanOrEqual(OVER_ANYTHING.thickExplanation);
      for (const weight of ['regular', 'bar'] as const) {
        expect(
          low(weight, '--text').ratio,
          `--text on ${low(weight, '--text').surface}`,
        ).toBeGreaterThanOrEqual(OVER_ANYTHING.name);
      }
    });
  }

  it('reads a body as the browser paints it', () => {
    const tokens = tokensFor(css, 'dark', 'mono', 0);
    const raised = tokenColor(tokens, '--bg-raised');
    // Over its own layer a body is that layer, whatever its tint.
    const [same] = glassSurfaces(tokens, 'thick', raised);
    expect(same?.color.r).toBeCloseTo(raised.r, 5);
    // Over white it is the tint's share of the layer and the rest white.
    const tint = glassTint(tokens, 'regular');
    const [body] = glassSurfaces(tokens, 'regular', WHITE);
    expect(body?.color.r).toBeCloseTo(raised.r * tint + 255 * (1 - tint), 5);
    // The bar has no sheen; the others do.
    expect(glassSurfaces(tokens, 'bar', WHITE).map((surface) => surface.name)).toEqual([
      'bar',
      'bar + hover',
      'bar + selected',
    ]);
    expect(glassSurfaces(tokens, 'thick', WHITE)).toHaveLength(4);
  });

  it('fails when the material is too thin: the check is not vacuous', () => {
    const thin = css.replace(/--glass-tint-thick: [0-9.]+%/g, '--glass-tint-thick: 58%');
    expect(thin).not.toBe(css);
    for (const theme of THEMES) {
      const tokens = tokensFor(thin, theme, 'mono', 0);
      const on = glassSurfaces(tokens, 'thick', harshestBackdrop(theme));
      expect(worst(measure(tokens, '--text-2', on)).ratio).toBeLessThan(
        OVER_ANYTHING.thickExplanation,
      );
    }
    const dark = tokensFor(thin, 'dark', 'mono', 0);
    expect(
      worst(measure(dark, '--text', glassSurfaces(dark, 'thick', harshestBackdrop('dark')))).ratio,
    ).toBeLessThan(OVER_ANYTHING.thickName);
  });

  it('says which tint would hold a floor', () => {
    const dark = tokensFor(css, 'dark', 'mono', 0);
    // A name at 7:1 over white: what the thick body is made of today.
    expect(tintToHold(dark, 'dark', 'thick', '--text', 7)).toBeLessThanOrEqual(
      glassTint(dark, 'thick'),
    );
    // An explanation at 7:1 over white: more than any weight has.
    expect(tintToHold(dark, 'dark', 'thick', '--text-2', 7)).toBeGreaterThan(
      glassTint(dark, 'thick'),
    );
  });
});

describe('reading the stylesheet', () => {
  it('mixes as the browser does', () => {
    expect(parseColor('color-mix(in srgb, #ffffff 50%, #000000)')).toMatchObject({
      r: 127.5,
      g: 127.5,
      b: 127.5,
      a: 1,
    });
    // The second share is what the first leaves.
    expect(parseColor('color-mix(in srgb, #ffffff, #000000 25%)').r).toBeCloseTo(191.25, 5);
    // Into transparent: the color keeps its channels and takes the share as its alpha.
    const faded = parseColor('color-mix(in srgb, #ffffff 8%, transparent)');
    expect(faded.r).toBeCloseTo(255, 5);
    expect(faded.a).toBeCloseTo(0.08, 5);
    expect(parseColor('color-mix(in srgb, #ffffff calc(50% * 1.2), #000000)').r).toBeCloseTo(
      153,
      5,
    );
  });

  it('does the math of a share', () => {
    expect(evaluateMath('calc(66% * 1.12)')).toBeCloseTo(73.92, 5);
    expect(evaluateMath('clamp(75%, calc(78% * 0.7972), 100%)')).toBe(75);
    expect(evaluateMath('clamp(75%, calc(78% * 1.2544), 100%)')).toBeCloseTo(97.84, 2);
    expect(evaluateMath('clamp(75%, calc(78% * 2), 100%)')).toBe(100);
    expect(evaluateMath('max(10, 2 + 3 * 4)')).toBe(14);
  });

  it('resolves a mode, an accent and a contrast step', () => {
    const dark = tokensFor(css, 'dark', 'blue', 1);
    const light = tokensFor(css, 'light', 'mono', 0);
    expect(tokenColor(dark, '--seed-accent')).toEqual(tokenColor(dark, '--accent-blue'));
    expect(tokenColor(light, '--seed-accent')).toEqual(tokenColor(light, '--seed-ink'));
    expect(Number(dark.get('--contrast-k'))).toBeCloseTo(1.12, 5);
    expect(ratio(tokenColor(dark, '--text'), tokenColor(dark, '--bg-surface'))).toBeGreaterThan(
      ratio(tokenColor(dark, '--text-2'), tokenColor(dark, '--bg-surface')),
    );
  });

  it('fails when a level is too faint: the check is not vacuous', () => {
    // The ink levels as they were before they were measured.
    const faint = css
      .replace(/--mix-text-2-min: [\d.]+%/g, '--mix-text-2-min: 0%')
      .replace(/--mix-text-3-min: [\d.]+%/g, '--mix-text-3-min: 0%')
      .replace(/--mix-text-2: [\d.]+%/g, '--mix-text-2: 66%')
      .replace(/--mix-text-3: [\d.]+%/g, '--mix-text-3: 42%');
    expect(faint).not.toBe(css);
    for (const theme of THEMES) {
      const tokens = tokensFor(faint, theme, 'mono', 0);
      const on = surfaces(tokens);
      expect(worst(measure(tokens, '--text-2', on)).ratio).toBeLessThan(FLOOR.text2);
      expect(worst(measure(tokens, '--text-3', on)).ratio).toBeLessThan(FLOOR.text3);
    }
  });
});
