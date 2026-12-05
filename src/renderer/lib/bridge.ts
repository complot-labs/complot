import type { Bridge } from '../../shared/bridge';

declare global {
  interface Window {
    readonly complot: Bridge;
  }
}

/** The preload's bridge to main. Window concerns only. */
export const bridge: Bridge = window.complot;
