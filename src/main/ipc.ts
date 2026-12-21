import { dialog, type IpcMainEvent, type IpcMainInvokeEvent, ipcMain, shell } from 'electron';
import type { Logger } from '../node/log';
import { IPC, type RendererErrorReport, type WindowChrome } from '../shared/bridge';
import { parseStorageAction } from '../shared/storage';
import type { WindowAsker } from './ask';
import { keepPicture, looksLikeJpeg, readPicture, removePicture } from './backdrop-picture';
import type { HostSupervisor } from './host-supervisor';
import { type LaunchTimes, parseMarks } from './launch';
import type { MainWindow } from './main-window';
import { originOf } from './security';

export interface IpcOptions {
  readonly supervisor: HostSupervisor;
  readonly mainWindow: () => MainWindow | undefined;
  readonly allowedOrigins: readonly string[];
  /** Questions main asks in the window: the page's answers go to it. */
  readonly asker: WindowAsker;
  /** Where the app keeps its own files (the background picture). */
  readonly dataDir: string;
  /** The launch's milestones, for the log. */
  readonly launch: LaunchTimes;
  readonly log: Logger;
}

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\))$/i;
const ERRORS_PER_MINUTE = 30;

/** Window-level IPC. Only the app's own top frame is listened to. */
export function registerIpc(options: IpcOptions): void {
  const { log } = options;
  const fromApp = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
    const frame = event.senderFrame;
    const ok =
      frame !== null &&
      frame === event.sender.mainFrame &&
      options.allowedOrigins.includes(originOf(frame.url));
    if (!ok) log.warn('ignored IPC from an unexpected frame');
    return ok;
  };
  const isMain = (event: IpcMainEvent): MainWindow | undefined => {
    const main = options.mainWindow();
    return main !== undefined && main.window.webContents === event.sender ? main : undefined;
  };

  ipcMain.on(IPC.hostRequestPort, (event) => {
    if (!fromApp(event)) return;
    options.launch.mark('script');
    options.supervisor.attachWindow(event.sender);
  });

  // The database cannot be opened: what the person chose, done by the host (or here, for its folder).
  ipcMain.on(IPC.storageAct, (event, payload: unknown) => {
    if (!fromApp(event) || isMain(event) === undefined) return;
    const action = parseStorageAction(payload);
    if (action === null) return;
    if (action.type === 'folder') void shell.openPath(options.dataDir);
    else options.supervisor.actOnStorage(action);
  });

  ipcMain.on(IPC.windowReady, (event, payload: unknown) => {
    if (!fromApp(event)) return;
    const main = isMain(event);
    if (main === undefined) return;
    options.launch.page(parseMarks(payload));
    options.launch.mark('picture');
    main.markReady();
  });

  ipcMain.on(IPC.windowChrome, (event, payload: unknown) => {
    if (!fromApp(event)) return;
    const chrome = parseChrome(payload);
    if (chrome === undefined) {
      log.warn('invalid window chrome', { payload });
      return;
    }
    isMain(event)?.applyChrome(chrome);
  });

  // Full screen, asked by the page (F11, the palette); main tells the page when it changed.
  ipcMain.on(IPC.windowFullScreen, (event, payload: unknown) => {
    if (!fromApp(event) || typeof payload !== 'boolean') return;
    isMain(event)?.setFullScreen(payload);
  });

  // An answer to a question main asked in the window: only from the main window's page.
  ipcMain.on(IPC.windowAnswer, (event, payload: unknown) => {
    if (fromApp(event) && isMain(event) !== undefined) options.asker.answer(payload);
  });

  // The folder dialog (adding a project). Only the main window may ask, and only for a folder.
  ipcMain.handle(IPC.dialogPickFolder, async (event) => {
    if (!fromApp(event)) return null;
    const main = options.mainWindow();
    if (main === undefined || main.window.webContents !== event.sender) return null;
    const result = await dialog.showOpenDialog(main.window, {
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  // One's own background picture: only the main window may keep, read or forget it.
  const fromMain = (event: IpcMainInvokeEvent): boolean =>
    fromApp(event) && options.mainWindow()?.window.webContents === event.sender;
  ipcMain.handle(IPC.backdropKeep, async (event, bytes: unknown) => {
    if (!fromMain(event) || !looksLikeJpeg(bytes)) return null;
    return keepPicture(options.dataDir, bytes);
  });
  ipcMain.handle(IPC.backdropRead, async (event) =>
    fromMain(event) ? readPicture(options.dataDir) : null,
  );
  ipcMain.handle(IPC.backdropRemove, async (event) => {
    if (fromMain(event)) await removePicture(options.dataDir);
  });

  let windowStart = Date.now();
  let errorCount = 0;
  ipcMain.on(IPC.rendererError, (event, payload: unknown) => {
    if (!fromApp(event)) return;
    const now = Date.now();
    if (now - windowStart > 60_000) {
      windowStart = now;
      errorCount = 0;
    }
    if (++errorCount > ERRORS_PER_MINUTE) return;
    const report = parseError(payload);
    if (report !== undefined) log.error('renderer error', { ...report });
  });
}

function parseChrome(value: unknown): WindowChrome | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const colors = [v.overlayColor, v.symbolColor, v.backgroundColor];
  if (!colors.every((c) => typeof c === 'string' && COLOR.test(c))) return undefined;
  const height = v.overlayHeight;
  if (typeof height !== 'number' || !Number.isFinite(height) || height < 16 || height > 96) {
    return undefined;
  }
  return {
    overlayColor: v.overlayColor as string,
    symbolColor: v.symbolColor as string,
    backgroundColor: v.backgroundColor as string,
    overlayHeight: Math.round(height),
  };
}

function parseError(value: unknown): RendererErrorReport | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (v.kind !== 'error' && v.kind !== 'unhandledrejection' && v.kind !== 'render')
    return undefined;
  if (typeof v.message !== 'string') return undefined;
  return {
    kind: v.kind,
    message: v.message.slice(0, 2000),
    ...(typeof v.stack === 'string' ? { stack: v.stack.slice(0, 8000) } : {}),
  };
}
