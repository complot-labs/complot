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
  /** A press on the background, in cells: a swell starts there. */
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
 * Frames per second, only while something moves (a swell, the dissolve): at
 * rest the light is still and nothing is drawn at all. Every frame is also a
 * frame for whatever is frosted or veiled over it.
 */
export const FRAME_RATE = 24;
/** In software every frame is computed cell by cell: slower. */
export const SOFTWARE_FRAME_RATE = 12;
