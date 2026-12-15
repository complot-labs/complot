/**
 * The backdrop drawn cell by cell, for when there is no WebGL. It draws the
 * very picture `cellAlpha` describes, which stays the reference (a test holds
 * the two together). What makes it affordable: everything that does not
 * change between two frames of a scene is computed once, and the noise is
 * laid out on its lattice once per frame instead of once per cell.
 */
import {
  BREATH_PACE,
  BREATH_STRETCH,
  dissolved,
  dotLevel,
  glow,
  lattice,
  openness,
  reachOf,
  smoothstep,
  waveAlive,
  wavesAt,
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

  constructor(scene: Scene) {
    this.scene = scene;
    const { cols, rows } = scene;
    this.count = cols * rows;
    this.open = new Float64Array(this.count);
    this.noise = new Float64Array(this.count);
    this.column = new Int32Array(cols);
    this.columnMix = new Float64Array(cols);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) this.open[y * cols + x] = openness(scene, x, y);
    }
  }

  /** `fieldNoise` for every cell at once, read `stretch` closer and at `time`. */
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
    const { cols, rows } = scene;
    this.fill(BREATH_STRETCH, moment.time * BREATH_PACE);
    const lit = moment.light > 0;
    const waving = moment.waves.some(waveAlive);
    const front = moment.dissolve > 0 ? moment.dissolve * (reachOf(scene, moment) + 4) : 0;
    let at = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++, at++) {
        const clear = open[at] as number;
        let alpha = 0;
        if (clear > 0) {
          const breath = smoothstep(0.34, 0.74, this.noise[at] as number);
          const light = lit ? glow(scene, moment, x, y) : 0;
          const wave = waving ? wavesAt(scene, moment, x, y) : 0;
          let level = dotLevel(breath, light, wave);
          if (moment.dissolve > 0) {
            level = dissolved(level, Math.hypot(x - moment.originX, y - moment.originY), front);
          }
          alpha = level * clear;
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
