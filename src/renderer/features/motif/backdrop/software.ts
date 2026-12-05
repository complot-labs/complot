/**
 * The backdrop drawn cell by cell, for when there is no WebGL. It draws the
 * very picture `cellAlpha` describes, which stays the reference (a test holds
 * the two together). What makes it affordable: everything that does not
 * change between two frames of a scene is computed once, and the noise is
 * laid out on its lattice once per frame instead of once per cell.
 */
import {
  ditherThreshold,
  fract,
  glow,
  lattice,
  matrixReach,
  openness,
  ripple,
  samplePicture,
  smoothstep,
  stippleThreshold,
} from './math.ts';
import { type Moment, type Scene, TUNING } from './scene.ts';

/** The octaves of `fieldNoise`: scale, shift, pace of the breathing, layer and weight. */
const OCTAVES = [
  { scale: 1, shiftX: 0, shiftY: 0, pace: 0.22, layer: 0, weight: 0.5 },
  { scale: 2.03, shiftX: 17.1, shiftY: 9.2, pace: 0.3, layer: 1, weight: 0.3 },
  { scale: 4.01, shiftX: 43.7, shiftY: 27.4, pace: 0.41, layer: 2, weight: 0.2 },
] as const;

const smooth = (value: number): number => value * value * (3 - 2 * value);

export class SoftwareRenderer {
  private readonly scene: Scene;
  private readonly count: number;
  /** `openness` of every cell. */
  private readonly open: Float64Array;
  private readonly noise: Float64Array;
  private readonly column: Int32Array;
  private readonly columnMix: Float64Array;
  private corners = new Float64Array(0);
  /** Field: the dither order, and the order cells drop out in. */
  private readonly order = new Float64Array(64);
  private readonly leaving = new Float64Array(64);
  /** Picture: the tone of every cell after the curve, its sway phase and its threshold. */
  private readonly tone: Float64Array | undefined;
  private readonly sway: Float64Array | undefined;
  private readonly threshold: Float64Array | undefined;

  constructor(scene: Scene) {
    this.scene = scene;
    const { cols, rows } = scene;
    this.count = cols * rows;
    this.open = new Float64Array(this.count);
    this.noise = new Float64Array(scene.variant === 'picture' ? 0 : this.count);
    this.column = new Int32Array(cols);
    this.columnMix = new Float64Array(cols);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) this.open[y * cols + x] = openness(scene, x, y);
    }
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        this.order[y * 8 + x] = ditherThreshold(x, y);
        this.leaving[y * 8 + x] = ditherThreshold(x + 3, y + 5);
      }
    }
    if (scene.variant === 'picture') {
      this.tone = new Float64Array(this.count);
      this.sway = new Float64Array(this.count);
      this.threshold = new Float64Array(this.count);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const at = y * cols + x;
          const tone = scene.picture === undefined ? 0 : samplePicture(scene.picture, scene, x, y);
          this.tone[at] = smoothstep(0.14, 0.9, scene.invert ? 1 - tone : tone);
          this.sway[at] = lattice(x, y, 3) * 6.2832;
          this.threshold[at] =
            scene.stipple === undefined ? 0.5 : stippleThreshold(scene.stipple, x, y);
        }
      }
    }
  }

  /** `fieldNoise` for every cell at once: `stretch` and `time` are what the variant passes it. */
  private fill(stretch: number, time: number): void {
    const { cols, rows, cell } = this.scene;
    const { noise, column, columnMix } = this;
    noise.fill(0);
    for (const octave of OCTAVES) {
      const along = (index: number, drift: number, shift: number): number =>
        (((index + 0.5) * cell * stretch) / TUNING.noise + drift) * octave.scale + shift;
      const driftX = time * 0.012;
      const driftY = -time * 0.007;
      const left = Math.floor(along(0, driftX, octave.shiftX));
      const top = Math.floor(along(0, driftY, octave.shiftY));
      const width = Math.floor(along(cols - 1, driftX, octave.shiftX)) - left + 2;
      const height = Math.floor(along(rows - 1, driftY, octave.shiftY)) - top + 2;
      if (this.corners.length < width * height) this.corners = new Float64Array(width * height);
      const corners = this.corners;
      const breath = time * octave.pace;
      for (let cy = 0; cy < height; cy++) {
        for (let cx = 0; cx < width; cx++) {
          const phase = lattice(left + cx, top + cy, octave.layer) * 6.2832;
          const pace = 0.5 + lattice(left + cx, top + cy, octave.layer + 0.5);
          corners[cy * width + cx] = 0.5 + 0.5 * Math.sin(phase + breath * pace);
        }
      }
      for (let x = 0; x < cols; x++) {
        const at = along(x, driftX, octave.shiftX);
        const whole = Math.floor(at);
        column[x] = whole - left;
        columnMix[x] = smooth(at - whole);
      }
      for (let y = 0; y < rows; y++) {
        const at = along(y, driftY, octave.shiftY);
        const whole = Math.floor(at);
        const mix = smooth(at - whole);
        const upper = (whole - top) * width;
        const lower = upper + width;
        const row = y * cols;
        for (let x = 0; x < cols; x++) {
          const from = column[x] as number;
          const across = columnMix[x] as number;
          const a = corners[upper + from] as number;
          const b = corners[upper + from + 1] as number;
          const c = corners[lower + from] as number;
          const d = corners[lower + from + 1] as number;
          const above = a + (b - a) * across;
          const below = c + (d - c) * across;
          noise[row + x] =
            (noise[row + x] as number) + octave.weight * (above + (below - above) * mix);
        }
      }
    }
  }

  /** Draws a frame into RGBA bytes (not premultiplied), `cols` × `rows`. */
  draw(moment: Moment, color: readonly [number, number, number], out: Uint8ClampedArray): void {
    const { scene, open } = this;
    const { cols, rows, variant } = scene;
    if (variant === 'field') this.fill(1, moment.time);
    if (variant === 'matrix') this.fill(0.55, moment.time * 1.6);
    const lit = moment.light > 0;
    const waving = moment.rippleAge >= 0 && moment.rippleAge < TUNING.rippleLife;
    const reach = variant === 'matrix' && moment.dissolve > 0 ? matrixReach(scene, moment) : 0;
    const swing = moment.time * 0.9;
    let at = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++, at++) {
        const clear = open[at] as number;
        let alpha = 0;
        if (clear > 0) {
          const wave = waving ? ripple(scene, moment, x, y) : 0;
          if (variant === 'field') {
            const spot = (y & 7) * 8 + (x & 7);
            if (!(moment.dissolve > 0 && (this.leaving[spot] as number) < moment.dissolve)) {
              const light = lit ? 0.34 * glow(scene, moment, x, y, TUNING.lightField) : 0;
              const density =
                (smoothstep(0.4, 0.78, this.noise[at] as number) * 0.86 + light + wave) * clear;
              if (density > (this.order[spot] as number)) {
                alpha = 0.55 + 0.45 * Math.min(1, density);
              }
            }
          } else if (variant === 'matrix') {
            const breath = smoothstep(0.34, 0.74, this.noise[at] as number);
            const light = lit ? glow(scene, moment, x, y, TUNING.lightMatrix) : 0;
            let level = 0.16 + 0.84 * Math.min(1, breath * breath * 0.8 + light * 0.9 + wave * 1.6);
            if (moment.dissolve > 0) {
              const distance = Math.hypot(x - moment.originX, y - moment.originY);
              const front = moment.dissolve * (reach + 4);
              const ring = (distance - front) / 2.5;
              level = distance < front ? 0 : Math.min(1, level + 0.7 * Math.exp(-ring * ring));
            }
            alpha = level * clear;
          } else if (this.tone && this.sway && this.threshold) {
            const light = lit ? 0.16 * glow(scene, moment, x, y, TUNING.lightField) : 0;
            const density = ((this.tone[at] as number) + light + wave * 0.6) * clear;
            const sway = 0.03 * Math.sin(swing + (this.sway[at] as number));
            alpha = density > fract((this.threshold[at] as number) + sway + 1) ? 1 : 0;
          }
        }
        const byte = at * 4;
        out[byte] = color[0];
        out[byte + 1] = color[1];
        out[byte + 2] = color[2];
        out[byte + 3] = Math.round(alpha * 255);
      }
    }
  }
}
