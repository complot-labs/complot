import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MARK_FLOOR, markInks, markReadings } from '../renderer/assets/marks/contrast';
import { MARKS, type ProviderMarkId } from '../renderer/assets/marks/marks';
import { type ThemeName, tokensFor } from '../renderer/styles/token-contrast';

/**
 * Every provider mark is drawn in its maker's own colors (docs/assets.md). A mark is a shape a
 * person must tell apart, so each of its colors keeps 3:1 on every surface of the app it can
 * sit on: the four layers, a hovered and a selected row on each, every weight of glass over
 * every layer, in both modes and at every step of Appearance → Contrast.
 *
 * Where a maker's own color does not, the color is not tinted (the owner's decision: the makers'
 * exact colors stand): the shortfall is written down here with its lowest reading and reported, and the test fails if it gets worse, if it is
 * fixed without being struck from this list, or if a new one appears.
 * `node scripts/mark-contrast.ts --all` prints every surface.
 */
const here = dirname(fileURLToPath(import.meta.url));
const tokensPath = join(here, '../renderer/styles/tokens.css');
const css = readFileSync(tokensPath, 'utf8');
const svgDir = join(here, '../renderer/assets/marks/svg');
const THEMES: readonly ThemeName[] = ['dark', 'light'];

/** The makers' colors that fall under 3:1 somewhere, with their lowest reading on the app's surfaces. */
const SHORT: Readonly<Record<string, number>> = {
  // Claude's clay is the only color its kit gives the spark. On white it reads 3.13; on the
  // light window, the inset well and a hovered or selected row it falls to 2.52 – 2.94.
  'light --mark-claude': 2.52,
  // Antigravity's full-color icon on light layers: its blue and red hold 3:1 except on a hovered
  // or selected row of the window; its yellows, amber, green and light blue do not on any light
  // surface. The kit's one-color icon is the form that would.
  'light --mark-antigravity-blue': 2.83,
  'light --mark-antigravity-red': 2.84,
  'light --mark-antigravity-green': 2.09,
  'light --mark-antigravity-sky': 2.15,
  'light --mark-antigravity-amber': 1.38,
  'light --mark-antigravity-yellow': 1.03,
  'light --mark-antigravity-lemon': 1.0,
  // Pi's three colors are its maker's only file; on light layers its blue falls short on the
  // window and on hovered and selected rows, its coral and amber everywhere.
  'light --mark-pi-coral': 1.88,
  'light --mark-pi-blue': 2.53,
  'light --mark-pi-amber': 1.38,
};

describe("the makers' colors on the app's surfaces", () => {
  for (const theme of THEMES) {
    it(`${theme}: every color of every mark keeps 3:1, or its shortfall is written down`, () => {
      for (const reading of markReadings(css, theme)) {
        const key = `${theme} ${reading.ink}`;
        const known = SHORT[key];
        const where = `${reading.id} ${reading.ink} on ${reading.lowest.surface}`;
        if (known === undefined) {
          expect(reading.lowest.ratio, where).toBeGreaterThanOrEqual(MARK_FLOOR);
        } else {
          // Not worse than written down, and still short (or it leaves the list).
          expect(reading.lowest.ratio, where).toBeGreaterThanOrEqual(known - 0.005);
          expect(reading.lowest.ratio, `${where}: no longer short, strike it`).toBeLessThan(
            MARK_FLOOR,
          );
        }
      }
    });
  }

  it('lists only colors that exist', () => {
    const inks = new Set(
      (Object.keys(MARKS) as ProviderMarkId[]).flatMap((id) => markInks(id) as string[]),
    );
    for (const key of Object.keys(SHORT)) expect(inks.has(key.split(' ')[1] ?? '')).toBe(true);
  });

  it('fails a one-color mark drawn in a faint color: the check is not vacuous', () => {
    const faint = css.replace('--mark-codex: #000000;', '--mark-codex: #bbbbbb;');
    expect(faint).not.toBe(css);
    const codex = markReadings(faint, 'light').find((reading) => reading.id === 'codex');
    expect(codex?.lowest.ratio).toBeLessThan(MARK_FLOOR);
  });
});

describe("the makers' colors as the files have them", () => {
  const darkOf = (name: string) => {
    const block = /:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    return new RegExp(`${name}: ([^;]+);`).exec(block)?.[1]?.trim().toLowerCase();
  };
  const rootOf = (name: string) =>
    new RegExp(`\\n  ${name}: ([^;]+);`).exec(css)?.[1]?.trim().toLowerCase();

  it("holds each color of a full-color file in a token of exactly the file's value", () => {
    for (const [id, shape] of Object.entries(MARKS)) {
      if (shape.colors !== 'own') continue;
      const svg = readFileSync(join(svgDir, `${id}.svg`), 'utf8');
      const written = new Set(
        [...svg.matchAll(/ fill="(#[0-9A-Fa-f]{6})"/g)].map((m) => (m[1] ?? '').toLowerCase()),
      );
      const held = new Set(
        markInks(id as ProviderMarkId).map((token) => rootOf(token) ?? `${token} missing`),
      );
      expect([...held].sort(), id).toEqual([...written].sort());
    }
  });

  it("gives each one-color mark its maker's file for the mode, never the text ink", () => {
    // From each kit: the file for light backgrounds, and the one for dark backgrounds.
    const expected: Readonly<Record<ThemeName, Readonly<Record<string, string>>>> = {
      dark: {
        claude: '#d97757',
        codex: '#ffffff',
        grok: '#ffffff',
        opencode: '#eeeeee',
        cursor: '#edecec',
        github: '#ffffff',
      },
      light: {
        claude: '#d97757',
        codex: '#000000',
        grok: '#000000',
        opencode: '#1f1f1f',
        cursor: '#26251e',
        github: '#000000',
      },
    };
    for (const theme of THEMES) {
      const tokens = tokensFor(css, theme, 'mono', 0);
      for (const [id, color] of Object.entries(expected[theme])) {
        expect(MARKS[id as ProviderMarkId].colors, id).toBe('one');
        expect(tokens.get(`--mark-${id}`)?.toLowerCase(), `${id} (${theme})`).toBe(color);
        expect(tokens.get(`--mark-${id}`), `${id} (${theme})`).not.toBe(tokens.get('--text'));
      }
    }
    // OpenCode's inner shade: 20 % in its file for light backgrounds (svg/), 28 % in the other.
    const shade = readFileSync(join(svgDir, 'opencode.svg'), 'utf8');
    expect(shade).toContain('fill-opacity="0.2"');
    expect(tokensFor(css, 'light', 'mono', 0).get('--mark-opencode-shade')).toBe('0.2');
    expect(tokensFor(css, 'dark', 'mono', 0).get('--mark-opencode-shade')).toBe('0.28');
  });

  it('keeps the dark-background colors in the dark mode only', () => {
    // A one-color mark's light color is the file in svg/; the dark one is the maker's other file.
    expect(darkOf('--mark-cursor')).toBe('#edecec');
    expect(darkOf('--mark-opencode')).toBe('#eeeeee');
    expect(darkOf('--mark-opencode-shade')).toBe('0.28');
  });
});
