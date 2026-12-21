import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_COLORS } from '../../shared/agents';
import { onAccent } from '../styles/appearance-model';
import {
  BLACK,
  parseColor,
  type Rgba,
  ratio,
  type ThemeName,
  tokenColor,
  tokensFor,
  WHITE,
} from '../styles/token-contrast';
import { pointerColor } from './Pointer';

/**
 * The agent's pointer is seen at a glance over any page: the page is the site's own, white or
 * black whatever the app's mode, and the agent's colour may be pale. Its edges and its name's
 * ink are measured here, in both modes, for every agent colour and for the accent.
 */
const here = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(join(here, '..', 'styles', 'tokens.css'), 'utf8');
const sheet = readFileSync(join(here, 'pointer.css'), 'utf8');
const THEMES: readonly ThemeName[] = ['dark', 'light'];

function rule(selector: string): string {
  const at = sheet.indexOf(`\n  ${selector} {`);
  if (at < 0) throw new Error(`${selector} is gone`);
  return sheet.slice(at, sheet.indexOf('\n  }', at));
}

function mix(color: Rgba, other: Rgba, share: number): Rgba {
  return {
    r: color.r * share + other.r * (1 - share),
    g: color.g * share + other.g * (1 - share),
    b: color.b * share + other.b * (1 - share),
    a: 1,
  };
}

describe('the agent’s pointer over a page', () => {
  it('has a light rim and a dark outline, the same in both modes', () => {
    for (const theme of THEMES) {
      const tokens = tokensFor(tokensCss, theme, 'mono', 0);
      const rim = tokenColor(tokens, '--pointer-rim');
      const outline = tokenColor(tokens, '--pointer-outline');
      // One edge parts it from a black page, the other from a white one.
      expect(ratio(rim, BLACK), theme).toBeGreaterThanOrEqual(15);
      expect(ratio(outline, WHITE), theme).toBeGreaterThanOrEqual(15);
    }
  });

  it('draws both edges on the arrow and on the name, never a colour that follows the mode', () => {
    const arrow = rule('.ly-arrow');
    expect(arrow).toContain('stroke: var(--pointer-rim);');
    expect(arrow).toMatch(/drop-shadow\(0 0 [\d.]+px var\(--pointer-outline\)\)/);
    const tag = rule('.ly-tag');
    expect(tag).toMatch(/0 0 0 1px var\(--pointer-rim\)/);
    expect(tag).toMatch(/0 0 0 2px var\(--pointer-outline\)/);
    expect(sheet).not.toContain('--knob');
    expect(tag).toContain(
      'color: var(--ly-ink, color-mix(in srgb, var(--ly-color) 4%, var(--pointer-outline)));',
    );
  });

  it('writes the name in an ink that reads on every agent colour, in both modes', () => {
    for (const theme of THEMES) {
      const tokens = tokensFor(tokensCss, theme, 'mono', 0);
      const outline = tokenColor(tokens, '--pointer-outline');
      for (const name of AGENT_COLORS) {
        const fill = tokenColor(tokens, `--agent-${name}`);
        const ink = mix(fill, outline, 0.04);
        expect(ratio(ink, fill), `${theme} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('takes the accent and the accent’s own ink for a Code thread', () => {
    expect(pointerColor('accent')).toEqual({
      '--ly-color': 'var(--accent)',
      '--ly-ink': 'var(--on-accent)',
    });
    expect(pointerColor('blue')).toEqual({ '--ly-color': 'var(--agent-blue)' });
    // The owner's warm accent and the presets: the name reads on its fill.
    for (const accent of ['#e07a3f', '#4c8dff', '#f2a52b', '#3fcf8e', '#8f7cf7']) {
      expect(
        ratio(parseColor(onAccent(accent)), parseColor(accent)),
        accent,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
