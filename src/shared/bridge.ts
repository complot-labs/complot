/**
 * The window bridge: the only API the preload exposes, and the IPC channels
 * between main and a renderer. Window concerns only; everything else goes to
 * the host over the RPC contract.
 */

export const IPC = {
  /** renderer → main: send me a port to the host. */
  hostRequestPort: 'host:request-port',
  /** main → renderer: a new port to the host (carried in `event.ports`). */
  hostPort: 'host:port',
  /** main → renderer: the host went away; a new port follows when it is back. */
  hostDown: 'host:down',
  /** renderer → main: first frame is painted, the window may be shown. */
  windowReady: 'window:ready',
  /** renderer → main: colors and sizes of the native chrome, from tokens. */
  windowChrome: 'window:chrome',
  /** main → renderer: the window was hidden or shown. */
  windowVisibility: 'window:visibility',
  /** renderer → main: an uncaught error, for the log. */
  rendererError: 'renderer:error',
  /** renderer → main: send me a port for the browser views (placement, stills, previews). */
  browserRequestPort: 'browser:request-port',
  /** main → renderer: the browser views port (carried in `event.ports`). */
  browserPort: 'browser:port',
  /** renderer → main (invoke): show the system's folder dialog; answers with the path or null. */
  dialogPickFolder: 'dialog:pick-folder',
} as const;

/** Type of the `window.postMessage` the preload uses to hand the host port over. */
export const HOST_PORT_MESSAGE = 'complot:host-port';

/** Type of the `window.postMessage` the preload uses to hand the browser views port over. */
export const BROWSER_PORT_MESSAGE = 'complot:browser-port';

export type WindowVisibility = 'visible' | 'hidden';

export interface WindowChrome {
  /** Background of the caption-button overlay. */
  readonly overlayColor: string;
  /** Glyph color of the caption buttons. */
  readonly symbolColor: string;
  /** Height of the caption-button overlay, in CSS pixels. */
  readonly overlayHeight: number;
  /** Native window background, shown before paint and while resizing. */
  readonly backgroundColor: string;
}

export interface RendererErrorReport {
  readonly kind: 'error' | 'unhandledrejection' | 'render';
  readonly message: string;
  readonly stack?: string;
}

export interface Bridge {
  readonly host: {
    requestPort(): void;
    onDown(listener: () => void): () => void;
  };
  readonly window: {
    ready(): void;
    setChrome(chrome: WindowChrome): void;
    onVisibility(listener: (visibility: WindowVisibility) => void): () => void;
  };
  readonly log: {
    reportError(report: RendererErrorReport): void;
  };
  readonly browser: {
    /** Asks main for the browser views port; it arrives as a `BROWSER_PORT_MESSAGE`. */
    requestPort(): void;
  };
  readonly files: {
    /** The path on disk of a file the person dropped or picked; null when it has none. */
    pathOf(file: File): string | null;
    /** Shows the system's folder dialog. Null when the person cancelled. */
    pickFolder(): Promise<string | null>;
  };
}
