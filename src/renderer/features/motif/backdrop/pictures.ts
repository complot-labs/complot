/**
 * The three pictures that ship with the app. Each is computed, not stored: a
 * small map of brightness made from a few gradients, discs and noise, which
 * the backdrop then stipples. See docs/assets.md.
 */
import { lattice, smoothstep } from './math.ts';
import type { LuminanceMap } from './scene.ts';

export const PICTURES = ['peaks', 'tide', 'orbit'] as const;
export type PictureId = (typeof PICTURES)[number];

export const PICTURE_WIDTH = 240;
export const PICTURE_HEIGHT = 150;
const RATIO = PICTURE_WIDTH / PICTURE_HEIGHT;

/** Smooth noise along a line, 0 to 1. */
function lineNoise(x: number, layer: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lattice(i, 0, layer) * (1 - u) + lattice(i + 1, 0, layer) * u;
}

function ridge(x: number, layer: number): number {
  return (
    0.56 * lineNoise(x, layer) +
    0.28 * lineNoise(x * 2.3 + 5, layer + 10) +
    0.16 * lineNoise(x * 5.1 + 11, layer + 20)
  );
}

/** Smooth noise on a plane, 0 to 1. */
function planeNoise(x: number, y: number, layer: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const top = lattice(ix, iy, layer) * (1 - ux) + lattice(ix + 1, iy, layer) * ux;
  const bottom = lattice(ix, iy + 1, layer) * (1 - ux) + lattice(ix + 1, iy + 1, layer) * ux;
  return top + (bottom - top) * uy;
}

/** Ridges fading into mist under a low moon. `u` and `v` run from 0 to 1, top left to bottom right. */
function peaks(u: number, v: number): number {
  let tone = 0.06 + 0.46 * smoothstep(0, 0.7, v);
  const moon = Math.hypot((u - 0.73) * RATIO, v - 0.2);
  tone += 0.34 * Math.exp(-Math.max(0, moon - 0.075) / 0.16);
  if (moon < 0.075) tone = 0.97;
  const layers = 5;
  for (let layer = 0; layer < layers; layer++) {
    const near = layer / (layers - 1);
    const crest =
      0.44 +
      0.115 * layer -
      (0.2 - 0.09 * near) * ridge(u * (2.2 + layer * 0.9) + layer * 7.3, layer);
    if (v < crest) continue;
    // A layer is darkest at its crest and pales into the mist that lies under it.
    const body = 0.5 - 0.42 * near;
    tone = body + (0.34 - 0.16 * near) * smoothstep(crest, crest + 0.2, v);
  }
  return tone;
}

/** A low sun over water: the light breaks into streaks toward the viewer. */
function tide(u: number, v: number): number {
  // The sun sits to the right, clear of the greeting in the middle of the thread.
  const horizon = 0.58;
  const sunU = 0.8;
  const sun = Math.hypot((u - sunU) * RATIO, v - (horizon - 0.12));
  if (v < horizon) {
    if (sun < 0.066) return 0.97;
    return 0.08 + 0.4 * Math.exp(-sun / 0.24) + 0.2 * smoothstep(0.25, horizon, v);
  }
  const depth = (v - horizon) / (1 - horizon);
  // Rows of ripples: long and thin near the horizon, broader toward the viewer.
  const rows = planeNoise(u * (26 - 16 * depth), depth ** 0.6 * 46, 4);
  const streak = smoothstep(0.52, 0.82, rows);
  const across = ((u - sunU) * RATIO) / (0.05 + 0.34 * depth);
  const path = Math.exp(-across * across);
  return 0.07 + 0.1 * (1 - depth) + path * (0.2 + 0.7 * streak) + 0.3 * streak * (1 - 0.6 * depth);
}

/** The lit limb of a large body under a small crescent, and a few stars. */
function orbit(u: number, v: number): number {
  const x = (u - 0.5) * RATIO;
  const radius = 1.02;
  const centerY = 1.62;
  const distance = Math.hypot(x, v - centerY);
  let tone = 0.04;
  if (distance < radius) {
    // A sphere lit from the left: the night side takes the right of the frame.
    const nx = x / radius;
    const ny = (v - centerY) / radius;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const lit = Math.max(0, -0.86 * nx - 0.42 * ny + 0.28 * nz);
    const bands = 0.9 + 0.1 * planeNoise(u * 3, v * 22, 6);
    tone = 0.05 + 0.9 * lit ** 0.85 * bands + 0.22 * (1 - nz) ** 3;
  } else {
    tone += 0.32 * Math.exp(-(distance - radius) / 0.045);
    const star = lattice(
      Math.floor(u * PICTURE_WIDTH * 0.5),
      Math.floor(v * PICTURE_HEIGHT * 0.5),
      8,
    );
    if (star > 0.9935) tone += 0.7;
  }
  // The crescent: a disc with another one taken out of it.
  const moonX = (u - 0.77) * RATIO;
  const moonY = v - 0.24;
  if (Math.hypot(moonX, moonY) < 0.07 && Math.hypot(moonX + 0.036, moonY + 0.014) > 0.068) {
    tone = 0.95;
  }
  return tone;
}

const PAINTERS: Readonly<Record<PictureId, (u: number, v: number) => number>> = {
  peaks,
  tide,
  orbit,
};

/** Computes a bundled picture. Cheap (a few tens of thousands of samples), and done once. */
export function makePicture(id: PictureId): LuminanceMap {
  const paint = PAINTERS[id];
  const data = new Uint8Array(PICTURE_WIDTH * PICTURE_HEIGHT);
  for (let y = 0; y < PICTURE_HEIGHT; y++) {
    for (let x = 0; x < PICTURE_WIDTH; x++) {
      const tone = paint((x + 0.5) / PICTURE_WIDTH, (y + 0.5) / PICTURE_HEIGHT);
      data[y * PICTURE_WIDTH + x] = Math.round(Math.min(1, Math.max(0, tone)) * 255);
    }
  }
  return { width: PICTURE_WIDTH, height: PICTURE_HEIGHT, data };
}

/** The longest side of a person's own picture once it is reduced. */
export const OWN_PICTURE_SIDE = 200;

/** Packs a luminance map into text, to keep it in a setting. */
export function encodePicture(map: LuminanceMap): string {
  let binary = '';
  for (const byte of map.data) binary += String.fromCharCode(byte);
  return `${map.width}x${map.height}:${btoa(binary)}`;
}

/** Reads a packed luminance map back. Returns `undefined` when the text is not one. */
export function decodePicture(text: string): LuminanceMap | undefined {
  const match = /^(\d{1,4})x(\d{1,4}):([A-Za-z0-9+/=]+)$/.exec(text);
  if (match === null) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 1 || height < 1 || width > 512 || height > 512) return undefined;
  let binary: string;
  try {
    binary = atob(match[3] as string);
  } catch {
    return undefined;
  }
  if (binary.length !== width * height) return undefined;
  const data = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) data[index] = binary.charCodeAt(index);
  return { width, height, data };
}
