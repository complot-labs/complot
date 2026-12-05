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
import { IPC, type VoiceShortcutStatus } from '../../shared/bridge';
import type { SettingKey } from '../../shared/settings';
import { GLOBAL_TOGGLE_ACCELERATOR } from '../../shared/voice';
import { voicePaths } from '../../voice/paths';
import { originOf } from '../security';
import type { SettingsMirror } from '../settings-mirror';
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

  let status: VoiceShortcutStatus = 'off';
  const broadcast = (): void => {
    const contents = options.window()?.webContents;
    if (contents !== undefined && !contents.isDestroyed()) contents.send(IPC.voiceShortcut, status);
  };
  const applyShortcut = (): void => {
    const wanted = settings.get('voice.enabled') && settings.get('voice.globalShortcut');
    if (wanted && status !== 'registered') {
      const ok = globalShortcut.register(GLOBAL_TOGGLE_ACCELERATOR, () => {
        options.show();
        options.window()?.webContents.send(IPC.voiceToggle);
      });
      status = ok ? 'registered' : 'taken';
      if (!ok) log.warn('the dictation shortcut is held by another program');
    } else if (!wanted && status !== 'off') {
      if (status === 'registered') globalShortcut.unregister(GLOBAL_TOGGLE_ACCELERATOR);
      status = 'off';
    }
    broadcast();
  };
  applyShortcut();

  const offSettings = settings.onChange((key) => {
    if (key === 'voice.enabled' || key === 'voice.globalShortcut') applyShortcut();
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
    if (fromApp(event)) event.sender.send(IPC.voiceShortcut, status);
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
      ipcMain.off(IPC.voiceRequestPort, onRequestPort);
      ipcMain.off(IPC.voiceReset, onReset);
      ipcMain.off(IPC.voiceShortcut, onShortcut);
      ipcMain.off(IPC.voiceOpen, onOpen);
      if (status === 'registered') globalShortcut.unregister(GLOBAL_TOGGLE_ACCELERATOR);
      await supervisor.stop();
    },
  };
}
