import { app, BrowserWindow } from 'electron';
import type { Logger } from '../node/log';
import { IPC, type WindowChrome, type WindowVisibility } from '../shared/bridge';
import { matchesBinding } from './binding';
import { CrashCount } from './crash-count';
import { PRODUCT_NAME } from './paths';
import { MIN_SIZE, WindowStateFile } from './window-state';

/**
 * Test hook, before `ready` (never in a packaged build): the app drawn as on a
 * screen scaled to this factor (e.g. `1.5` for 150 %), so pictures at another
 * density can be taken on any screen.
 */
export function prepareTestScale(): void {
  const scale = process.env.COMPLOT_TEST_SCALE;
  if (app.isPackaged || scale === undefined || !/^[1-4]([.][0-9]{1,2})?$/.test(scale)) return;
  app.commandLine.appendSwitch('force-device-scale-factor', scale);
}

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
  readonly icon: string;
  readonly state: WindowStateFile;
  readonly log: Logger;
  /** False while the app keeps running: closing then hides to the tray. */
  readonly mayClose: () => boolean;
  /** The key that toggles full screen, as the person set it (`F11` unless changed). */
  readonly fullScreenBinding: () => string;
  /**
   * The page stopped three times within a minute: it is not read again by itself. Says so and
   * resolves whether the person wants another try.
   */
  readonly keepsStopping: () => Promise<boolean>;
}

/** Shown anyway if the renderer never reports its first frame. */
const READY_FALLBACK_MS = 10_000;

/**
 * The main window: native caption buttons through the window-controls overlay,
 * an opaque body (nothing behind the window ever shows through it: the
 * translucent material lives inside the page), hidden (not closed) by the
 * close button, and shown only once the renderer has painted with its theme
 * applied.
 */
export class MainWindow {
  readonly window: BrowserWindow;
  readonly #log: Logger;
  readonly #maximizeOnShow: boolean;
  #revealed = false;

  constructor(options: MainWindowOptions) {
    this.#log = options.log;
    const saved = options.state.load();
    this.#maximizeOnShow = saved.maximized;
    const win = new BrowserWindow({
      ...WindowStateFile.geometry(saved),
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      title: PRODUCT_NAME,
      icon: options.icon,
      titleBarStyle: 'hidden',
      // Real colors and height come from the renderer's tokens before the window is shown.
      titleBarOverlay: true,
      webPreferences: {
        preload: options.preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: false,
        devTools: !app.isPackaged,
      },
    });
    this.window = win;
    options.state.track(win);

    // The page draws the strip without its drag region and gives back the buttons' room.
    const tellFullScreen = (on: boolean): void => {
      if (!win.webContents.isDestroyed()) win.webContents.send(IPC.windowFullScreenChanged, on);
    };
    win.on('enter-full-screen', () => tellFullScreen(true));
    win.on('leave-full-screen', () => tellFullScreen(false));
    // The full-screen key is taken here, before the page. A plain key press that reaches the
    // page (F11 has no modifier) puts it in keyboard mode, and whatever had the focus (the
    // sidebar's list, a row) gets its focus ring drawn: full screen looked as if it selected
    // something.
    win.webContents.on('before-input-event', (event, input) => {
      // Its release is kept from the page as well: half a key press is still a key press there.
      if (!matchesBinding(options.fullScreenBinding(), input)) return;
      event.preventDefault();
      if (input.type === 'keyDown' && !input.isAutoRepeat) win.setFullScreen(!win.isFullScreen());
    });

    win.on('close', (event) => {
      if (options.mayClose()) return;
      event.preventDefault();
      win.hide();
    });
    win.on('show', () => this.#sendVisibility('visible'));
    win.on('restore', () => this.#sendVisibility('visible'));
    win.on('hide', () => this.#sendVisibility('hidden'));
    win.on('minimize', () => this.#sendVisibility('hidden'));

    const contents = win.webContents;
    const crashes = new CrashCount();
    contents.on('render-process-gone', (_event, details) => {
      this.#log.error('renderer gone', { reason: details.reason, exitCode: details.exitCode });
      if (details.reason === 'clean-exit' || win.isDestroyed()) return;
      if (!crashes.tooMany()) {
        contents.reload();
        return;
      }
      this.#log.error('the page keeps stopping; not read again by itself');
      void options.keepsStopping().then((again) => {
        if (!again || win.isDestroyed()) return;
        crashes.reset();
        contents.reload();
      });
    });
    contents.on('unresponsive', () => this.#log.warn('renderer unresponsive'));
    if (!app.isPackaged) {
      contents.on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown' && input.key === 'F12') contents.toggleDevTools();
      });
    }

    setTimeout(() => {
      if (!this.#revealed) {
        this.#log.warn('renderer did not report ready; showing the window anyway');
        this.#reveal();
      }
    }, READY_FALLBACK_MS).unref();

    void win.loadURL(options.url);
  }

  /**
   * The renderer painted its first themed frame. If the window was already
   * shown without it (a launch slower than the fallback, or a renderer that
   * came back after a crash), the page may have missed the news that it is on
   * screen and would keep everything paused: it hears it again now.
   */
  markReady(): void {
    if (!this.#revealed) {
      this.#reveal();
      return;
    }
    const win = this.window;
    if (!win.isDestroyed()) {
      this.#sendVisibility(win.isVisible() && !win.isMinimized() ? 'visible' : 'hidden');
    }
  }

  /** Brings the window back from the tray, the taskbar or behind other windows. */
  show(): void {
    const win = this.window;
    if (win.isDestroyed()) return;
    if (!this.#revealed) {
      this.#reveal();
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  applyChrome(chrome: WindowChrome): void {
    const win = this.window;
    if (win.isDestroyed()) return;
    win.setTitleBarOverlay({
      color: chrome.overlayColor,
      symbolColor: chrome.symbolColor,
      height: chrome.overlayHeight,
    });
    win.setBackgroundColor(chrome.backgroundColor);
  }

  #reveal(): void {
    this.#revealed = true;
    if (this.#maximizeOnShow) this.window.maximize();
    this.window.show();
    this.window.focus();
  }

  /** Full screen covers the taskbar and drops the window's buttons; leaving restores the state it had. */
  setFullScreen(on: boolean): void {
    if (this.window.isDestroyed() || this.window.isFullScreen() === on) return;
    this.window.setFullScreen(on);
  }

  #sendVisibility(visibility: WindowVisibility): void {
    const contents = this.window.webContents;
    if (!contents.isDestroyed()) contents.send(IPC.windowVisibility, visibility);
  }
}
