/**
 * Prints how each provider mark's colors read on the app's surfaces, straight from
 * `src/renderer/styles/tokens.css`: both modes, every step of Appearance → Contrast, every
 * surface a mark can sit on (glass included). The same numbers are held by
 * `src/shared/marks-contrast.test.ts`; this is the table to read.
 *
 *   node scripts/mark-contrast.ts [--all]
 *
 * `--all` lists every surface under the floor instead of the lowest one.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARK_FLOOR, markReadings } from '../src/renderer/assets/marks/contrast.ts';
import type { ThemeName } from '../src/renderer/styles/token-contrast.ts';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../src/renderer/styles/tokens.css'), 'utf8');
const all = process.argv.includes('--all');

for (const theme of ['dark', 'light'] as ThemeName[]) {
  console.log(`\n${theme}`);
  for (const reading of markReadings(css, theme)) {
    const low = reading.lowest;
    const mark = low.ratio < MARK_FLOOR ? '  UNDER 3:1' : '';
    console.log(
      `  ${reading.id.padEnd(12)} ${reading.ink.padEnd(28)} ${low.inkHex}  lowest ${low.ratio.toFixed(2)} on ${low.surface} (${low.surfaceHex})${mark} · over anything ${reading.overAnything.ratio.toFixed(2)}`,
    );
    if (all) {
      for (const under of reading.under) {
        console.log(`      ${under.ratio.toFixed(2)} on ${under.surface} (${under.surfaceHex})`);
      }
    }
  }
}
