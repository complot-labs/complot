/** What the page and the backdrop's worker say to each other. */

import type { Zone } from './scene.ts';

/** Everything the worker needs to draw a frame that does not change by itself. */
export interface BackdropConfig {
  readonly cols: number;
  readonly rows: number;
  /** CSS pixels per cell. */
  readonly cell: number;
  readonly zones: readonly Zone[];
  readonly color: readonly [number, number, number];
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
  /** A press on the background, in cells: a wave starts there. */
  | { readonly type: 'wave'; readonly at: readonly [number, number] }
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
 * light under the pointer, a wave, the dissolve. At rest the dots only
 * breathe, slowly: a third of the rate shows the same thing for a third of
 * the cost, and every frame is also a frame for whatever is frosted over it.
 */
export const FRAME_RATE = 24;
export const REST_FRAME_RATE = 8;
/** In software every frame is computed cell by cell: slower still. */
export const SOFTWARE_FRAME_RATE = 12;
export const SOFTWARE_REST_FRAME_RATE = 4;
