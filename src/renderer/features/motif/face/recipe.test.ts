import { describe, expect, it } from 'vitest';
import { BODIES, BODY_IDS, BODY_LIST } from './bodies';
import {
  DOT_BELOW,
  formatSeed,
  geometryOf,
  newVariation,
  parseSeed,
  recipeOf,
  WHOLE_BELOW,
} from './recipe';

const SIZES = [16, 20, 24, 28, 32, 36, 56, 96] as const;
/** Seeds as agents created before there were bodies carry them, and a few odd ones. */
const OLD = [
  ...Array.from({ length: 600 }, (_, index) => `agent-${index}`),
  'complot-start-watcher',
  '1a2b3c4d',
  '',
  ' ',
  'Ñandú 🦤',
  'x'.repeat(64),
  'stone',
  'stone:',
  ':abc',
  'ghost:abc',
  'stone:has space',
];

describe('bodies', () => {
  it('are twelve closed outlines inside the box, no two alike', () => {
    expect(BODY_LIST).toHaveLength(12);
    expect(new Set(BODY_LIST.map((body) => body.path)).size).toBe(12);
    for (const body of BODY_LIST) {
      expect(body.path.startsWith('M')).toBe(true);
      expect(body.path.endsWith('Z')).toBe(true);
      expect(body.path).not.toContain('NaN');
      // Every coordinate that is a point of the outline stays on the box (arc flags are 0 or 1).
      const numbers = body.path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      for (const value of numbers) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
  });

  it('keep the eyes and all their travel inside the box', () => {
    for (const body of BODY_LIST) {
      const [x, y] = body.face;
      const [reachX, reachY] = body.reach;
      expect(x - reachX).toBeGreaterThan(20);
      expect(x + reachX).toBeLessThan(80);
      expect(y - reachY).toBeGreaterThan(20);
      expect(y + reachY).toBeLessThan(80);
    }
  });
});

describe('seed to recipe', () => {
  it('reads the body and the variation of a seed in the stored form', () => {
    for (const id of BODY_IDS) {
      const seed = formatSeed(id, 'k3f9a0zq');
      expect(parseSeed(seed)).toEqual({ body: id, variation: 'k3f9a0zq' });
      expect(recipeOf(seed).body).toBe(BODIES[id]);
    }
  });

  it('gives any other text a body, always the same one', () => {
    for (const seed of OLD) {
      const recipe = recipeOf(seed);
      expect(BODY_LIST).toContain(recipe.body);
      expect(recipeOf(seed)).toEqual(recipe);
      expect(recipe.variation).toBe(seed);
    }
  });

  it('spreads old seeds over every body', () => {
    const seen = new Set(OLD.map((seed) => recipeOf(seed).body.id));
    expect(seen.size).toBe(12);
  });

  it('varies the eyes and the lean within tight limits', () => {
    for (const seed of OLD) {
      const recipe = recipeOf(seed);
      expect(Math.abs(recipe.lean)).toBeLessThanOrEqual(recipe.body.lean);
      expect(recipe.eyeScale).toBeGreaterThanOrEqual(0.9);
      expect(recipe.eyeScale).toBeLessThanOrEqual(1.12);
      expect(recipe.eyeGap).toBeGreaterThanOrEqual(0.9);
      expect(recipe.eyeGap).toBeLessThanOrEqual(1.16);
      expect(Math.abs(recipe.eyeLift)).toBeLessThanOrEqual(3);
      expect(recipe.phase).toBeGreaterThanOrEqual(0);
      expect(recipe.phase).toBeLessThan(1);
      // The eyes rest somewhere, never straight ahead.
      expect(Math.hypot(recipe.rest[0], recipe.rest[1])).toBeGreaterThan(0.5);
    }
  });

  it('tells two variations of one body apart', () => {
    const looks = new Set(
      Array.from({ length: 40 }, (_, index) => {
        const { lean, eyeScale, eyeGap, eyeLift, rest } = recipeOf(formatSeed('tile', `v${index}`));
        return JSON.stringify([lean, eyeScale, eyeGap, eyeLift, rest]);
      }),
    );
    expect(looks.size).toBe(40);
  });

  it('makes fresh variations that fit the stored form', () => {
    for (let index = 0; index < 50; index++) {
      const variation = newVariation();
      expect(variation).toMatch(/^[a-z0-9]{8}$/);
      expect(parseSeed(formatSeed('arch', variation))).toEqual({ body: 'arch', variation });
    }
  });
});

describe('geometry', () => {
  it('puts the eyes of small characters on whole pixels, inside the box', () => {
    for (const seed of OLD.slice(0, 120)) {
      const recipe = recipeOf(seed);
      for (const size of SIZES) {
        const g = geometryOf(recipe, size);
        if (size < WHOLE_BELOW) {
          for (const value of [
            g.eyeWide,
            g.eyeTall,
            g.leftAt,
            g.rightAt,
            g.topAt,
            g.restX,
            g.restY,
          ]) {
            expect(Number.isInteger(value)).toBe(true);
          }
        }
        expect(g.leftAt - g.reachX).toBeGreaterThanOrEqual(0);
        expect(g.rightAt + g.eyeWide + g.reachX).toBeLessThanOrEqual(size);
        expect(g.topAt - g.reachY).toBeGreaterThanOrEqual(0);
        expect(g.topAt + g.eyeTall + g.reachY).toBeLessThanOrEqual(size);
        // Two eyes, never touching.
        expect(g.rightAt - g.leftAt).toBeGreaterThanOrEqual(g.eyeWide + 2);
      }
    }
  });

  it('draws two dots that do not travel below twenty pixels', () => {
    const g = geometryOf(recipeOf('stone:abc'), DOT_BELOW - 4);
    expect(g.tier).toBe('dot');
    expect([g.eyeWide, g.eyeTall, g.reachX, g.reachY, g.restX, g.restY]).toEqual([
      2, 2, 0, 0, 0, 0,
    ]);
    expect(geometryOf(recipeOf('stone:abc'), 20).tier).toBe('small');
    expect(geometryOf(recipeOf('stone:abc'), 56).tier).toBe('large');
  });
});
