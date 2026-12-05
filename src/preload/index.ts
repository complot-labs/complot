import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  BROWSER_PORT_MESSAGE,
  type Bridge,
  HOST_PORT_MESSAGE,
  IPC,
  type RendererErrorReport,
  type WindowChrome,
  type WindowVisibility,
} from '../shared/bridge';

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

const bridge: Bridge = {
  host: {
    requestPort: () => ipcRenderer.send(IPC.hostRequestPort),
    onDown: (listener) => listen(IPC.hostDown, () => true)(() => listener()),
  },
  window: {
    ready: () => ipcRenderer.send(IPC.windowReady),
    setChrome: (chrome: WindowChrome) => ipcRenderer.send(IPC.windowChrome, chrome),
    onVisibility: listen<WindowVisibility>(IPC.windowVisibility, (value) =>
      value === 'visible' || value === 'hidden' ? value : undefined,
    ),
  },
  log: {
    reportError: (report: RendererErrorReport) => ipcRenderer.send(IPC.rendererError, report),
  },
  browser: {
    requestPort: () => ipcRenderer.send(IPC.browserRequestPort),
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
};

contextBridge.exposeInMainWorld('complot', bridge);
