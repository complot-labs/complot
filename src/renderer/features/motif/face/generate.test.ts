import { describe, expect, it } from 'vitest';
import { type FaceGrid, faceText, generateFace, gridFor } from './generate';

const GRIDS: readonly FaceGrid[] = [5, 7, 9];
const SEEDS = Array.from({ length: 500 }, (_, index) => `agent-${index}`);

describe('the face generator', () => {
  it('picks the grid from the size', () => {
    expect(gridFor(20)).toBe(5);
    expect(gridFor(23)).toBe(5);
    expect(gridFor(24)).toBe(7);
    expect(gridFor(32)).toBe(7);
    expect(gridFor(56)).toBe(7);
    expect(gridFor(72)).toBe(7);
    expect(gridFor(73)).toBe(9);
    expect(gridFor(96)).toBe(9);
  });

  it('gives the same face for the same seed, every time', () => {
    for (const grid of GRIDS) {
      for (const seed of ['', 'a', 'Ada', 'agent-7', 'ñandú 🌿', 'x'.repeat(300)]) {
        expect(generateFace(seed, grid)).toEqual(generateFace(seed, grid));
      }
    }
  });

  it('gives 500 seeds 500 different faces, none of them empty', () => {
    // A face is one being on three grids: two faces are the same only when
    // they are the same at every size.
    const together = new Set<string>();
    for (const seed of SEEDS) {
      const texts = GRIDS.map((grid) => faceText(generateFace(seed, grid)));
      for (const text of texts) expect(text).toContain('#');
      together.add(texts.join(' / '));
    }
    expect(together.size).toBe(SEEDS.length);
  });

  it('keeps each grid varied on its own', () => {
    const distinct = (grid: FaceGrid): number =>
      new Set(SEEDS.map((seed) => faceText(generateFace(seed, grid)))).size;
    expect(distinct(9)).toBeGreaterThan(SEEDS.length * 0.98);
    expect(distinct(7)).toBeGreaterThan(SEEDS.length * 0.9);
    // Twenty-five dots hold fewer beings: color and name tell the rest apart.
    expect(distinct(5)).toBeGreaterThan(80);
  });

  it('draws every face as a mirrored body with one pair of eyes inside it', () => {
    for (const grid of GRIDS) {
      for (const seed of SEEDS) {
        const face = generateFace(seed, grid);
        const body = face.levels.filter((level) => level > 0).length;
        // Never empty and never the whole square: a being with room around it.
        expect(body).toBeGreaterThanOrEqual({ 5: 9, 7: 10, 9: 14 }[grid]);
        expect(body).toBeLessThanOrEqual(grid * grid - 6);
        expect(face.eyes.length).toBeGreaterThanOrEqual(2);
        expect(face.eyes.length).toBeLessThanOrEqual(4);
        expect(face.eyes.length % 2).toBe(0);
        for (let row = 0; row < grid; row++) {
          for (let col = 0; col < grid; col++) {
            const mirror = row * grid + (grid - 1 - col);
            expect(face.levels[row * grid + col]).toBe(face.levels[mirror]);
          }
        }
        for (const eye of face.eyes) {
          const row = Math.floor(eye / grid);
          const col = eye % grid;
          expect(face.levels[eye]).toBe(0);
          expect(face.eyes).toContain(row * grid + (grid - 1 - col));
          // An eye sits inside the body: a plain dot of it, or the rest of
          // the same eye, on every side.
          for (const [dRow, dCol] of [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ] as const) {
            const at = (row + dRow) * grid + col + dCol;
            expect(row + dRow >= 0 && row + dRow < grid).toBe(true);
            expect(col + dCol >= 0 && col + dCol < grid).toBe(true);
            expect(face.levels[at] === 1 || face.eyes.includes(at)).toBe(true);
          }
        }
      }
    }
  });

  it('keeps every dot clear of the edge of the disc', () => {
    for (const grid of GRIDS) {
      const center = (grid - 1) / 2;
      for (const seed of SEEDS) {
        const face = generateFace(seed, grid);
        face.levels.forEach((level, index) => {
          if (level === 0) return;
          const distance = Math.hypot((index % grid) - center, Math.floor(index / grid) - center);
          expect(distance).toBeLessThanOrEqual(center + 0.25);
        });
      }
    }
  });
});
