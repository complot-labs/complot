import {
  type BrowserTab,
  type HistoryAction,
  normalizeAddress,
  type ProfileId,
  parseProfile,
  type SiteRuleKind,
  webOrigin,
} from '../../shared/browser';
import { RpcError } from '../../shared/rpc/errors';
import { defineDomain } from '../kernel/domain';
import type { SessionsEvent } from '../sessions/engine/service';
import { BrowserCore } from './core';
import { connectEngine } from './engine-link';
import { KeptAsks } from './kept-asks';
import { KeptTabs } from './kept-tabs';
import { Screens } from './screens';
import type {
  BrowserTabEvent,
  LapsedPage,
  PanelDevices,
  PanelPages,
  SignedInTest,
} from './service';
import { browserMigrations, SiteRules } from './sites';
import { browserStrings } from './strings';
import { grantTestHook, liveTurnHook, panelTestHook } from './test-hooks';
import { BrowserTools } from './toolset';
import { WatchPages } from './watch-pages';

/** Zoom steps a person moves through with in / out. */
const ZOOM_STEPS = [0.3, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const HISTORY: readonly HistoryAction[] = ['back', 'forward', 'reload', 'reloadHard', 'stop'];

/**
 * The browser domain: tabs as the interface sees them, take over and hand
 * back, site rules, and the `browser` toolset on the tool hub. The pages
 * themselves live in main (`src/main/browser/`); this domain drives them.
 */
export default defineDomain('browser', {
  migrations: browserMigrations,
  setup(ctx) {
    const sites = new SiteRules(ctx.db);
    const tabListeners = new Set<(event: BrowserTabEvent) => void>();
    // A watch's own page is one of the computer's pages on screen, never one of the agent's
    // pages here: the app's own listeners and the agent's tools do not see it.
    const watchTabs = new Set<string>();
    // An agent's tabs, kept across a quit as they change (`kept-tabs.ts`).
    const keptTabs = new KeptTabs({
      db: ctx.db,
      log: ctx.log,
      read: (tabIds) => core.call('kept', { tabIds }, 5000),
      front: (profile) => core.front(profile),
      open: (tabId) => core.engineTab(tabId) !== null,
      blocked: (profile, origin) => sites.rule(profile, origin) === 'deny',
      allowed: (profile, origin) => sites.rule(profile, origin) === 'allow',
    });
    const keptAsks = new KeptAsks(ctx.db);
    const lapsedListeners = new Set<(page: LapsedPage) => void>();
    let screens: Screens | undefined;
    const core = new BrowserCore({
      asks: {
        list: () => keptAsks.list(),
        add: (ask) => keptAsks.add(ask),
        remove: (tabId) => keptAsks.remove(tabId),
      },
      lapsedSettled: (page) => {
        for (const listener of [...lapsedListeners]) listener(page);
      },
      engine: connectEngine(),
      sites,
      log: ctx.log,
      kept: {
        toRestore: (open) => keptTabs.toRestore(open),
        started: () => keptTabs.start(),
      },
      holdChanged: (tabId, by) => screens?.held(tabId, by),
      screenFrame: (picture) => screens?.frame(picture),
      screenActed: ({ tabId, action }) => screens?.acted(tabId, action),
      emit: (event, payload) => {
        ctx.emit(event, payload);
        if (event === 'tabChanged' && (payload as BrowserTab).openedBy === 'watch') {
          watchTabs.add((payload as BrowserTab).id);
          return;
        }
        if (event === 'tabClosed' && watchTabs.delete((payload as { tabId: string }).tabId)) return;
        if (event === 'tabChanged') {
          const { id } = payload as BrowserTab;
          screens?.changed(id, core.engineTab(id));
        } else if (event === 'tabClosed') {
          screens?.changed((payload as { tabId: string }).tabId, null);
        }
        if (event === 'tabChanged') {
          const tab = payload as BrowserTab;
          keptTabs.observe(tab.id, tab.profile, tab);
        } else if (event === 'tabClosed') {
          const { tabId, profile } = payload as { tabId: string; profile: ProfileId };
          keptTabs.observe(tabId, profile, null);
        }
        if (tabListeners.size === 0) return;
        const change: BrowserTabEvent | null =
          event === 'tabChanged'
            ? {
                tabId: (payload as BrowserTab).id,
                profile: (payload as BrowserTab).profile,
                tab: payload as BrowserTab,
              }
            : event === 'tabClosed'
              ? { ...(payload as { tabId: string; profile: ProfileId }), tab: null }
              : null;
        if (change !== null) for (const listener of [...tabListeners]) listener(change);
      },
    });
    const watchPages = new WatchPages(core);
    ctx.provide('browser', {
      get available() {
        return core.available;
      },
      tabs: (profile) =>
        core
          .listSync()
          // A watch's own page is not one of the agent's pages.
          .filter((tab) => tab.profile === profile && tab.openedBy !== 'watch')
          .map((tab) => core.get(tab.id))
          .filter((tab): tab is BrowserTab => tab !== null),
      subscribe: (listener) => {
        tabListeners.add(listener);
        return () => tabListeners.delete(listener);
      },
      onLapsedPage: (listener) => {
        lapsedListeners.add(listener);
        return () => lapsedListeners.delete(listener);
      },
      lapsedPageOf: (threadId) => core.lapsedPageOf(threadId),
      passLapsedPages: (threadId) => core.passLapsedPages(threadId),
      close: async (tabId) => {
        if (!core.available) return;
        await core.call('close', { tabId }).catch(() => undefined);
      },
      closeProfile: async (profile, options) => {
        // Its tabs are not kept either: they never come back.
        keptTabs.forget(profile);
        if (!core.available) return;
        if (options.clear) {
          await core.call('clearProfile', { profile });
          return;
        }
        for (const tab of core.listSync()) {
          if (tab.profile === profile)
            await core.call('close', { tabId: tab.id }).catch(() => undefined);
        }
      },
      tab: (tabId) => core.get(tabId),
      openHeld: async (profile, url) => {
        const tab = await core.open(profile, url, 'person');
        return core.takeOver(tab.id, true);
      },
      handBack: (tabId) => {
        if (core.get(tabId) !== null) core.handBack(tabId, null);
      },
      fetchIn: (profile, url) => core.call('fetchIn', { profile, url }, 30_000),
      clearSite: async (profile, origins, domains) => {
        if (!core.available) return;
        await core.call('clearSite', { profile, origins, domains });
      },
      setSignedIn: (test) => {
        signedIn.add(test);
        return () => signedIn.delete(test);
      },
      setPanelPages: (pages) => {
        panelPages = pages;
        return () => {
          if (panelPages === pages) panelPages = null;
        };
      },
      setPanelDevices: (devices) => {
        panelDevices = devices;
        return () => {
          if (panelDevices === devices) panelDevices = null;
        };
      },
      allowSite: async (profile, origin) => {
        const site = webOrigin(origin);
        if (site === null) return;
        sites.set(profile, site, 'allow');
        ctx.emit('siteRulesChanged', { profile });
        if (core.available) await core.pushRules(profile);
      },
      // Called after the toolset below exists: only once an agent is stopped.
      forgetAllowed: (profile) => browserTools.forget(profile),
      allowSpend: (profile, threadId, origin) => browserTools.allowSpend(profile, threadId, origin),
      partOf: (call, what, tabId) => browserTools.partOf(call, what, tabId),
      cdp: (tabId, method, params) => core.call('cdp', { tabId, method, params, sessionId: null }),
      watchPages,
      get screens() {
        return screens;
      },
    });
    const strings = () => browserStrings[ctx.settings.get('general.language')];
    const signedIn = new Set<SignedInTest>();
    let panelPages: PanelPages | null = null;
    let panelDevices: PanelDevices | null = null;
    const browserTools = new BrowserTools({
      core,
      sites,
      log: ctx.log,
      strings,
      rulesChanged: (profile) => ctx.emit('siteRulesChanged', { profile }),
      signedIn: (profile, url) => [...signedIn].some((test) => test(profile, url)),
      panelPages: (threadId) => panelPages?.(threadId) ?? [],
      panelDevices: () => panelDevices,
    });
    screens = new Screens({
      core,
      log: ctx.log.child('screens'),
      pilot: (tabId) => browserTools.pilot(tabId),
    });
    const tools = ctx.service('tools');
    const sessions = ctx.service('sessions');
    const offToolset = tools.register(browserTools.definition());
    const offPanel = tools.register(browserTools.panelDefinition());

    // Code threads: the pages of the thread's own side panel. Looking goes through ahead of
    // time; acting is asked for by the coding tool's own access mode, so no card of the app's.
    const offContributor = sessions.addContributor(async (thread) => {
      if (!core.available || thread.scope.kind === 'agent') return null;
      if (!ctx.settings.get('browser.codeLook')) return null;
      const grant = await tools.grant({
        sessionKey: `thread:${thread.id}`,
        toolsets: ['panel'],
        label: thread.title,
        threadId: thread.id,
        options: { panel: { thread: thread.id } },
        requestApproval: null,
      });
      // Offered up front: a tool that keeps tools behind a lookup calls these directly.
      return { toolServers: grant.servers.map((server) => ({ ...server, preload: true })) };
    });
    const offSessions = sessions.subscribe((event: SessionsEvent) => {
      if (event.type === 'threadRemoved') tools.revoke(`thread:${event.threadId}`);
    });
    // A side panel call that will act on nothing (a phone's hover or drag) is not asked about: it
    // answers its own line.
    const offScreen =
      sessions.addRequestScreen?.((call) =>
        browserTools.screenPanel(call.threadId, call.tool, call.input),
      ) ?? (() => undefined);

    if (core.available) {
      void grantTestHook(tools, ctx.log);
      void liveTurnHook(sessions, ctx.log);
      void panelTestHook(sessions, ctx.log, {
        screen: (threadId, name, input) => browserTools.screenPanel(threadId, name, input),
        tools: () => browserTools.panelDefinition().tools,
      });
    }

    ctx.onShutdown(async () => {
      // The last change to an agent's tabs is written before the host goes.
      await keptTabs.stop();
      offContributor();
      offSessions();
      offScreen();
      offToolset();
      offPanel();
      core.stop();
    });

    const tabOf = (params: unknown): string => {
      const tabId = record(params).tabId;
      if (typeof tabId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(tabId)) {
        throw new RpcError('invalid_params', 'tabId must be a tab id');
      }
      return tabId;
    };
    const profileOf = (value: unknown): ProfileId => {
      const profile = parseProfile(value);
      if (profile === null)
        throw new RpcError('invalid_params', 'profile must be "person" or "agent:<id>"');
      return profile;
    };
    const addressOf = (value: unknown): string => {
      const url = typeof value === 'string' ? normalizeAddress(value) : null;
      if (url === null)
        throw new RpcError('browser.bad_address', 'Only http and https addresses open here');
      return url;
    };
    const known = (tabId: string): BrowserTab => {
      const tab = core.get(tabId);
      if (tab === null) throw new RpcError('browser.no_tab', `No tab ${tabId}`);
      return tab;
    };

    return {
      tabs: (params) => {
        const profile = record(params).profile ?? null;
        return core.list(profile === null ? null : profileOf(profile));
      },
      tab: async (params) => {
        const tabId = tabOf(params);
        // A tab kept from before a quit is known once the engine was first reached.
        await core.whenSynced();
        return core.get(tabId);
      },
      open: async (params) => {
        const p = record(params);
        const profile = profileOf(p.profile);
        const url = p.url === null || p.url === undefined ? null : addressOf(p.url);
        const tab = await core.open(profile, url, 'person');
        return core.get(tab.id) ?? known(tab.id);
      },
      close: async (params) => {
        await core.call('close', { tabId: tabOf(params) });
      },
      navigate: async (params) => {
        const tabId = tabOf(params);
        known(tabId);
        await core.call('navigate', { tabId, url: addressOf(record(params).url) });
      },
      go: async (params) => {
        const tabId = tabOf(params);
        const action = record(params).action;
        if (!HISTORY.includes(action as HistoryAction)) {
          throw new RpcError('invalid_params', `action must be one of ${HISTORY.join(', ')}`);
        }
        await core.call('go', { tabId, action: action as HistoryAction });
      },
      zoom: async (params) => {
        const tabId = tabOf(params);
        const level = record(params).level;
        const current = known(tabId).zoom;
        let factor = 1;
        if (level === 'in') factor = ZOOM_STEPS.find((step) => step > current + 0.001) ?? 3;
        else if (level === 'out')
          factor = [...ZOOM_STEPS].reverse().find((step) => step < current - 0.001) ?? 0.3;
        else if (level !== 'reset')
          throw new RpcError('invalid_params', 'level must be in, out or reset');
        return core.call('zoom', { tabId, factor });
      },
      find: async (params) => {
        const p = record(params);
        const tabId = tabOf(params);
        if (typeof p.text !== 'string' || p.text.length > 1000) {
          throw new RpcError('invalid_params', 'text must be a string');
        }
        await core.call('find', {
          tabId,
          text: p.text,
          forward: p.forward !== false,
          next: p.next === true,
        });
      },
      stopFind: async (params) => {
        await core.call('stopFind', { tabId: tabOf(params) });
      },
      devtools: async (params) => {
        await core.call('devtools', { tabId: tabOf(params) });
      },
      takeOver: (params) => core.takeOver(tabOf(params)),
      handBack: (params) => {
        const note = record(params).note ?? null;
        if (note !== null && (typeof note !== 'string' || note.length > 2000)) {
          throw new RpcError('invalid_params', 'note must be a short string or null');
        }
        return core.handBack(tabOf(params), note);
      },
      dismissRequest: (params) => core.dismissRequest(tabOf(params)),
      siteRules: (params) => sites.list(profileOf(record(params).profile)),
      setSiteRule: async (params) => {
        const p = record(params);
        const profile = profileOf(p.profile);
        const origin = typeof p.origin === 'string' ? webOrigin(p.origin) : null;
        if (origin === null || origin !== p.origin) {
          throw new RpcError(
            'invalid_params',
            'origin must be a web origin like https://example.com',
          );
        }
        const rule = p.rule ?? null;
        if (rule !== null && rule !== 'allow' && rule !== 'deny') {
          throw new RpcError('invalid_params', 'rule must be allow, deny or null');
        }
        sites.set(profile, origin, rule as SiteRuleKind | null);
        ctx.emit('siteRulesChanged', { profile });
        if (core.available) await core.pushRules(profile);
        return sites.list(profile);
      },
      memory: () => (core.available ? core.call('metrics', undefined) : Promise.resolve([])),
      clearProfile: async (params) => {
        const profile = profileOf(record(params).profile);
        if (!profile.startsWith('agent:')) {
          throw new RpcError('invalid_params', "Only an agent's browsing data can be cleared");
        }
        if (core.available) await core.call('clearProfile', { profile });
      },
    };
  },
});

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RpcError('invalid_params', 'Expected an object');
  }
  return value as Record<string, unknown>;
}
