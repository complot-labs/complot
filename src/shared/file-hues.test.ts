import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FILE_HUES } from '../renderer/features/dock/files/hues';
import {
  measure,
  surfaces,
  type ThemeName,
  tokenColor,
  tokensFor,
  worst,
} from '../renderer/styles/token-contrast';

/**
 * The hues of the Files tab's glyphs, held as numbers: each family's hue is a color the
 * screen can show (inside sRGB, so no mode clips it into another hue) and reads on every
 * layer, under the hover fill and under the selected fill, in both modes. A glyph is not
 * words: it is held at the metadata ink's 4.5:1 (the dark mode lands near 7:1, the light one
 * above 5:1). The test lives beside the shared code because it reads files from disk.
 */
const here = dirname(fileURLToPath(import.meta.url));
const renderer = join(here, '..', 'renderer');
const tokensCss = readFileSync(join(renderer, 'styles', 'tokens.css'), 'utf8');
const filesCss = readFileSync(join(renderer, 'features', 'dock', 'files', 'files.css'), 'utf8');

const FLOOR = 4.5;
const THEMES: readonly ThemeName[] = ['dark', 'light'];

describe('the hues of the Files tab', () => {
  for (const theme of THEMES) {
    it(`${theme}: every hue is inside sRGB`, () => {
      const tokens = tokensFor(tokensCss, theme, 'mono', 0);
      for (const hue of FILE_HUES) {
        const color = tokenColor(tokens, `--file-${hue}`);
        for (const channel of [color.r, color.g, color.b]) {
          expect(channel, `--file-${hue}`).toBeGreaterThanOrEqual(-0.5);
          expect(channel, `--file-${hue}`).toBeLessThanOrEqual(255.5);
        }
      }
    });

    it(`${theme}: every hue reads on every layer, hovered and selected`, () => {
      const tokens = tokensFor(tokensCss, theme, 'mono', 0);
      const on = surfaces(tokens);
      for (const hue of FILE_HUES) {
        const low = worst(measure(tokens, `--file-${hue}`, on));
        expect(low.ratio, `--file-${hue} on ${low.surface}`).toBeGreaterThanOrEqual(FLOOR);
      }
    });
  }

  it('every family has its hue drawn by the row', () => {
    for (const hue of FILE_HUES) {
      const rule = new RegExp(
        `&\\[data-hue="${hue}"\\]\\s*\\{\\s*color:\\s*var\\(--file-${hue}\\);`,
      );
      expect(filesCss, hue).toMatch(rule);
    }
  });

  it('the families are told apart: no two share a hue', () => {
    const angles = FILE_HUES.map((hue) => {
      const found = new RegExp(`--file-${hue}:\\s*oklch\\(.*\\s(\\d+)\\);`).exec(tokensCss);
      return Number(found?.[1]);
    });
    expect(angles.every(Number.isFinite)).toBe(true);
    const sorted = [...angles].sort((a, b) => a - b);
    const gaps = sorted.map(
      (angle, index) => (sorted[index + 1] ?? (sorted[0] ?? 0) + 360) - angle,
    );
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(30);
  });
});
