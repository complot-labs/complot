import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  baseSurfaces,
  CONTRAST_STEPS,
  hexOf,
  over,
  type Rgba,
  ratio,
  type ThemeName,
  tokenColor,
  tokensFor,
} from '../renderer/styles/token-contrast';
import { AGENT_COLORS } from './agents';

/**
 * A state's word on its own soft chip: the badge beside an agent's name ("Working", "Failed")
 * and the roster's chip ("Take over"). The header of a room carries the agent's light (9% of
 * its color over the card, agents.css `.ag-head::before`), and the roster's chip lays its tone
 * over the window's own ground (`.ag-verb`). On every one of those grounds, for every agent
 * color, in both modes and at every step of Appearance → Contrast, the word reads at 4.5:1.
 */

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../renderer/styles/tokens.css'), 'utf8');
const THEMES: readonly ThemeName[] = ['dark', 'light'];
const STATES = ['ok', 'bad', 'warn', 'busy'] as const;

/** An agent's light in a room's header. */
const LIGHT = 0.09;
/**
 * Body text: the level for body text, and a margin. A small word is drawn lighter at its edges
 * than its color: on screen it reads about 0.1 under what its colors give (the review of
 * 2026-12-07 measured 4.40 where the plain colors give 4.51).
 */
const FLOOR = 4.5 + 0.15;

const tint = (color: Rgba, share: number): Rgba => ({ ...color, a: share });

function grounds(tokens: ReadonlyMap<string, string>): { name: string; color: Rgba }[] {
  const list = baseSurfaces(tokens).map((layer) => ({ name: layer.name, color: layer.color }));
  const card = tokenColor(tokens, '--bg-surface');
  for (const agent of AGENT_COLORS) {
    const light = tint(tokenColor(tokens, `--agent-${agent}`), LIGHT);
    list.push({ name: `a room's header in ${agent}`, color: over(light, card) });
  }
  return list;
}

describe('a state word on its soft chip reads wherever the chip stands', () => {
  for (const theme of THEMES) {
    for (const step of CONTRAST_STEPS) {
      it(`${theme}, contrast ${step}: badges on every ground, the roster's chip on the window`, () => {
        const tokens = tokensFor(css, theme, 'mono', step);
        for (const state of STATES) {
          const word = tokenColor(tokens, `--${state}-chip`);
          const soft = tokenColor(tokens, `--${state}-soft`);
          for (const ground of grounds(tokens)) {
            const chip = over(soft, ground.color);
            expect(
              ratio(word, chip),
              `--${state}-chip ${hexOf(word)} on ${hexOf(chip)} (${ground.name})`,
            ).toBeGreaterThanOrEqual(FLOOR);
          }
        }
        // The roster's chip: its tone mixed into the window's own ground, not over a row's fill.
        const warn = tokenColor(tokens, '--warn');
        const window = tokenColor(tokens, '--bg-window-solid');
        const roster = over(tint(warn, 0.14), window);
        expect(
          ratio(tokenColor(tokens, '--warn-chip'), roster),
          `the roster's chip ${hexOf(roster)}`,
        ).toBeGreaterThanOrEqual(FLOOR);
      });
    }
  }

  it('the plain state color is what fell under the floor: the reason the chip has its own', () => {
    // The light header in blue, as the review measured it: "Working" in the plain color.
    const tokens = tokensFor(css, 'light', 'mono', 0);
    const card = tokenColor(tokens, '--bg-surface');
    const blue = over(tint(tokenColor(tokens, '--agent-blue'), LIGHT), card);
    const chip = over(tokenColor(tokens, '--busy-soft'), blue);
    expect(ratio(tokenColor(tokens, '--busy'), chip)).toBeLessThan(FLOOR);
    expect(ratio(tokenColor(tokens, '--busy-chip'), chip)).toBeGreaterThanOrEqual(FLOOR);
  });
});
