/**
 * The window bridge: the only API the preload exposes, and the IPC channels
 * between main and a renderer. Window concerns only; everything else goes to
 * the host over the RPC contract.
 */

import type { StorageAction, StorageFault } from './storage';

export const IPC = {
  /** renderer → main: send me a port to the host. */
  hostRequestPort: 'host:request-port',
  /** main → renderer: a new port to the host (carried in `event.ports`). */
  hostPort: 'host:port',
  /** main → renderer: the host went away; a new port follows when it is back. */
  hostDown: 'host:down',
  /** main → renderer: why the host cannot run (a `StorageFault`), or null once it does. */
  storageFault: 'storage:fault',
  /** renderer → main: what the person chose about it (a `StorageAction`). */
  storageAct: 'storage:act',
  /** renderer → main: first frame is painted, the window may be shown. */
  windowReady: 'window:ready',
  /** renderer → main: colors and sizes of the native chrome, from tokens. */
  windowChrome: 'window:chrome',
  /** main → renderer: the window was hidden or shown. */
  windowVisibility: 'window:visibility',
  /** renderer → main: enter (true) or leave (false) full screen. */
  windowFullScreen: 'window:full-screen',
  /** main → renderer: the window entered or left full screen. */
  windowFullScreenChanged: 'window:full-screen-changed',
  /** renderer → main: an uncaught error, for the log. */
  rendererError: 'renderer:error',
  /** renderer → main: send me a port for the browser views (placement, stills, previews). */
  browserRequestPort: 'browser:request-port',
  /** main → renderer: the browser views port (carried in `event.ports`). */
  browserPort: 'browser:port',
  /** renderer → main: send me a port to the speech process (started on demand). */
  voiceRequestPort: 'voice:request-port',
  /** main → renderer: a port to the speech process (carried in `event.ports`). */
  voicePort: 'voice:port',
  /** main → renderer: the speech process went away (a `SpeechDown`). */
  voiceDown: 'voice:down',
  /** renderer → main: the speech process stopped answering; end it. */
  voiceReset: 'voice:reset',
  /** main → renderer: the system-wide dictation shortcut was pressed. */
  voiceToggle: 'voice:toggle',
  /** renderer → main: what is the system-wide shortcut doing? main → renderer: the answer. */
  voiceShortcut: 'voice:shortcut',
  /** renderer → main: open the models folder or the Windows microphone privacy page. */
  voiceOpen: 'voice:open',
  /** renderer → main (invoke): show the system's folder dialog; answers with the path or null. */
  dialogPickFolder: 'dialog:pick-folder',
  /** renderer → main (invoke): keep this picture (JPEG bytes) as the background; answers its stamp. */
  backdropKeep: 'backdrop:keep',
  /** renderer → main (invoke): the bytes of the background picture, or null when there is none. */
  backdropRead: 'backdrop:read',
  /** renderer → main (invoke): forget the background picture. */
  backdropRemove: 'backdrop:remove',
  /** main → renderer: ask this in the window's own dialog (a `WindowQuestion`), or take it back. */
  windowAsk: 'window:ask',
  /** renderer → main: the question is on screen, or the person's answer to it. */
  windowAnswer: 'window:answer',
} as const;

/** Type of the `window.postMessage` the preload uses to hand the speech process port over. */
export const VOICE_PORT_MESSAGE = 'complot:voice-port';

/** The system-wide dictation shortcut: off, on, or wanted but held by another program. */
export type VoiceShortcutStatus = 'off' | 'registered' | 'taken';

export type VoiceOpenTarget = 'models' | 'privacy';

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

/**
 * A question main asks before it stops work (quit, restart for an update), drawn by the page as
 * one of its own dialogs. `withdrawn`: main no longer waits for it and the page closes it.
 */
export interface WindowQuestion {
  readonly id: number;
  /** The question, with the thing named: "Quit Complot?" */
  readonly title: string;
  /** What stops, in one line. */
  readonly body: string;
  readonly confirm: string;
  readonly cancel: string;
}

export type WindowAsk = WindowQuestion | { readonly id: number; readonly withdrawn: true };

/** `shown`: the question is on screen. Then the person's answer. */
export type WindowAnswer = 'shown' | 'yes' | 'no';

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
    /** The first picture is drawn. `marks`: the page's own milestones, for the log. */
    ready(marks: Readonly<Record<string, number>>): void;
    setChrome(chrome: WindowChrome): void;
    onVisibility(listener: (visibility: WindowVisibility) => void): () => void;
    /** Full screen like a film player's: over the taskbar, no window buttons, nothing drags. */
    setFullScreen(on: boolean): void;
    onFullScreen(listener: (on: boolean) => void): () => void;
    /** A question from main to draw, or one it takes back. */
    onAsk(listener: (ask: WindowAsk) => void): () => void;
    answer(id: number, answer: WindowAnswer): void;
  };
  readonly log: {
    reportError(report: RendererErrorReport): void;
  };
  /** The app's database cannot be used: main says why, the person chooses what to do. */
  readonly storage: {
    onFault(listener: (fault: StorageFault | null) => void): () => void;
    act(action: StorageAction): void;
  };
  readonly browser: {
    /** Asks main for the browser views port; it arrives as a `BROWSER_PORT_MESSAGE`. */
    requestPort(): void;
  };
  readonly voice: {
    /** Asks main for a port to the speech process; it arrives as a `VOICE_PORT_MESSAGE`. */
    requestPort(): void;
    onDown(listener: (down: import('./voice').SpeechDown) => void): () => void;
    /** The speech process stopped answering: main ends it; the next port starts a new one. */
    reset(): void;
    onToggle(listener: () => void): () => void;
    queryShortcut(): void;
    onShortcut(listener: (status: VoiceShortcutStatus) => void): () => void;
    open(target: VoiceOpenTarget): void;
  };
  readonly files: {
    /** The path on disk of a file the person dropped or picked; null when it has none. */
    pathOf(file: File): string | null;
    /** Shows the system's folder dialog. Null when the person cancelled. */
    pickFolder(): Promise<string | null>;
  };
  /** One's own background picture, kept in the app's data folder. */
  readonly backdrop: {
    /**
     * Keeps a picture, already decoded and made a JPEG by the page, as the app's own copy.
     * Answers the copy's stamp (it changes with every picture), or null when it was refused.
     */
    keep(jpeg: Uint8Array): Promise<string | null>;
    read(): Promise<Uint8Array | null>;
    remove(): Promise<void>;
  };
}
