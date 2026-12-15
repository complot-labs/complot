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

/** Smooth noise in [0, 1] whose every lattice point breathes at its own pace. */
export function breathingNoise(x: number, y: number, time: number, layer: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const corner = (cx: number, cy: number): number => {
    const phase = lattice(cx, cy, layer) * 6.2832;
    const pace = 0.5 + lattice(cx, cy, layer + 0.5);
    return 0.5 + 0.5 * Math.sin(phase + time * pace);
  };
  const top = corner(ix, iy) + (corner(ix + 1, iy) - corner(ix, iy)) * ux;
  const bottom = corner(ix, iy + 1) + (corner(ix + 1, iy + 1) - corner(ix, iy + 1)) * ux;
  return top + (bottom - top) * uy;
}

/** Three octaves of breathing noise, drifting. The result stays in [0, 1]. */
export function fieldNoise(px: number, py: number, time: number): number {
  const x = px / TUNING.noise + time * 0.012;
  const y = py / TUNING.noise - time * 0.007;
  return (
    0.5 * breathingNoise(x, y, time * 0.22, 0) +
    0.3 * breathingNoise(x * 2.03 + 17.1, y * 2.03 + 9.2, time * 0.3, 1) +
    0.2 * breathingNoise(x * 4.01 + 43.7, y * 4.01 + 27.4, time * 0.41, 2)
  );
}

/** The noise is read this much closer than its own scale, and this much faster: it breathes. */
export const BREATH_STRETCH = 0.55;
export const BREATH_PACE = 1.6;

/** How much of the pattern a cell keeps: 0 inside a zone and at the edges of the box, 1 in the open. */
export function openness(scene: Scene, x: number, y: number): number {
  const { cell } = scene;
  const edgeX = Math.min(x + 0.5, scene.cols - x - 0.5) * cell;
  const edgeY = Math.min(y + 0.5, scene.rows - y - 0.5) * cell;
  let open = smoothstep(0, TUNING.vignetteX, edgeX) * smoothstep(0, TUNING.vignetteY, edgeY);
  for (const zone of scene.zones) {
    open *= 1 - zoneCover(zone, x + 0.5, y + 0.5, cell, TUNING.feather);
  }
  return open;
}

/** 1 inside a zone, fading to 0 a feather away from it. */
export function zoneCover(zone: Zone, x: number, y: number, cell: number, feather: number): number {
  const dx = Math.max(zone.x - x, 0, x - (zone.x + zone.width));
  const dy = Math.max(zone.y - y, 0, y - (zone.y + zone.height));
  return 1 - smoothstep(0, feather, Math.hypot(dx, dy) * cell);
}

export function glow(scene: Scene, moment: Moment, x: number, y: number): number {
  if (moment.light <= 0) return 0;
  const distance = Math.hypot(x - moment.pointerX, y - moment.pointerY) * scene.cell;
  return moment.light * Math.exp(-(distance * distance) / (2 * TUNING.light * TUNING.light));
}

/** True while a wave still crosses the box. */
export function waveAlive(wave: Wave): boolean {
  return wave.age >= 0 && wave.age < TUNING.waveLife;
}

/**
 * One wave at a cell, 0 to 1: a bright ring that leaves the point pressed at
 * a steady speed, with a softer wake behind it, fading as it travels until
 * nothing is left of it.
 */
export function waveAt(wave: Wave, x: number, y: number, cell: number): number {
  if (!waveAlive(wave)) return 0;
  const distance = Math.hypot(x - wave.x, y - wave.y) * cell;
  const offset = distance - wave.age * TUNING.waveSpeed;
  const fade = 1 - wave.age / TUNING.waveLife;
  const ring = offset / TUNING.waveCrest;
  const crest = Math.exp(-ring * ring);
  if (offset > 0) return fade * fade * crest;
  const trail = offset / TUNING.waveWake;
  return (
    fade * fade * (TUNING.wakeShare * Math.exp(-trail * trail) + (1 - TUNING.wakeShare) * crest)
  );
}

/** Every wave at a cell, together. */
export function wavesAt(scene: Scene, moment: Moment, x: number, y: number): number {
  let sum = 0;
  for (const wave of moment.waves) sum += waveAt(wave, x, y, scene.cell);
  return sum;
}

/**
 * How bright a dot is from its breath, the light and the waves, before the openness. At rest a
 * dot stays at a third or less: the rest is kept for what answers the person.
 */
export function dotLevel(breath: number, light: number, wave: number): number {
  return 0.12 + 0.88 * Math.min(1, breath * breath * 0.26 + light * 0.45 + wave * 1.3);
}

/** The farthest any cell is from where the dissolve starts, in cells. */
export function reachOf(scene: Scene, moment: Moment): number {
  return Math.hypot(
    Math.max(moment.originX, scene.cols - moment.originX),
    Math.max(moment.originY, scene.rows - moment.originY),
  );
}

/** A dot while the dissolve passes: gone inside the ring, lit along its edge. */
export function dissolved(level: number, distance: number, front: number): number {
  if (distance < front) return 0;
  const ring = (distance - front) / 2.5;
  return Math.min(1, level + 0.7 * Math.exp(-ring * ring));
}

/** The opacity of one cell, 0 to 1. */
export function cellAlpha(scene: Scene, moment: Moment, x: number, y: number): number {
  const open = openness(scene, x, y);
  if (open <= 0) return 0;
  const px = (x + 0.5) * scene.cell;
  const py = (y + 0.5) * scene.cell;
  const noise = fieldNoise(px * BREATH_STRETCH, py * BREATH_STRETCH, moment.time * BREATH_PACE);
  const breath = smoothstep(0.34, 0.74, noise);
  let level = dotLevel(breath, glow(scene, moment, x, y), wavesAt(scene, moment, x, y));
  if (moment.dissolve > 0) {
    // Dissolving: a ring leaves the composer and takes the dots with it.
    const distance = Math.hypot(x - moment.originX, y - moment.originY);
    level = dissolved(level, distance, moment.dissolve * (reachOf(scene, moment) + 4));
  }
  return level * open;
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
