/**
 * Prints how well each ink level reads on each surface, straight from
 * `src/renderer/styles/tokens.css`: both modes, every accent preset, every
 * step of Appearance → Contrast. The same numbers are held by a unit test
 * (`src/shared/token-contrast.test.ts`); this is the table to read.
 *
 *   node scripts/contrast-table.ts [--css <file>] [--all]
 *
 * `--css` reads another stylesheet (an older tokens.css, to compare).
 * `--all` lists every surface instead of the worst one per ink.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACCENT_PRESETS,
  CONTRAST_STEPS,
  hexOf,
  measure,
  over,
  ratio,
  surfaces,
  type ThemeName,
  tokenColor,
  tokensFor,
  worst,
} from '../src/renderer/styles/token-contrast.ts';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cssAt = args.indexOf('--css');
const file =
  cssAt >= 0 && args[cssAt + 1] !== undefined
    ? (args[cssAt + 1] as string)
    : join(here, '../src/renderer/styles/tokens.css');
const all = args.includes('--all');
const css = readFileSync(file, 'utf8');

const INKS = ['--text', '--text-2', '--text-3', '--text-4'] as const;
const STATES = ['--ok', '--warn', '--bad', '--busy'] as const;
const fixed = (value: number): string => value.toFixed(2).padStart(5);
const step = (value: number): string => (value > 0 ? `+${value}` : String(value));

process.stdout.write(`${file}\n\n`);
process.stdout.write(
  'Ink levels: the lowest ratio over every surface (layer, layer + hover, layer + selected)\n',
);
for (const theme of ['dark', 'light'] as readonly ThemeName[]) {
  for (const contrast of CONTRAST_STEPS) {
    const tokens = tokensFor(css, theme, 'mono', contrast);
    const on = surfaces(tokens);
    const cells = INKS.map((ink) => {
      const low = worst(measure(tokens, ink, on));
      return `${ink} ${low.inkHex} ${fixed(low.ratio)} (${low.surface})`;
    });
    process.stdout.write(
      `${theme.padEnd(5)} ${step(contrast).padStart(2)}  ${cells.join('  |  ')}\n`,
    );
    if (all) {
      for (const ink of INKS) {
        for (const entry of measure(tokens, ink, on)) {
          process.stdout.write(
            `           ${ink.padEnd(8)} on ${entry.surface.padEnd(20)} ${entry.surfaceHex} ${fixed(entry.ratio)}\n`,
          );
        }
      }
    }
  }
}

process.stdout.write(
  '\nState colors as text, contrast step 0: the lowest ratio over the four layers and over its own soft chip\n',
);
for (const theme of ['dark', 'light'] as readonly ThemeName[]) {
  const tokens = tokensFor(css, theme, 'mono', 0);
  const on = surfaces(tokens).filter((surface) => !surface.name.includes('+'));
  const cells = STATES.map((state) => {
    const low = worst(measure(tokens, state, on));
    const chip = on.map((surface) => {
      const soft = over(tokenColor(tokens, `${state}-soft`), surface.color);
      return ratio(tokenColor(tokens, state), soft);
    });
    return `${state} ${hexOf(tokenColor(tokens, state))} ${fixed(low.ratio)} (${low.surface}) chip ${fixed(Math.min(...chip))}`;
  });
  process.stdout.write(`${theme.padEnd(5)}  ${cells.join('  |  ')}\n`);
}

process.stdout.write(
  '\nAccents, contrast step 0: the accent as text over every surface, and the text on an accent fill\n',
);
for (const theme of ['dark', 'light'] as readonly ThemeName[]) {
  for (const accent of ACCENT_PRESETS) {
    const tokens = tokensFor(css, theme, accent, 0);
    const on = surfaces(tokens);
    const text = worst(measure(tokens, '--accent-text', on));
    const fill = ratio(tokenColor(tokens, '--on-accent'), tokenColor(tokens, '--accent'));
    process.stdout.write(
      `${theme.padEnd(5)} ${accent.padEnd(7)} --accent-text ${text.inkHex} ${fixed(text.ratio)} (${text.surface})  |  --on-accent on --accent ${fixed(fill)}\n`,
    );
  }
}
