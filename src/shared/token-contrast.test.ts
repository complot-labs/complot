import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  BLACK,
  baseSurfaces,
  CONTRAST_STEPS,
  clampBackdrop,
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

  /**
   * A filled control that waits ("Send answer" with nothing chosen, the send button with
   * nothing typed) is quiet but readable: its label is drawn on its own fill, where the
   * disabled ink of the plain layers falls under its floor. The ink and the fill are read from
   * the rules that draw them, so a rule that goes back fails here.
   */
  const WAITING = [
    {
      name: 'the kit button',
      file: '../renderer/styles/ui/controls.css',
      rule: /\[data-variant="primary"\], \[data-fill\]\) \{\s*background: var\((--[\w-]+)\);\s*color: var\((--[\w-]+)\);/,
    },
    {
      name: 'the send button',
      file: '../renderer/features/composer/composer.css',
      rule: /&:disabled \{\s*background: var\((--[\w-]+)\);\s*color: var\((--[\w-]+)\);/,
    },
  ] as const;

  for (const theme of THEMES) {
    for (const step of CONTRAST_STEPS) {
      it(`${theme}, contrast ${step}: a filled control that waits carries its label`, () => {
        const tokens = tokensFor(css, theme, 'mono', step);
        for (const { name, file, rule } of WAITING) {
          const found = rule.exec(readFileSync(join(here, file), 'utf8'));
          expect(found, `${name}: the rule of the waiting state`).not.toBeNull();
          const [, fill = '', ink = ''] = found ?? [];
          const on = baseSurfaces(tokens).map((layer) => ({
            name: `${fill} over ${layer.name}`,
            color: over(tokenColor(tokens, fill), layer.color),
          }));
          const low = worst(measure(tokens, ink, on));
          expect(low.ratio, `${name}: ${ink} on ${low.surface}`).toBeGreaterThanOrEqual(
            FLOOR.text3,
          );
        }
      });
    }
  }
});

describe('ink over glass', () => {
  /**
   * With a picture or a page behind it, the tint alone cannot keep the text: over white a dark
   * body would have to be 91 % its own layer. The filter's clamp does it instead: it bounds how
   * bright (dark glass) or how dark (light glass) the backdrop can reach the body. What every
   * weight then keeps over anything, on the body and on every row state:
   */
  const OVER_ANYTHING = {
    /** A name: as on the app's own layers. */
    name: 7,
    /** An explanation: body text. */
    explanation: 4.5,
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

    it(`${theme}: over the harshest backdrop names and explanations keep their floor on every weight`, () => {
      const tokens = tokensFor(css, theme, 'mono', 0);
      const behind = harshestBackdrop(theme);
      const low = (weight: GlassWeight, ink: string) =>
        worst(measure(tokens, ink, glassSurfaces(tokens, weight, behind)));
      for (const weight of GLASS_WEIGHTS) {
        expect(
          low(weight, '--text').ratio,
          `--text on ${low(weight, '--text').surface}`,
        ).toBeGreaterThanOrEqual(OVER_ANYTHING.name);
        expect(
          low(weight, '--text-2').ratio,
          `--text-2 on ${low(weight, '--text-2').surface}`,
        ).toBeGreaterThanOrEqual(OVER_ANYTHING.explanation);
      }
    });

    /**
     * A dialog stands on the scrim and is read for long: what is behind it must not come
     * through as paler and darker patches. Between the darkest and the lightest thing the
     * scrim can leave behind it (black and white, veiled, then clamped by the filter) its
     * body moves by at most a few of the 255 steps; at the thick tint it moved by tens.
     */
    it(`${theme}: a dialog's body is even over whatever the scrim leaves behind it`, () => {
      const tokens = tokensFor(css, theme, 'mono', 0);
      const scrim = tokenColor(tokens, '--scrim');
      const spread = (weight: GlassWeight): number => {
        const [dark] = glassSurfaces(tokens, weight, over(scrim, BLACK));
        const [bright] = glassSurfaces(tokens, weight, over(scrim, WHITE));
        return Math.abs((bright?.color.g ?? 0) - (dark?.color.g ?? 0));
      };
      expect(spread('dialog'), 'the dialog body, black to white behind it').toBeLessThanOrEqual(6);
      expect(spread('thick'), 'the thick body: why a dialog is not thick').toBeGreaterThan(10);
      // The caption buttons are told the same veil the page draws.
      expect(Number.parseFloat(tokens.get('--scrim-k') ?? '') / 100).toBeCloseTo(scrim.a, 5);
    });

    /**
     * The translucent window: the sidebar is frosted over the base, the surface with the
     * living background on it. Blurred, the glow reaches the pane as a faint haze of ink, a few
     * percent where the sidebar stands (its light is heaviest at the far corner); 15 % is held here. On
     * the pane, every ink level keeps the floor it keeps on the solid sidebar.
     */
    it(`${theme}: the frosted sidebar reads as the solid one over the living background`, () => {
      for (const step of CONTRAST_STEPS) {
        const tokens = tokensFor(css, theme, 'mono', step);
        const base = tokenColor(tokens, '--bg-surface');
        const haze = over({ ...tokenColor(tokens, '--text'), a: 0.15 }, base);
        const on = [base, haze].flatMap((behind, index) =>
          glassSurfaces(tokens, 'frost', behind).map((surface) => ({
            ...surface,
            name: `${surface.name} over the ${index === 0 ? 'base' : 'haze'}, contrast ${step}`,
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
    });

    /**
     * The background the translucent window draws, at its harshest: the glow at its brightest
     * (Intensity at 100, with the accent's extra) and one's own picture as white behind dark or
     * black behind light, covered by the surface (`--picture-dim`). Behind the chat column both
     * are veiled (`--veil-tint`, `--veil-tint-picture`), and the thread keeps every floor there;
     * the frosted sidebar keeps its floors over the covered picture.
     */
    it(`${theme}: the thread and the sidebar read over the glow and over a picture`, () => {
      for (const step of CONTRAST_STEPS) {
        const tokens = tokensFor(css, theme, 'mono', step);
        const base = tokenColor(tokens, '--bg-surface');
        const share = (name: string): number => Number.parseFloat(tokens.get(name) ?? '') / 100;
        const strongest = Math.min(
          1,
          Number.parseFloat(tokens.get('--backdrop-alpha') ?? '') * 1.2,
        );
        const glow = over({ ...tokenColor(tokens, '--text'), a: strongest }, base);
        const picture = over({ ...base, a: share('--picture-dim') }, harshestBackdrop(theme));
        const column = [
          {
            name: `the veil over the glow, contrast ${step}`,
            color: over({ ...base, a: share('--veil-tint') }, glow),
          },
          {
            name: `the veil over a picture, contrast ${step}`,
            color: over({ ...base, a: share('--veil-tint-picture') }, picture),
          },
        ];
        const sidebar = glassSurfaces(tokens, 'frost', picture).map((surface) => ({
          ...surface,
          name: `${surface.name} over a picture, contrast ${step}`,
        }));
        for (const on of [column, sidebar]) {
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
  }

  it('reads a body as the browser paints it', () => {
    const tokens = tokensFor(css, 'dark', 'mono', 0);
    const raised = tokenColor(tokens, '--bg-raised');
    // Over black a dark body is the tint's share of its layer: the clamp leaves black alone.
    const tint = glassTint(tokens, 'regular');
    const [dim] = glassSurfaces(tokens, 'regular', BLACK);
    expect(dim?.color.r).toBeCloseTo(raised.r * tint, 5);
    // Over white it is that share of the layer and the rest white as the clamp lets it through.
    const white = clampBackdrop(tokens, WHITE);
    expect(white.r).toBeGreaterThan(0);
    expect(white.r).toBeLessThan(255);
    const [body] = glassSurfaces(tokens, 'regular', WHITE);
    expect(body?.color.r).toBeCloseTo(raised.r * tint + white.r * (1 - tint), 5);
    // Light glass is clamped from the other side: black is lifted, white stays white.
    const light = tokensFor(css, 'light', 'mono', 0);
    expect(clampBackdrop(light, BLACK).r).toBeGreaterThan(0);
    expect(clampBackdrop(light, WHITE).r).toBe(255);
    // The bar has no sheen; the others do.
    expect(glassSurfaces(tokens, 'bar', WHITE).map((surface) => surface.name)).toEqual([
      'bar',
      'bar + hover',
      'bar + selected',
    ]);
    expect(glassSurfaces(tokens, 'thick', WHITE)).toHaveLength(4);
  });

  it('fails without the clamp, and with a thinner body: the check is not vacuous', () => {
    const open = css.replace(/--glass-clamp: [^;]+;/g, '--glass-clamp: brightness(1);');
    const thin = css.replace(/--glass-tint: [0-9.]+%/g, '--glass-tint: 40%');
    for (const changed of [open, thin]) {
      expect(changed).not.toBe(css);
      for (const theme of THEMES) {
        const tokens = tokensFor(changed, theme, 'mono', 0);
        const on = glassSurfaces(tokens, 'regular', harshestBackdrop(theme));
        expect(worst(measure(tokens, '--text-2', on)).ratio).toBeLessThan(
          OVER_ANYTHING.explanation,
        );
      }
    }
    const dark = tokensFor(open, 'dark', 'mono', 0);
    expect(
      worst(measure(dark, '--text', glassSurfaces(dark, 'regular', harshestBackdrop('dark'))))
        .ratio,
    ).toBeLessThan(OVER_ANYTHING.name);
  });

  it('says which tint would hold a floor', () => {
    const dark = tokensFor(css, 'dark', 'mono', 0);
    // A name at 7:1 over white: what the thick body is made of today.
    expect(tintToHold(dark, 'dark', 'thick', '--text', 7)).toBeLessThanOrEqual(
      glassTint(dark, 'thick'),
    );
    // An explanation at 7:1 over white: more than the pill's body has, and what a menu's has.
    expect(tintToHold(dark, 'dark', 'regular', '--text-2', 7)).toBeGreaterThan(
      glassTint(dark, 'regular'),
    );
    expect(tintToHold(dark, 'dark', 'thick', '--text-2', 7)).toBeLessThanOrEqual(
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
