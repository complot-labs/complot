/**
 * The arithmetic of the backdrop, in plain numbers. The fragment shader in
 * `shaders.ts` says the same thing in GLSL; keep the two in step.
 */
import { type Moment, type Scene, TUNING, type Wave, type Zone } from './scene.ts';

export function smoothstep(low: number, high: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

export const fract = (value: number): number => value - Math.floor(value);

/** A number in [0, 1) for a lattice point. */
export function lattice(x: number, y: number, layer: number): number {
  const n = x * 12.37 + y * 47.61 + layer * 71.13;
  return fract(Math.sin(n) * 9173.31);
}

/** Smooth value noise in [0, 1]. It does not move: the glow is still. */
export function valueNoise(x: number, y: number, layer: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = lattice(ix, iy, layer);
  const b = lattice(ix + 1, iy, layer);
  const c = lattice(ix, iy + 1, layer);
  const d = lattice(ix + 1, iy + 1, layer);
  const top = a + (b - a) * ux;
  const bottom = c + (d - c) * ux;
  return top + (bottom - top) * uy;
}

/** The clouds that break the edge of the light, 0 to 1, at a point in pixels. */
export function cloudAt(px: number, py: number): number {
  return (
    0.62 * valueNoise(px / TUNING.cloud, py / TUNING.cloud, 0) +
    0.38 * valueNoise(px / TUNING.cloudFine + 17.1, py / TUNING.cloudFine + 9.2, 1)
  );
}

/** The light at rest in a cell, 0 to 1: full past the corner, almost nothing across the middle. */
export function fieldAt(scene: Scene, x: number, y: number): number {
  const width = scene.cols * scene.cell;
  const height = scene.rows * scene.cell;
  const px = (x + 0.5) * scene.cell;
  const py = (y + 0.5) * scene.cell;
  const span =
    Math.hypot(px - TUNING.anchorX * width, py - TUNING.anchorY * height) /
    Math.hypot(width, height);
  const fall = span / TUNING.reach;
  const base = Math.exp(-fall * fall);
  return Math.min(1, base * (0.55 + 0.9 * cloudAt(px, py)));
}

/** How much of the light a cell keeps: a trace inside a zone, all of it a feather away from every zone. */
export function openness(scene: Scene, x: number, y: number): number {
  let open = 1;
  for (const zone of scene.zones) {
    open *= 1 - zoneCover(zone, x + 0.5, y + 0.5, scene.cell, TUNING.feather);
  }
  return TUNING.zoneKeep + (1 - TUNING.zoneKeep) * open;
}

/** 1 inside a zone, fading to 0 a feather away from it. */
export function zoneCover(zone: Zone, x: number, y: number, cell: number, feather: number): number {
  const dx = Math.max(zone.x - x, 0, x - (zone.x + zone.width));
  const dy = Math.max(zone.y - y, 0, y - (zone.y + zone.height));
  return 1 - smoothstep(0, feather, Math.hypot(dx, dy) * cell);
}

/**
 * Where a cell's grain steps up, 0 to 1: white noise, a hash of the cell with no order in it,
 * so the grain is a random speckle and never rows of dots.
 */
export function threshold(x: number, y: number): number {
  let a = fract(x * 0.1031);
  let b = fract(y * 0.1031);
  let c = fract(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
}

/** True while a swell is alive. */
export function waveAlive(wave: Wave): boolean {
  return wave.age >= 0 && wave.age < TUNING.swellLife;
}

/**
 * One swell at a cell, 0 to `swellGain`: a soft light that comes up where the background was
 * pressed, widens as it settles and is gone by the end of its life. No ring, no edge.
 */
export function waveAt(wave: Wave, x: number, y: number, cell: number): number {
  if (!waveAlive(wave)) return 0;
  const life = wave.age / TUNING.swellLife;
  const open = 1 - (1 - life) ** 3;
  const radius = TUNING.swellFrom + (TUNING.swellTo - TUNING.swellFrom) * open;
  const rise = smoothstep(0, TUNING.swellRise, wave.age);
  const fade = (1 - life) * (1 - life);
  const span = (Math.hypot(x - wave.x, y - wave.y) * cell) / radius;
  return TUNING.swellGain * rise * fade * Math.exp(-span * span);
}

/** Every swell at a cell, together. */
export function wavesAt(scene: Scene, moment: Moment, x: number, y: number): number {
  let sum = 0;
  for (const wave of moment.waves) sum += waveAt(wave, x + 0.5, y + 0.5, scene.cell);
  return sum;
}

/** The farthest any cell is from where the dissolve starts, in cells. */
export function reachOf(scene: Scene, moment: Moment): number {
  return Math.hypot(
    Math.max(moment.originX, scene.cols - moment.originX),
    Math.max(moment.originY, scene.rows - moment.originY),
  );
}

/** The light while the dissolve passes: gone inside the ring, a little brighter along its edge. */
export function dissolved(level: number, distance: number, front: number): number {
  if (distance < front) return 0;
  const ring = (distance - front) / 2.5;
  return Math.min(1, level * (1 + 0.6 * Math.exp(-ring * ring)));
}

/**
 * The opacity of a cell for a level of light: a few steps of grain, spread by the cell's
 * threshold, over a smooth wash of the same light.
 */
export function shade(level: number, step: number): number {
  const grain = Math.min(1, Math.floor(level * TUNING.levels + step) / TUNING.levels);
  return TUNING.grain * grain + (1 - TUNING.grain) * level;
}

/** The opacity of one cell, 0 to 1. */
export function cellAlpha(scene: Scene, moment: Moment, x: number, y: number): number {
  const open = openness(scene, x, y);
  if (open <= 0) return 0;
  let level = Math.min(1, fieldAt(scene, x, y) + wavesAt(scene, moment, x, y));
  if (moment.dissolve > 0) {
    // Dissolving: a ring leaves the composer and takes the light with it.
    const distance = Math.hypot(x - moment.originX, y - moment.originY);
    level = dissolved(level, distance, moment.dissolve * (reachOf(scene, moment) + 4));
  }
  return open * shade(level, threshold(x, y));
}

/** Draws a whole frame into RGBA bytes (not premultiplied), `cols` × `rows`. */
export function renderFrame(
  scene: Scene,
  moment: Moment,
  color: readonly [number, number, number],
  out: Uint8ClampedArray,
): void {
  let at = 0;
  for (let y = 0; y < scene.rows; y++) {
    for (let x = 0; x < scene.cols; x++) {
      const alpha = cellAlpha(scene, moment, x, y);
      out[at] = color[0];
      out[at + 1] = color[1];
      out[at + 2] = color[2];
      out[at + 3] = Math.round(alpha * 255);
      at += 4;
    }
  }
}
