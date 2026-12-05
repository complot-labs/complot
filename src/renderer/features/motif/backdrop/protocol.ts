/** What the page and the backdrop's worker say to each other. */

import type { PictureId } from './pictures.ts';
import type { DrawnVariant, LuminanceMap, Zone } from './scene.ts';

/** Everything the worker needs to draw a frame that does not change by itself. */
export interface BackdropConfig {
  readonly variant: DrawnVariant;
  readonly cols: number;
  readonly rows: number;
  /** CSS pixels per cell. */
  readonly cell: number;
  readonly zones: readonly Zone[];
  readonly color: readonly [number, number, number];
  readonly invert: boolean;
  /** Picture only: a bundled picture, or the person's own. */
  readonly picture?: PictureId | LuminanceMap;
}

export type ToWorker =
  | {
      readonly type: 'init';
      readonly canvas: OffscreenCanvas;
      readonly config: BackdropConfig;
      /** Skip WebGL and draw in software. */
      readonly software: boolean;
    }
  | { readonly type: 'config'; readonly config: BackdropConfig }
  | { readonly type: 'run'; readonly running: boolean }
  /** The pointer in cells, or `undefined` when it left. */
  | { readonly type: 'pointer'; readonly at?: readonly [number, number] }
  | { readonly type: 'ripple'; readonly at: readonly [number, number] }
  | { readonly type: 'dissolve'; readonly origin: readonly [number, number]; readonly ms: number }
  /** Development only: drop the WebGL context as a driver reset would. */
  | { readonly type: 'lose' }
  | { readonly type: 'dispose' };

export type Renderer = 'webgl' | 'software';

export type FromWorker =
  /** The first frame is on the canvas. */
  | { readonly type: 'ready'; readonly renderer: Renderer }
  /** The WebGL context is gone: this canvas cannot be drawn on any more. */
  | { readonly type: 'lost' }
  /** The dissolve finished: nothing is left on the canvas. */
  | { readonly type: 'gone' }
  /** Once a second while frames are drawn: how many since the last report. */
  | { readonly type: 'frames'; readonly count: number }
  /** Everything is released; the worker can be closed. */
  | { readonly type: 'disposed' };

/**
 * Frames per second. The ceiling is kept for what answers the person: the
 * light under the pointer, a ripple, the dissolve. At rest the pattern only
 * drifts, and half the rate shows the same thing for half the cost.
 */
export const FRAME_RATE = 24;
export const REST_FRAME_RATE = 12;
/** In software every frame is computed cell by cell: slower still. */
export const SOFTWARE_FRAME_RATE = 12;
export const SOFTWARE_REST_FRAME_RATE = 6;
