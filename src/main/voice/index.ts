import { mkdirSync } from 'node:fs';
import {
  app,
  type BrowserWindow,
  globalShortcut,
  type IpcMainEvent,
  ipcMain,
  shell,
} from 'electron';
import type { Logger } from '../../node/log';
import { IPC } from '../../shared/bridge';
import type { SettingKey } from '../../shared/settings';
import { voicePaths } from '../../voice/paths';
import { originOf } from '../security';
import type { SettingsMirror } from '../settings-mirror';
import { acceleratorFor, GlobalShortcut } from './shortcut';
import { engineLibrary, SpeechSupervisor } from './supervisor';

/**
 * Main's part in voice dictation: broker ports to the speech process, the
 * optional system-wide shortcut, and two OS pages. Audio never passes here.
 */

/**
 * Test hook, before `ready` (never in a packaged build): a WAV file stands in
 * for the microphone, so tests never record the room.
 */
export function prepareVoice(): void {
  const file = process.env.COMPLOT_TEST_FAKE_MIC;
  if (app.isPackaged || file === undefined || file === '') return;
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', `${file}%noloop`);
}

export interface VoiceOptions {
  readonly dataDir: string;
  readonly log: Logger;
  readonly settings: SettingsMirror;
  readonly allowedOrigins: readonly string[];
  readonly window: () => BrowserWindow | undefined;
  /** Shows and focuses the main window. */
  readonly show: () => void;
}

const SETTINGS_THAT_RESTART: readonly SettingKey[] = ['voice.gpu'];

export function startVoice(options: VoiceOptions): { stop(): Promise<void> } {
  const { log, settings } = options;
  const supervisor = new SpeechSupervisor({
    dataDir: options.dataDir,
    log: log.child('speech'),
    allowTestHooks: !app.isPackaged,
    engineLibrary: engineLibrary(import.meta.dirname),
    gpuOff: () => settings.get('voice.gpu') === 'off',
  });

  const fromApp = (event: IpcMainEvent): boolean => {
    const frame = event.senderFrame;
    const ok =
      frame !== null &&
      frame === event.sender.mainFrame &&
      options.allowedOrigins.includes(originOf(frame.url));
    if (!ok) log.warn('ignored voice IPC from an unexpected frame');
    return ok;
  };

  // ------------------------------------------------- system-wide shortcut

  const shortcut = new GlobalShortcut({
    keys: globalShortcut,
    accelerator: acceleratorFor(settings.get('voice.globalKeys')),
    run: () => {
      options.show();
      options.window()?.webContents.send(IPC.voiceToggle);
    },
    onStatus: (status) => {
      if (status === 'taken') log.warn('the dictation shortcut is held by another program');
      const contents = options.window()?.webContents;
      if (contents !== undefined && !contents.isDestroyed()) {
        contents.send(IPC.voiceShortcut, status);
      }
    },
  });
  const wanted = (): boolean =>
    settings.get('voice.enabled') && settings.get('voice.globalShortcut');
  shortcut.apply(wanted());
  // Another program held the chord: coming back to Complot asks for it again.
  const onFocus = (): void => shortcut.retry();
  app.on('browser-window-focus', onFocus);

  const offSettings = settings.onChange((key) => {
    if (key === 'voice.enabled' || key === 'voice.globalShortcut') shortcut.apply(wanted());
    // Other keys: the old ones are let go and the new ones taken at once, the switch untouched.
    if (key === 'voice.globalKeys') {
      shortcut.rebind(acceleratorFor(settings.get('voice.globalKeys')));
    }
    if (SETTINGS_THAT_RESTART.includes(key)) supervisor.drain();
  });

  // ------------------------------------------------------------------ IPC

  const onRequestPort = (event: IpcMainEvent): void => {
    if (fromApp(event)) supervisor.requestPort(event.sender);
  };
  const onReset = (event: IpcMainEvent): void => {
    if (fromApp(event)) supervisor.reset();
  };
  const onShortcut = (event: IpcMainEvent): void => {
    if (!fromApp(event)) return;
    shortcut.retry();
    event.sender.send(IPC.voiceShortcut, shortcut.status);
  };
  const onOpen = (event: IpcMainEvent, target: unknown): void => {
    if (!fromApp(event)) return;
    if (target === 'models') {
      // The path is main's own; nothing from the page reaches the shell.
      const folder = voicePaths(options.dataDir).models;
      mkdirSync(folder, { recursive: true });
      void shell.openPath(folder);
    } else if (target === 'privacy') {
      void shell.openExternal('ms-settings:privacy-microphone');
    }
  };
  ipcMain.on(IPC.voiceRequestPort, onRequestPort);
  ipcMain.on(IPC.voiceReset, onReset);
  ipcMain.on(IPC.voiceShortcut, onShortcut);
  ipcMain.on(IPC.voiceOpen, onOpen);

  return {
    stop: async () => {
      offSettings();
      app.off('browser-window-focus', onFocus);
      ipcMain.off(IPC.voiceRequestPort, onRequestPort);
      ipcMain.off(IPC.voiceReset, onReset);
      ipcMain.off(IPC.voiceShortcut, onShortcut);
      ipcMain.off(IPC.voiceOpen, onOpen);
      shortcut.dispose();
      await supervisor.stop();
    },
  };
}
