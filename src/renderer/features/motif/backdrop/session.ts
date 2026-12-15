/**
 * One backdrop on screen: a canvas whose drawing lives in a worker. There is
 * at most one session in the whole app, and so at most one WebGL context:
 * opening a second one closes the first.
 */
import type { BackdropConfig, FromWorker, Renderer, ToWorker } from './protocol';

export interface SessionEvents {
  /** The first frame is on the canvas. */
  readonly onReady: (renderer: Renderer) => void;
  /** The WebGL context was lost: open a new session in software. */
  readonly onLost: () => void;
  /** Once a second while it draws: the frames drawn since the last call. */
  readonly onFrames?: (count: number) => void;
}

let current: BackdropSession | undefined;

/** How many sessions are open: 0 or 1. For tests and the development page. */
export function openSessions(): number {
  return current === undefined ? 0 : 1;
}

/** Development only: drops the WebGL context of the open session, as a driver reset would. */
export function loseContext(): void {
  current?.lose();
}

export class BackdropSession {
  readonly canvas: HTMLCanvasElement;
  private worker: Worker | undefined;
  private gone: (() => void) | undefined;

  constructor(
    layer: HTMLElement,
    config: BackdropConfig,
    software: boolean,
    events: SessionEvents,
  ) {
    current?.dispose();
    current = this;
    const canvas = document.createElement('canvas');
    canvas.className = 'motif-backdrop-canvas';
    canvas.width = config.cols;
    canvas.height = config.rows;
    layer.append(canvas);
    this.canvas = canvas;
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<FromWorker>) => {
      const message = event.data;
      if (message.type === 'ready') events.onReady(message.renderer);
      else if (message.type === 'lost') events.onLost();
      else if (message.type === 'frames') events.onFrames?.(message.count);
      else if (message.type === 'gone') this.gone?.();
      else if (message.type === 'disposed') worker.terminate();
    };
    const offscreen = canvas.transferControlToOffscreen();
    worker.postMessage({ type: 'init', canvas: offscreen, config, software } satisfies ToWorker, [
      offscreen,
    ]);
  }

  private post(message: ToWorker): void {
    this.worker?.postMessage(message);
  }

  configure(config: BackdropConfig): void {
    this.post({ type: 'config', config });
  }

  run(running: boolean): void {
    this.post({ type: 'run', running });
  }

  /** The pointer, in cells; `undefined` when it left the window. */
  pointer(at: readonly [number, number] | undefined): void {
    this.post(at === undefined ? { type: 'pointer' } : { type: 'pointer', at });
  }

  /** A press on the background, in cells: a wave leaves from there. */
  wave(at: readonly [number, number]): void {
    this.post({ type: 'wave', at });
  }

  /** Lets the dots fall away from `origin` (in cells). Resolves when nothing is left. */
  dissolve(origin: readonly [number, number], ms: number): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    // The worker says when it is done; the timer is for a worker that cannot.
    const timer = setTimeout(resolve, ms + 250);
    this.gone = () => {
      clearTimeout(timer);
      resolve();
    };
    this.post({ type: 'dissolve', origin, ms });
    return promise;
  }

  /** Development only: drops the WebGL context as a driver reset would. */
  lose(): void {
    this.post({ type: 'lose' });
  }

  /** Releases the context, ends the worker and removes the canvas. */
  dispose(): void {
    const worker = this.worker;
    if (worker === undefined) return;
    this.worker = undefined;
    if (current === this) current = undefined;
    // The worker releases its context and closes itself; if it does not answer, it is ended anyway.
    worker.postMessage({ type: 'dispose' } satisfies ToWorker);
    setTimeout(() => worker.terminate(), 500);
    this.canvas.remove();
  }
}
