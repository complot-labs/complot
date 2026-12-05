import { describe, expect, it } from 'vitest';
import { generateFace } from './generate';
import {
  applyLoop,
  BODY_ALPHA,
  bloom,
  type DotPose,
  FACE_STATES,
  type FaceState,
  fall,
  floorOf,
  GATHER,
  loops,
  modelOf,
  SPRING_MS,
  softSpring,
  stillPose,
} from './poses';

const SEEDS = Array.from({ length: 60 }, (_, index) => `agent-${index}`);
const blank = (): DotPose => ({ x: 0, y: 0, alpha: 0, scale: 1, tint: 0 });

function poseOf(seed: string, grid: 5 | 7 | 9, state: FaceState): DotPose[] {
  const model = modelOf(generateFace(seed, grid), seed);
  return model.dots.map((_, index) => stillPose(model, state, index, blank()));
}

describe('face poses', () => {
  it('rests with a low body and two fully lit eyes', () => {
    const model = modelOf(generateFace('Ada', 7), 'Ada');
    const pose = poseOf('Ada', 7, 'idle');
    model.dots.forEach((dot, index) => {
      expect(pose[index]?.x).toBe(dot.col);
      expect(pose[index]?.y).toBe(dot.row);
      expect(pose[index]?.alpha).toBe(dot.eye ? 1 : dot.level * BODY_ALPHA);
    });
  });

  it('gathers toward the center while waiting, in the warning color', () => {
    const idle = poseOf('Ada', 9, 'idle');
    const waiting = poseOf('Ada', 9, 'waiting');
    waiting.forEach((pose, index) => {
      expect(pose.x - 4).toBeCloseTo(((idle[index]?.x ?? 0) - 4) * GATHER);
      expect(pose.y - 4).toBeCloseTo(((idle[index]?.y ?? 0) - 4) * GATHER);
      expect(pose.tint).toBe(1);
    });
  });

  it('sleeps as a single dim row with at most one dot per column', () => {
    for (const grid of [5, 7, 9] as const) {
      for (const seed of SEEDS) {
        const lit = poseOf(seed, grid, 'asleep').filter((pose) => pose.alpha > 0);
        expect(lit.length).toBeGreaterThanOrEqual(3);
        expect(new Set(lit.map((pose) => pose.y)).size).toBe(1);
        expect(new Set(lit.map((pose) => pose.x)).size).toBe(lit.length);
        for (const pose of lit) expect(pose.alpha).toBeLessThan(BODY_ALPHA);
      }
    }
  });

  it('fails by dimming, closing the eyes and dropping one dot inside the disc', () => {
    for (const grid of [5, 7, 9] as const) {
      for (const seed of SEEDS) {
        const model = modelOf(generateFace(seed, grid), seed);
        const failed = poseOf(seed, grid, 'failed');
        const fallen = failed.filter((pose) => pose.tint === 1);
        expect(fallen).toHaveLength(1);
        const loose = failed[model.loose];
        expect(loose?.tint).toBe(1);
        expect(loose?.alpha).toBe(1);
        expect(loose?.y).toBeGreaterThanOrEqual(model.dots[model.loose]?.row ?? 0);
        expect(
          Math.hypot((loose?.x ?? 0) - (grid - 1) / 2, (loose?.y ?? 0) - (grid - 1) / 2),
        ).toBeLessThanOrEqual((grid - 1) / 2 + 0.41);
        model.dots.forEach((dot, index) => {
          if (index === model.loose) return;
          expect(failed[index]?.alpha).toBe(dot.eye ? 0 : dot.level * BODY_ALPHA * 0.5);
        });
      }
    }
  });

  it('keeps the floor of every column inside the disc', () => {
    for (const grid of [5, 7, 9]) {
      const middle = (grid - 1) / 2;
      for (let col = 0; col < grid; col++) {
        expect(Math.hypot(col - middle, floorOf(grid, col) - middle)).toBeLessThanOrEqual(
          middle + 0.41,
        );
      }
    }
  });

  it('loops only while working or waiting', () => {
    expect(FACE_STATES.filter(loops)).toEqual(['working', 'waiting']);
    const model = modelOf(generateFace('Ada', 7), 'Ada');
    for (const state of ['idle', 'done', 'failed', 'asleep'] as const) {
      model.dots.forEach((_, index) => {
        const pose = stillPose(model, state, index, blank());
        const before = { ...pose };
        applyLoop(model, state, index, 1234, 1, pose);
        expect(pose).toEqual(before);
      });
    }
  });

  it('moves a wave through the body while working and leaves the eyes lit', () => {
    const model = modelOf(generateFace('Ada', 9), 'Ada');
    const frames = [0, 250, 500, 750, 1000, 1250].map((time) =>
      model.dots.map((_, index) => {
        const pose = stillPose(model, 'working', index, blank());
        applyLoop(model, 'working', index, time, 1, pose);
        return pose.alpha;
      }),
    );
    model.dots.forEach((dot, index) => {
      const levels = frames.map((frame) => frame[index] ?? 0);
      if (dot.eye) expect(new Set(levels)).toEqual(new Set([1]));
      else expect(Math.max(...levels)).toBeGreaterThan(Math.min(...levels));
    });
  });
});

describe('face motion', () => {
  it('eases with a soft spring that ends exactly on its target', () => {
    expect(softSpring(0)).toBe(0);
    expect(softSpring(SPRING_MS)).toBe(1);
    expect(softSpring(SPRING_MS * 4)).toBe(1);
    let most = 0;
    for (let ms = 0; ms <= SPRING_MS; ms += 4) most = Math.max(most, softSpring(ms));
    // A soft spring passes its target by a hair, never by a bounce.
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThan(1.02);
    expect(softSpring(SPRING_MS - 1)).toBeCloseTo(1, 2);
  });

  it('blooms once and comes back to rest', () => {
    expect(bloom(0)).toBe(0);
    expect(bloom(260)).toBeGreaterThan(0.9);
    expect(bloom(520)).toBe(0);
    expect(bloom(5000)).toBe(0);
  });

  it('drops the loose dot to the floor and leaves it there', () => {
    expect(fall(0)).toBe(0);
    expect(fall(460)).toBe(1);
    expect(fall(9000)).toBe(1);
    for (let ms = 0; ms <= 460; ms += 10) {
      expect(fall(ms)).toBeGreaterThanOrEqual(0);
      expect(fall(ms)).toBeLessThanOrEqual(1);
    }
  });
});
