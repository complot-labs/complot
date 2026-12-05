import { describe, expect, it } from 'vitest';
import { createShimmerRegistry } from './shimmer-registry';

describe('the one-shimmer rule', () => {
  it('runs only the newest shimmer', () => {
    const registry = createShimmerRegistry();
    const [a, b, c] = [Symbol('a'), Symbol('b'), Symbol('c')];
    registry.claim(a);
    expect(registry.isActive(a)).toBe(true);
    registry.claim(b);
    registry.claim(c);
    expect([a, b, c].filter((id) => registry.isActive(id))).toEqual([c]);
  });

  it('hands over to the one before when the newest leaves', () => {
    const registry = createShimmerRegistry();
    const [a, b, c] = [Symbol('a'), Symbol('b'), Symbol('c')];
    registry.claim(a);
    const releaseB = registry.claim(b);
    const releaseC = registry.claim(c);
    releaseC();
    expect(registry.isActive(b)).toBe(true);
    releaseB();
    releaseB(); // releasing twice is harmless
    expect(registry.isActive(a)).toBe(true);
  });

  it('keeps the newest running when an older one leaves, and tells its listeners', () => {
    const registry = createShimmerRegistry();
    const [a, b] = [Symbol('a'), Symbol('b')];
    let changes = 0;
    const stop = registry.subscribe(() => changes++);
    const releaseA = registry.claim(a);
    registry.claim(b);
    releaseA();
    expect(registry.isActive(b)).toBe(true);
    expect(changes).toBe(3);
    stop();
    registry.claim(Symbol('c'));
    expect(changes).toBe(3);
  });

  it('never has more than one active among many', () => {
    const registry = createShimmerRegistry();
    const ids = Array.from({ length: 40 }, (_, index) => Symbol(String(index)));
    const releases = ids.map((id) => registry.claim(id));
    for (let round = 0; round < 40; round++) {
      expect(ids.filter((id) => registry.isActive(id)).length).toBeLessThanOrEqual(1);
      releases[(round * 7) % 40]?.();
    }
    expect(ids.filter((id) => registry.isActive(id))).toEqual([]);
  });
});
