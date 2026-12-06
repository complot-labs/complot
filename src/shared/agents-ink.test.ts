import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONTRAST_STEPS,
  measure,
  type Rgba,
  ratio,
  surfaces,
  type ThemeName,
  tokenColor,
  tokensFor,
  worst,
} from '../renderer/styles/token-contrast';
import { AGENT_COLORS } from './agents';

/**
 * An agent's color drawn as words (an author's name over a room bubble, the
 * lead mark beside a name) is a step of that color of its own,
 * `--agent-<name>-text`: each color is pulled toward the ink as far as it
 * needs to read as small text, 4.5:1 on every layer, in both modes and at
 * every step of Appearance → Contrast. Nothing draws the plain color as words.
 */
const here = dirname(fileURLToPath(import.meta.url));
const renderer = join(here, '..', 'renderer');
const tokensCss = readFileSync(join(renderer, 'styles', 'tokens.css'), 'utf8');
const agentsCss = readFileSync(join(renderer, 'features', 'agents', 'agents.css'), 'utf8');
const chiefCss = readFileSync(join(renderer, 'features', 'agents', 'chief', 'chief.css'), 'utf8');
const colorsTs = readFileSync(join(renderer, 'features', 'agents', 'colors.ts'), 'utf8');

const FLOOR = 4.5;
const THEMES: readonly ThemeName[] = ['dark', 'light'];

function mix(color: Rgba, ink: Rgba, share: number): Rgba {
  return {
    r: color.r * share + ink.r * (1 - share),
    g: color.g * share + ink.g * (1 - share),
    b: color.b * share + ink.b * (1 - share),
    a: 1,
  };
}

/** The palest reading of a set of inks in a mode: which one, on which surface. */
function palest(theme: ThemeName, step: number, ink: (name: string) => string) {
  const tokens = tokensFor(tokensCss, theme, 'mono', step);
  let low = { at: '', ratio: Number.POSITIVE_INFINITY };
  for (const name of AGENT_COLORS) {
    const found = worst(measure(tokens, ink(name), surfaces(tokens)));
    if (found.ratio < low.ratio)
      low = { at: `${found.ink} on ${found.surface}`, ratio: found.ratio };
  }
  return low;
}

/** The rule for `selector` in a sheet, from its opening brace to its closing one. */
function rule(css: string, selector: string): string {
  const at = css.indexOf(`\n  ${selector} {`);
  if (at < 0) throw new Error(`${selector} is gone`);
  return css.slice(at, css.indexOf('\n  }', at));
}

describe("an agent's color drawn as words", () => {
  for (const theme of THEMES) {
    for (const step of CONTRAST_STEPS) {
      it(`${theme}, contrast ${step}: every color of the palette has a step that reads`, () => {
        const low = palest(theme, step, (name) => `--agent-${name}-text`);
        expect(low.ratio, low.at).toBeGreaterThanOrEqual(FLOOR);
      });
    }
  }

  it('fails the plain color: amber on white is no text', () => {
    const low = palest('light', 0, (name) => `--agent-${name}`);
    expect(low.ratio).toBeLessThan(FLOOR);
    expect(low.at).toContain('--agent-amber');
  });

  it('keeps the dark mode as it was: the color with the ink, 55 % of it', () => {
    const tokens = tokensFor(tokensCss, 'dark', 'mono', 0);
    const ink = tokenColor(tokens, '--text');
    for (const name of AGENT_COLORS) {
      const step = tokenColor(tokens, `--agent-${name}-text`);
      const before = mix(tokenColor(tokens, `--agent-${name}`), ink, 0.55);
      for (const channel of ['r', 'g', 'b'] as const) {
        expect(Math.abs(step[channel] - before[channel]), name).toBeLessThanOrEqual(1);
      }
    }
  });

  it('gives each color its own step in the light mode, so the names read alike', () => {
    const tokens = tokensFor(tokensCss, 'light', 'mono', 0);
    const surface = tokenColor(tokens, '--bg-surface');
    // One share for all left the cool colors near black and amber barely over the floor.
    const all = AGENT_COLORS.map((name) =>
      ratio(tokenColor(tokens, `--agent-${name}-text`), surface),
    );
    expect(Math.max(...all) - Math.min(...all)).toBeLessThan(0.5);
  });

  it('is what every place that writes in an agent’s color draws', () => {
    expect(colorsTs).toContain("'--ag-text'");
    for (const selector of ['.rm-author', '.ch-mark']) {
      expect(rule(chiefCss, selector)).toMatch(/\n {4}color: var\(--ag-text, var\(--text-2\)\);/);
    }
    // The plain color is a body, a disc, a tint: never the color of words.
    for (const sheet of [agentsCss, chiefCss]) {
      expect(sheet).not.toMatch(/(^|[^-])color: [^;]*var\(--ag-color/m);
    }
  });
});
