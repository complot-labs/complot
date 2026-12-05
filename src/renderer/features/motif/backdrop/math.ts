/**
 * The arithmetic of the backdrop, in plain numbers. The fragment shaders in
 * `shaders.ts` say the same thing in GLSL; keep the two in step.
 */
import {
  type DrawnVariant,
  type LuminanceMap,
  type Moment,
  type Scene,
  TUNING,
  type Zone,
} from './scene.ts';

export function smoothstep(low: number, high: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

export const fract = (value: number): number => value - Math.floor(value);

/**
 * The ordered-dither threshold of a cell: the 8 × 8 pattern in which every
 * level from 0 to 63 appears once, as a number strictly between 0 and 1.
 */
export function ditherThreshold(x: number, y: number): number {
  let level = 0;
  let weight = 16;
  let cx = Math.floor(x);
  let cy = Math.floor(y);
  for (let bit = 0; bit < 3; bit++) {
    const bx = ((cx % 2) + 2) % 2;
    const by = ((cy % 2) + 2) % 2;
    // One 2 × 2 step of the pattern: 0 2 / 3 1.
    level += weight * (2 * (bx === by ? 0 : 1) + by);
    weight /= 4;
    cx = Math.floor(cx / 2);
    cy = Math.floor(cy / 2);
  }
  return (level + 0.5) / 64;
}

/** The side of the stipple tile the worker uses; thumbs use a smaller one. */
export const STIPPLE_SIZE = 64;

/**
 * A tile of thresholds with no pattern to it, for stippling. The cells are
 * ranked one by one. For the first half, each time the cell that lies farthest
 * from every cell already ranked: at any low level the lit cells keep their
 * distance from each other. For the second half, each time the cell in the
 * tightest group of cells still unranked: at any high level it is the unlit
 * cells that keep their distance. The tile wraps around. One byte per cell.
 */
export function makeStipple(size: number): Uint8Array {
  const count = size * size;
  const reach = 6;
  const span = 2 * reach + 1;
  const kernel = new Float32Array(span * span);
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      kernel[(dy + reach) * span + dx + reach] = Math.exp(-(dx * dx + dy * dy) / 7.2);
    }
  }
  /** Adds the weight of one cell, times `sign`, to the crowd around it. */
  const spread = (crowd: Float32Array, cell: number, sign: number): void => {
    const cx = cell % size;
    const cy = Math.floor(cell / size);
    for (let dy = -reach; dy <= reach; dy++) {
      const row = ((cy + dy + size) % size) * size;
      for (let dx = -reach; dx <= reach; dx++) {
        const at = row + ((cx + dx + size) % size);
        crowd[at] =
          (crowd[at] as number) + sign * (kernel[(dy + reach) * span + dx + reach] as number);
      }
    }
  };
  // A grain of difference between cells, so that ties do not fall in rows.
  const grain = (index: number): number =>
    lattice(index % size, Math.floor(index / size), 5) * 1e-3;
  const ranks = new Uint8Array(count);
  const taken = new Uint8Array(count);
  const half = count >> 1;

  // How crowded each cell is by the cells already ranked.
  const crowd = new Float32Array(count);
  for (let index = 0; index < count; index++) crowd[index] = grain(index);
  for (let placed = 0; placed < half; placed++) {
    let best = 0;
    let least = Number.POSITIVE_INFINITY;
    for (let index = 0; index < count; index++) {
      const value = crowd[index] as number;
      if (taken[index] === 0 && value < least) {
        least = value;
        best = index;
      }
    }
    taken[best] = 1;
    ranks[best] = Math.floor((placed * 256) / count);
    spread(crowd, best, 1);
  }

  // How crowded each cell is by the cells still to rank.
  const left = new Float32Array(count);
  for (let index = 0; index < count; index++) left[index] = grain(index);
  for (let index = 0; index < count; index++) {
    if (taken[index] === 0) spread(left, index, 1);
  }
  for (let placed = half; placed < count; placed++) {
    let best = 0;
    let most = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < count; index++) {
      const value = left[index] as number;
      if (taken[index] === 0 && value > most) {
        most = value;
        best = index;
      }
    }
    taken[best] = 1;
    ranks[best] = Math.floor((placed * 256) / count);
    spread(left, best, -1);
  }
  return ranks;
}

/** The stipple threshold of a cell, strictly between 0 and 1. */
export function stippleThreshold(tile: Uint8Array, x: number, y: number): number {
  const size = Math.round(Math.sqrt(tile.length));
  const tx = ((Math.floor(x) % size) + size) % size;
  const ty = ((Math.floor(y) % size) + size) % size;
  return ((tile[ty * size + tx] ?? 0) + 0.5) / 256;
}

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

/** How much of the pattern a cell keeps: 0 inside a zone and at the edges of the box, 1 in the open. */
export function openness(scene: Scene, x: number, y: number): number {
  const { cell } = scene;
  const edgeX = Math.min(x + 0.5, scene.cols - x - 0.5) * cell;
  const edgeY = Math.min(y + 0.5, scene.rows - y - 0.5) * cell;
  let open = smoothstep(0, TUNING.vignetteX, edgeX) * smoothstep(0, TUNING.vignetteY, edgeY);
  const feather = featherOf(scene.variant);
  for (const zone of scene.zones) open *= 1 - zoneCover(zone, x + 0.5, y + 0.5, cell, feather);
  return open;
}

/** 1 inside a zone, fading to 0 a feather away from it. */
export function zoneCover(zone: Zone, x: number, y: number, cell: number, feather: number): number {
  const dx = Math.max(zone.x - x, 0, x - (zone.x + zone.width));
  const dy = Math.max(zone.y - y, 0, y - (zone.y + zone.height));
  return 1 - smoothstep(0, feather, Math.hypot(dx, dy) * cell);
}

export function featherOf(variant: DrawnVariant): number {
  return variant === 'picture' ? TUNING.featherPicture : TUNING.feather;
}

export function glow(scene: Scene, moment: Moment, x: number, y: number, radius: number): number {
  if (moment.light <= 0) return 0;
  const distance = Math.hypot(x - moment.pointerX, y - moment.pointerY) * scene.cell;
  return moment.light * Math.exp(-(distance * distance) / (2 * radius * radius));
}

export function ripple(scene: Scene, moment: Moment, x: number, y: number): number {
  const age = moment.rippleAge;
  if (age < 0 || age >= TUNING.rippleLife) return 0;
  const distance = Math.hypot(x - moment.rippleX, y - moment.rippleY) * scene.cell;
  const ring = (distance - 30 - age * TUNING.rippleSpeed) / TUNING.rippleWidth;
  const fade = 1 - age / TUNING.rippleLife;
  return 0.6 * fade * fade * Math.exp(-ring * ring);
}

/** Samples a luminance map so that it covers the scene, smoothly. Returns 0 to 1. */
export function samplePicture(map: LuminanceMap, scene: Scene, x: number, y: number): number {
  const sceneRatio = scene.cols / scene.rows;
  const mapRatio = map.width / map.height;
  let u = (x + 0.5) / scene.cols;
  let v = (y + 0.5) / scene.rows;
  if (sceneRatio > mapRatio) v = 0.5 + (v - 0.5) * (mapRatio / sceneRatio);
  else u = 0.5 + (u - 0.5) * (sceneRatio / mapRatio);
  const fx = Math.min(map.width - 1, Math.max(0, u * map.width - 0.5));
  const fy = Math.min(map.height - 1, Math.max(0, v * map.height - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(map.width - 1, x0 + 1);
  const y1 = Math.min(map.height - 1, y0 + 1);
  const at = (sx: number, sy: number): number => (map.data[sy * map.width + sx] ?? 0) / 255;
  const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * (fx - x0);
  const bottom = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * (fx - x0);
  return top + (bottom - top) * (fy - y0);
}

/** The opacity of one cell, 0 to 1. */
export function cellAlpha(scene: Scene, moment: Moment, x: number, y: number): number {
  const open = openness(scene, x, y);
  if (open <= 0) return 0;
  const px = (x + 0.5) * scene.cell;
  const py = (y + 0.5) * scene.cell;
  const wave = ripple(scene, moment, x, y);
  switch (scene.variant) {
    case 'field': {
      // Dissolving: cells drop out in the order of the dither pattern.
      if (moment.dissolve > 0 && ditherThreshold(x + 3, y + 5) < moment.dissolve) return 0;
      const noise = fieldNoise(px, py, moment.time);
      const light = 0.34 * glow(scene, moment, x, y, TUNING.lightField);
      const density = (smoothstep(0.4, 0.78, noise) * 0.86 + light + wave) * open;
      return density > ditherThreshold(x, y) ? 0.55 + 0.45 * Math.min(1, density) : 0;
    }
    case 'matrix': {
      const noise = fieldNoise(px * 0.55, py * 0.55, moment.time * 1.6);
      const breath = smoothstep(0.34, 0.74, noise);
      const light = glow(scene, moment, x, y, TUNING.lightMatrix);
      let level = 0.16 + 0.84 * Math.min(1, breath * breath * 0.8 + light * 0.9 + wave * 1.6);
      if (moment.dissolve > 0) {
        // Dissolving: a ring leaves the composer and takes the dots with it.
        const reach = matrixReach(scene, moment);
        const distance = Math.hypot(x - moment.originX, y - moment.originY);
        const front = moment.dissolve * (reach + 4);
        if (distance < front) return 0;
        const ring = (distance - front) / 2.5;
        level = Math.min(1, level + 0.7 * Math.exp(-ring * ring));
      }
      return level * open;
    }
    case 'picture': {
      const tone = scene.picture === undefined ? 0 : samplePicture(scene.picture, scene, x, y);
      const ink = scene.invert ? 1 - tone : tone;
      const light = 0.16 * glow(scene, moment, x, y, TUNING.lightField);
      // A steep curve: the dark half of the picture stays empty, so its shapes read.
      const density = (smoothstep(0.14, 0.9, ink) + light + wave * 0.6) * open;
      // The threshold of every cell sways a little, so the picture shimmers.
      const sway = 0.03 * Math.sin(moment.time * 0.9 + lattice(x, y, 3) * 6.2832);
      const threshold = scene.stipple === undefined ? 0.5 : stippleThreshold(scene.stipple, x, y);
      return density > fract(threshold + sway + 1) ? 1 : 0;
    }
  }
}

/** The farthest any cell is from where the dissolve starts, in cells. */
export function matrixReach(scene: Scene, moment: Moment): number {
  return Math.hypot(
    Math.max(moment.originX, scene.cols - moment.originX),
    Math.max(moment.originY, scene.rows - moment.originY),
  );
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

/** True for the variants whose dissolve is drawn; the others simply fade. */
export function dissolves(variant: DrawnVariant): boolean {
  return variant !== 'picture';
}
