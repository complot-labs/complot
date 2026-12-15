/**
 * The backdrop drawn cell by cell, for when there is no WebGL. It draws the
 * very picture `cellAlpha` describes, which stays the reference (a test holds
 * the two together). What makes it affordable: the light at rest does not
 * move, so everything but the swells and the dissolve is computed once per
 * scene, and a frame at rest is never drawn twice.
 */
import {
  dissolved,
  fieldAt,
  openness,
  reachOf,
  shade,
  threshold,
  waveAlive,
  wavesAt,
} from './math.ts';
import type { Moment, Scene } from './scene.ts';

export class SoftwareRenderer {
  private readonly scene: Scene;
  /** `openness` of every cell. */
  private readonly open: Float64Array;
  /** `fieldAt` of every cell. */
  private readonly field: Float64Array;
  /** `threshold` of every cell. */
  private readonly step: Float64Array;

  constructor(scene: Scene) {
    this.scene = scene;
    const { cols, rows } = scene;
    const count = cols * rows;
    this.open = new Float64Array(count);
    this.field = new Float64Array(count);
    this.step = new Float64Array(count);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const at = y * cols + x;
        this.open[at] = openness(scene, x, y);
        this.field[at] = fieldAt(scene, x, y);
        this.step[at] = threshold(x, y);
      }
    }
  }

  /** Draws a frame into RGBA bytes (not premultiplied), `cols` × `rows`. */
  draw(moment: Moment, color: readonly [number, number, number], out: Uint8ClampedArray): void {
    const { scene, open, field, step } = this;
    const { cols, rows } = scene;
    const waving = moment.waves.some(waveAlive);
    const front = moment.dissolve > 0 ? moment.dissolve * (reachOf(scene, moment) + 4) : 0;
    let at = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++, at++) {
        const clear = open[at] as number;
        let alpha = 0;
        if (clear > 0) {
          const swell = waving ? wavesAt(scene, moment, x, y) : 0;
          let level = Math.min(1, (field[at] as number) + swell);
          if (moment.dissolve > 0) {
            level = dissolved(level, Math.hypot(x - moment.originX, y - moment.originY), front);
          }
          alpha = clear * shade(level, step[at] as number);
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
