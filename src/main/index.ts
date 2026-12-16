import { join } from 'node:path';
import { app, Menu, nativeTheme, session } from 'electron';
import appIcon from '../../resources/icon.ico?asset';
import trayOnDark from '../../resources/tray-on-dark.ico?asset';
import trayOnDarkAttention from '../../resources/tray-on-dark-attention.ico?asset';
import trayOnLight from '../../resources/tray-on-light.ico?asset';
import trayOnLightAttention from '../../resources/tray-on-light-attention.ico?asset';
import { createFileLogger } from '../node/log';
import { IPC } from '../shared/bridge';
import { FULL_SCREEN_BINDING, FULL_SCREEN_SHORTCUT } from '../shared/shortcuts';
import { createWindowAsker } from './ask';
import { startBrowser } from './browser';
import { HostSupervisor } from './host-supervisor';
import { registerIpc } from './ipc';
import { MainWindow, prepareTestScale } from './main-window';
import { serveMedia } from './media';
import { startMainNotify } from './notify';
import { APP_ID, configurePaths, resolveDataDir } from './paths';
import { startPower } from './power';
import { createQuitFlow } from './quit';
import {
  APP_ORIGIN,
  hardenSession,
  hardenWebContents,
  originOf,
  registerAppScheme,
  serveRenderer,
} from './security';
import { SettingsMirror } from './settings-mirror';
import { mainStrings } from './strings';
import { createTray } from './tray';
import { startUpdater } from './updates';
import { prepareVoice, startVoice } from './voice';
import { WindowStateFile } from './window-state';

// Everything here runs before `ready`, in this order: paths first, so nothing
// (not even the single-instance lock) touches a default folder.
const dataDir = resolveDataDir();
configurePaths(dataDir);
registerAppScheme();
app.enableSandbox();
prepareVoice();
prepareTestScale();

if (app.requestSingleInstanceLock()) {
  void start();
} else {
  app.exit(0);
}

async function start(): Promise<void> {
  const log = createFileLogger({
    dir: join(dataDir, 'logs'),
    name: 'main',
    process: 'main',
    minLevel: process.env.COMPLOT_LOG_LEVEL === 'debug' ? 'debug' : 'info',
  });
  process.on('uncaughtException', (error) => log.error('uncaught exception', { error }));
  process.on('unhandledRejection', (reason) => log.error('unhandled rejection', { reason }));
  log.info('starting', {
    version: app.getVersion(),
    electron: process.versions.electron,
    packaged: app.isPackaged,
    // Since the process began: what loading the main bundle took.
    ms: Math.round(performance.now()),
  });

  app.setAppUserModelId(APP_ID);
  await app.whenReady();
  log.info('electron ready', { ms: Math.round(performance.now()) });
  Menu.setApplicationMenu(null);

  const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
  const devOrigin = devUrl === undefined ? undefined : originOf(devUrl);
  const allowedOrigins = devOrigin === undefined ? [APP_ORIGIN] : [APP_ORIGIN, devOrigin];
  serveRenderer(join(import.meta.dirname, '../renderer'), log.child('protocol'));
  hardenSession(session.defaultSession, devOrigin, log.child('security'));
  hardenWebContents(allowedOrigins, log.child('security'));

  const supervisor = new HostSupervisor({
    dataDir,
    log: log.child('host'),
    allowTestHooks: !app.isPackaged,
  });
  supervisor.start();
  serveMedia({ client: supervisor.client, log: log.child('media'), origins: allowedOrigins });
  const settings = new SettingsMirror(supervisor.client, log.child('settings'));
  const strings = () => mainStrings[settings.get('general.language')];

  let mainWindow: MainWindow | undefined;
  // What main has to ask is asked in the window's own dialog while there is a page to ask in.
  const asker = createWindowAsker({
    log: log.child('ask'),
    target: () => {
      const main = mainWindow;
      if (main === undefined || main.window.isDestroyed()) return undefined;
      const contents = main.window.webContents;
      return {
        ready: () => !contents.isDestroyed() && !contents.isCrashed() && !contents.isLoading(),
        show: () => main.show(),
        send: (id, question) =>
          contents.send(
            IPC.windowAsk,
            question === null ? { id, withdrawn: true } : { id, ...question },
          ),
        onGone: (listener) => {
          contents.once('render-process-gone', listener);
          contents.once('destroyed', listener);
          contents.once('did-start-loading', listener);
          return () => {
            contents.removeListener('render-process-gone', listener);
            contents.removeListener('destroyed', listener);
            contents.removeListener('did-start-loading', listener);
          };
        },
      };
    },
  });

  const quit = createQuitFlow({
    supervisor,
    log: log.child('quit'),
    window: () => mainWindow?.window,
    labels: () => {
      const s = strings();
      return {
        title: s.quitTitle,
        busy: s.quitBusy,
        detail: s.quitDetail,
        confirm: s.quitConfirm,
        cancel: s.quitCancel,
      };
    },
    ask: (count) => {
      const s = strings();
      return asker.ask({
        title: s.quitTitle,
        body: s.quitBody(count),
        confirm: s.quitConfirm,
        cancel: s.quitCancel,
      });
    },
  });

  registerIpc({
    supervisor,
    mainWindow: () => mainWindow,
    allowedOrigins,
    asker,
    dataDir,
    log: log.child('ipc'),
  });
  const browser = startBrowser({
    dataDir,
    log: log.child('browser'),
    supervisor,
    window: () => mainWindow?.window,
    allowedOrigins,
    sleepAfterMinutes: () => settings.get('browser.sleepAfterMinutes'),
  });
  // Pages and their hidden windows go before the app does.
  app.on('before-quit', () => {
    if (quit.quitting) browser.stop();
  });

  nativeTheme.themeSource = settings.get('appearance.theme');
  mainWindow = new MainWindow({
    url: devUrl ?? `${APP_ORIGIN}/index.html`,
    preload: join(import.meta.dirname, '../preload/index.cjs'),
    icon: appIcon,
    state: new WindowStateFile(dataDir),
    log: log.child('window'),
    mayClose: () => quit.quitting,
    fullScreenBinding: () =>
      settings.get('shortcuts.bindings')[FULL_SCREEN_SHORTCUT] ?? FULL_SCREEN_BINDING,
  });
  mainWindow.window.on('session-end', () => void quit.force());

  // The speech process starts only when a window asks for it.
  const voice = startVoice({
    dataDir,
    log: log.child('voice'),
    settings,
    allowedOrigins,
    window: () => mainWindow?.window,
    show: () => mainWindow?.show(),
  });
  app.on('before-quit', () => {
    if (quit.quitting) void voice.stop();
  });

  const tray = createTray({
    icon: appIcon,
    icons: {
      onDark: trayOnDark,
      onLight: trayOnLight,
      onDarkAttention: trayOnDarkAttention,
      onLightAttention: trayOnLightAttention,
    },
    labels: () => ({ open: strings().trayOpen, quit: strings().trayQuit }),
    onOpen: () => mainWindow?.show(),
    onQuit: () => void quit.request({ inWindow: true }),
    testHook: !app.isPackaged,
  });

  // Desktop notifications, the taskbar badge and the tray's view of what is going on.
  startMainNotify({
    client: supervisor.client,
    window: () => mainWindow?.window,
    show: () => mainWindow?.show(),
    tray,
    icon: appIcon,
    settings,
    log: log.child('notify'),
    record: !app.isPackaged && process.env.COMPLOT_TEST_NOTIFY === 'record',
  });

  // The system's sleep and wake, so watches neither look while it sleeps nor late after it.
  startPower({
    client: supervisor.client,
    log: log.child('power'),
    test: !app.isPackaged && process.env.COMPLOT_TEST_POWER === '1',
  });

  // Only when the build has an update feed: otherwise nothing runs and no update control exists.
  const updater = startUpdater({
    client: supervisor.client,
    dataDir,
    version: app.getVersion(),
    packaged: app.isPackaged,
    language: () => settings.get('general.language'),
    window: () => mainWindow?.window,
    log: log.child('updates'),
    quit: (then) => quit.force(then),
    ask: (question) => asker.ask(question),
  });
  app.on('before-quit', () => {
    if (quit.quitting) updater?.stop();
  });

  settings.onChange((key) => {
    if (key === 'general.language') tray.refresh();
    if (key === 'appearance.theme') nativeTheme.themeSource = settings.get('appearance.theme');
  });

  app.on('second-instance', () => mainWindow?.show());
  // The app lives in the tray; only the quit flow ends it.
  app.on('window-all-closed', () => undefined);
}
