import { type BrowserWindow, ipcMain, MessageChannelMain } from 'electron';
import type { Logger } from '../../node/log';
import { fromMainPort } from '../../node/port-transport';
import { IPC } from '../../shared/bridge';
import {
  type BrowserEngineContract,
  type HistoryAction,
  type KeptTab,
  type PreviewAction,
  parseProfile,
} from '../../shared/browser';
import type { BrowserHostMessage } from '../../shared/host-control';
import { POCKET_SCREEN } from '../../shared/pocket';
import type { MethodHandler } from '../../shared/rpc/server';
import { RpcServer } from '../../shared/rpc/server';
import type { HostSupervisor } from '../host-supervisor';
import { originOf } from '../security';
import { BrowserEngine } from './engine';
import { PhoneCasts } from './phone-casts';
import { Previews } from './previews';
import { ViewsPort } from './views-port';

export interface BrowserOptions {
  readonly dataDir: string;
  readonly log: Logger;
  readonly supervisor: HostSupervisor;
  readonly window: () => BrowserWindow | undefined;
  readonly allowedOrigins: readonly string[];
  readonly sleepAfterMinutes: () => number;
}

type Methods = BrowserEngineContract['engine']['methods'];

/**
 * Starts the browser in main: the engine, its RPC server for the host (a
 * port handed to every host process), and the views port for windows.
 */
export function startBrowser(options: BrowserOptions): { stop(): void } {
  const { log } = options;
  const server = new RpcServer({
    resolve: (method) => handlers.get(method),
    onInternalError: (error, method) => log.warn('engine call failed', { method, error }),
  });
  const engine = new BrowserEngine({
    dataDir: options.dataDir,
    log: log.child('engine'),
    window: options.window,
    sleepAfterMinutes: options.sleepAfterMinutes,
    emit: (event, payload) => server.publish(`engine.${event}`, payload),
  });
  const previews = new Previews(engine, log.child('previews'));
  const casts = new PhoneCasts({
    perSecond: POCKET_SCREEN.perSecond,
    follow: (id, tabId, width, onFrame) => {
      const profile = engine.tab(tabId).profile;
      previews.start(
        `phone-${id}`,
        (message) => {
          if (message.type === 'frame' && message.tabId === tabId) {
            onFrame(message.data, message.viewportWidth, message.viewportHeight);
          }
        },
        profile,
        tabId,
        width,
        // As tall as the page needs at that width.
        4096,
      );
    },
    unfollow: (id) => previews.stop(`phone-${id}`),
    still: (tabId, width) => previews.still(tabId, width),
    send: (lookId, picture) => server.publish('engine.screenFrame', { lookId, ...picture }),
  });
  previews.onAct((tabId, action) => {
    if (casts.watches(tabId)) server.publish('engine.screenActed', { tabId, action });
  });
  const handlers = engineHandlers(engine, casts);

  // The host's browser domain asks for its port once it is set up (and again after a restart).
  const offSpawn = options.supervisor.onSpawn((child) => {
    child.on('message', (message: unknown) => {
      if ((message as { type?: unknown } | null)?.type !== 'browser-engine-request') return;
      // Whatever a host before this one looked at or held for a phone is over.
      casts.stopAll();
      engine.releaseRemote();
      const { port1, port2 } = new MessageChannelMain();
      child.postMessage({ type: 'browser-engine' } satisfies BrowserHostMessage, [port1]);
      server.accept(fromMainPort(port2), { id: 'browser-engine', kind: 'host' });
    });
  });

  const ports = new Set<ViewsPort>();
  const onRequest = (event: Electron.IpcMainEvent): void => {
    const frame = event.senderFrame;
    if (
      frame === null ||
      frame !== event.sender.mainFrame ||
      !options.allowedOrigins.includes(originOf(frame.url))
    ) {
      log.warn('ignored a views port request from an unexpected frame');
      return;
    }
    const { port1, port2 } = new MessageChannelMain();
    const app = event.sender;
    const views = new ViewsPort(port2, engine, previews, log.child('views'), {
      layerUrl: new URL('layer.html', frame.url).toString(),
      focus: () => {
        if (!app.isDestroyed()) app.focus();
      },
    });
    ports.add(views);
    event.sender.once('destroyed', () => {
      views.close();
      ports.delete(views);
    });
    event.sender.postMessage(IPC.browserPort, null, [port1]);
  };
  ipcMain.on(IPC.browserRequestPort, onRequest);

  return {
    stop: () => {
      ipcMain.off(IPC.browserRequestPort, onRequest);
      offSpawn();
      for (const views of ports) views.close();
      casts.stopAll();
      engine.stop();
      server.closeAll();
    },
  };
}

function engineHandlers(engine: BrowserEngine, casts: PhoneCasts): Map<string, MethodHandler> {
  const lookId = (params: unknown): string => {
    const value = (params as { lookId?: unknown } | null)?.lookId;
    if (typeof value !== 'string' || value.length > 64) throw new Error('lookId is required');
    return value;
  };
  const tabId = (params: unknown): string => {
    const value = (params as { tabId?: unknown } | null)?.tabId;
    if (typeof value !== 'string' || value.length > 64) throw new Error('tabId is required');
    return value;
  };
  const p = (params: unknown): Record<string, unknown> => {
    if (typeof params !== 'object' || params === null) throw new Error('Expected an object');
    return params as Record<string, unknown>;
  };
  const table: { readonly [M in keyof Methods]: MethodHandler } = {
    tabs: () => engine.tabs(),
    open: (params) => {
      const q = p(params);
      const profile = parseProfile(q.profile);
      if (profile === null) throw new Error('Invalid profile');
      const url = typeof q.url === 'string' ? q.url : null;
      const openedBy =
        q.openedBy === 'agent' ? 'agent' : q.openedBy === 'watch' ? 'watch' : 'person';
      const openerId = typeof q.openerId === 'string' ? q.openerId : null;
      return engine.open(profile, url, openedBy, openerId);
    },
    close: (params) => engine.close(tabId(params)),
    navigate: (params) => engine.navigate(tabId(params), String(p(params).url)),
    go: (params) => engine.go(tabId(params), p(params).action as HistoryAction),
    zoom: (params) => engine.zoom(tabId(params), Number(p(params).factor)),
    find: (params) => {
      const q = p(params);
      engine.tab(tabId(params)).find(String(q.text), q.forward !== false, q.next === true);
    },
    stopFind: (params) => engine.tab(tabId(params)).stopFind(),
    devtools: (params) => engine.devtools(tabId(params)),
    wake: (params) => engine.wake(tabId(params)),
    kept: (params) => {
      const ids = p(params).tabIds;
      if (!Array.isArray(ids)) throw new Error('tabIds is required');
      return engine.kept(ids.filter((id): id is string => typeof id === 'string').slice(0, 500));
    },
    restore: (params) => {
      const tabs = p(params).tabs;
      if (!Array.isArray(tabs)) throw new Error('tabs is required');
      return engine.restore(
        tabs.filter((tab): tab is KeptTab => typeof tab === 'object' && tab !== null).slice(0, 500),
      );
    },
    cdp: (params) => {
      const q = p(params);
      if (typeof q.method !== 'string') throw new Error('method is required');
      const args =
        typeof q.params === 'object' && q.params !== null
          ? (q.params as Record<string, unknown>)
          : null;
      const sessionId = typeof q.sessionId === 'string' ? q.sessionId : null;
      return engine.cdp(tabId(params), q.method, args, sessionId);
    },
    drive: (params) => engine.drive(tabId(params), p(params).active === true),
    action: (params) => engine.action(tabId(params), p(params).action as PreviewAction),
    metrics: () => engine.metrics(),
    clearProfile: async (params) => {
      const profile = parseProfile(p(params).profile);
      if (profile === null || !profile.startsWith('agent:')) {
        throw new Error('Only an agent profile can be cleared');
      }
      for (const tab of engine.tabs()) if (tab.profile === profile) engine.close(tab.id);
      const ses = engine.profiles.session(profile);
      await ses.clearStorageData();
      await ses.clearCache();
    },
    clearSite: async (params) => {
      const q = p(params);
      const profile = parseProfile(q.profile);
      if (profile === null || !profile.startsWith('agent:')) {
        throw new Error('Only an agent profile can be cleared');
      }
      const texts = (value: unknown): string[] =>
        Array.isArray(value)
          ? value.filter((item): item is string => typeof item === 'string').slice(0, 20)
          : [];
      const domains = texts(q.domains).filter((d) => /^[a-z0-9.-]{1,253}$/i.test(d));
      return { cookies: await engine.profiles.clearSite(profile, texts(q.origins), domains) };
    },
    fetchIn: (params) => {
      const q = p(params);
      const profile = parseProfile(q.profile);
      if (profile === null || !profile.startsWith('agent:')) {
        throw new Error('Only an agent profile is read');
      }
      if (typeof q.url !== 'string' || q.url.length > 4096) throw new Error('url is required');
      return engine.profiles.fetchIn(profile, q.url);
    },
    screenLook: (params) => {
      const id = tabId(params);
      const { profile } = engine.tab(id);
      if (!profile.startsWith('agent:')) throw new Error("Only an agent's page is shown");
      const width = Number(p(params).width);
      if (!(width >= POCKET_SCREEN.minWidth && width <= POCKET_SCREEN.maxWidth)) {
        throw new Error('width is out of its bounds');
      }
      casts.start(lookId(params), id, Math.round(width));
    },
    screenReady: (params) => casts.ready(lookId(params)),
    screenLeave: (params) => casts.stop(lookId(params)),
    screenHold: (params) => {
      const tab = engine.tab(tabId(params));
      if (!tab.profile.startsWith('agent:')) throw new Error("Only an agent's page is held");
      tab.setRemote(p(params).on === true);
    },
    rules: (params) => {
      const q = p(params);
      const profile = parseProfile(q.profile);
      if (profile === null) throw new Error('Invalid profile');
      const list = (value: unknown) =>
        Array.isArray(value)
          ? value.filter((item): item is string => typeof item === 'string')
          : [];
      engine.profiles.setRules(profile, list(q.allowOrigins), list(q.denyOrigins));
    },
  };
  return new Map(Object.entries(table).map(([name, handler]) => [`engine.${name}`, handler]));
}
