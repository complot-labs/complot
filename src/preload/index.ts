import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  BROWSER_PORT_MESSAGE,
  type Bridge,
  HOST_PORT_MESSAGE,
  IPC,
  type RendererErrorReport,
  VOICE_PORT_MESSAGE,
  type VoiceShortcutStatus,
  type WindowAnswer,
  type WindowAsk,
  type WindowChrome,
  type WindowVisibility,
} from '../shared/bridge';
import type { StorageAction, StorageFault } from '../shared/storage';

/**
 * The minimal bridge. MessagePorts cannot cross `contextBridge`, so the port to
 * the host is handed to the page with `window.postMessage`; the page checks
 * that the message came from its own window.
 */
ipcRenderer.on(IPC.hostPort, (event) => {
  window.postMessage({ type: HOST_PORT_MESSAGE }, window.location.origin, [...event.ports]);
});

ipcRenderer.on(IPC.browserPort, (event) => {
  window.postMessage({ type: BROWSER_PORT_MESSAGE }, window.location.origin, [...event.ports]);
});

ipcRenderer.on(IPC.voicePort, (event) => {
  window.postMessage({ type: VOICE_PORT_MESSAGE }, window.location.origin, [...event.ports]);
});

function listen<T>(channel: string, accept: (value: unknown) => T | undefined) {
  return (listener: (value: T) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      const accepted = accept(value);
      if (accepted !== undefined) listener(accepted);
    };
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  };
}

/** A question from main, or the taking back of one: nothing else is passed on. */
function parseAsk(value: unknown): WindowAsk | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'number') return undefined;
  if (v.withdrawn === true) return { id: v.id, withdrawn: true };
  const words = [v.title, v.body, v.confirm, v.cancel];
  if (!words.every((word) => typeof word === 'string')) return undefined;
  const [title, body, confirm, cancel] = words as string[];
  return {
    id: v.id,
    title: title ?? '',
    body: body ?? '',
    confirm: confirm ?? '',
    cancel: cancel ?? '',
  };
}

const bridge: Bridge = {
  host: {
    requestPort: () => ipcRenderer.send(IPC.hostRequestPort),
    onDown: (listener) => listen(IPC.hostDown, () => true)(() => listener()),
  },
  window: {
    ready: (marks) => ipcRenderer.send(IPC.windowReady, marks),
    setChrome: (chrome: WindowChrome) => ipcRenderer.send(IPC.windowChrome, chrome),
    onVisibility: listen<WindowVisibility>(IPC.windowVisibility, (value) =>
      value === 'visible' || value === 'hidden' ? value : undefined,
    ),
    onAsk: listen<WindowAsk>(IPC.windowAsk, parseAsk),
    setFullScreen: (on: boolean) => ipcRenderer.send(IPC.windowFullScreen, on === true),
    onFullScreen: listen<boolean>(IPC.windowFullScreenChanged, (value) =>
      typeof value === 'boolean' ? value : undefined,
    ),
    answer: (id: number, answer: WindowAnswer) => {
      if (answer === 'shown' || answer === 'yes' || answer === 'no') {
        ipcRenderer.send(IPC.windowAnswer, { id, answer });
      }
    },
  },
  storage: {
    onFault: listen<StorageFault | null>(IPC.storageFault, (value) =>
      value === null || (typeof value === 'object' && 'kind' in value)
        ? (value as StorageFault | null)
        : undefined,
    ),
    act: (action: StorageAction) => ipcRenderer.send(IPC.storageAct, action),
  },
  log: {
    reportError: (report: RendererErrorReport) => ipcRenderer.send(IPC.rendererError, report),
  },
  browser: {
    requestPort: () => ipcRenderer.send(IPC.browserRequestPort),
  },
  voice: {
    requestPort: () => ipcRenderer.send(IPC.voiceRequestPort),
    onDown: listen(IPC.voiceDown, (value) =>
      typeof value === 'object' && value !== null && 'crashed' in value
        ? { crashed: value.crashed === true }
        : undefined,
    ),
    reset: () => ipcRenderer.send(IPC.voiceReset),
    onToggle: (listener) => listen(IPC.voiceToggle, () => true)(() => listener()),
    queryShortcut: () => ipcRenderer.send(IPC.voiceShortcut),
    onShortcut: listen<VoiceShortcutStatus>(IPC.voiceShortcut, (value) =>
      value === 'off' || value === 'registered' || value === 'taken' ? value : undefined,
    ),
    open: (target) => {
      if (target === 'models' || target === 'privacy') ipcRenderer.send(IPC.voiceOpen, target);
    },
  },
  files: {
    pathOf: (file: File) => {
      try {
        const path = webUtils.getPathForFile(file);
        return path === '' ? null : path;
      } catch {
        return null;
      }
    },
    pickFolder: async () => {
      const path: unknown = await ipcRenderer.invoke(IPC.dialogPickFolder);
      return typeof path === 'string' && path !== '' ? path : null;
    },
  },
  backdrop: {
    keep: async (jpeg: Uint8Array) => {
      const stamp: unknown = await ipcRenderer.invoke(IPC.backdropKeep, jpeg);
      return typeof stamp === 'string' && /^[a-z0-9]{1,24}$/.test(stamp) ? stamp : null;
    },
    read: async () => {
      const bytes: unknown = await ipcRenderer.invoke(IPC.backdropRead);
      return bytes instanceof Uint8Array ? bytes : null;
    },
    remove: async () => {
      await ipcRenderer.invoke(IPC.backdropRemove);
    },
  },
};

contextBridge.exposeInMainWorld('complot', bridge);
