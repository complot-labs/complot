/**
 * After a quit the agent knows its browser: its tools list the kept pages as its open tabs, the
 * page in front as the current one, and going to an address it already has open goes on in that
 * page (asleep, it loads as it wakes) rather than opening a second copy.
 */
import { describe, expect, it, vi } from 'vitest';
import type { EngineTab } from '../../shared/browser';
import type { BrowserCore } from './core';
import type { SiteRules } from './sites';
import { BrowserTools, parseBrowserOptions } from './toolset';

function tabOf(state: Partial<EngineTab> & { id: string }): EngineTab {
  return {
    profile: 'agent:scout',
    url: 'https://news.example/',
    title: 'News',
    favicon: null,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    zoom: 1,
    crashed: false,
    asleep: true,
    error: null,
    find: null,
    openerId: null,
    openedBy: 'agent',
    createdAt: 0,
    ...state,
  };
}

function toolsOver(tabs: EngineTab[], front: string | null) {
  const calls: { method: string; params: unknown }[] = [];
  const find = (id: string) => tabs.find((tab) => tab.id === id) ?? null;
  const core = {
    available: true,
    onTab: () => () => undefined,
    onCdp: () => () => undefined,
    onDetached: () => () => undefined,
    listSync: () => tabs,
    engineTab: find,
    get: (id: string) => {
      const tab = find(id);
      return tab === null ? null : { ...tab, held: false, request: null, agent: null };
    },
    front: () => front,
    held: () => false,
    agentActing: () => undefined,
    agentDone: () => undefined,
    open: vi.fn(async () => {
      throw new Error('a second copy was opened');
    }),
    call: async (method: string, params: { tabId?: string }) => {
      calls.push({ method, params });
      if (method === 'wake') {
        const at = tabs.findIndex((tab) => tab.id === params.tabId);
        const woken = { ...(tabs[at] as EngineTab), asleep: false };
        tabs[at] = woken;
        return woken;
      }
      return null;
    },
  };
  const log = { child: () => log, info() {}, warn() {}, error() {}, debug() {} };
  const strings = new Proxy(
    {},
    {
      get:
        () =>
        (...args: unknown[]) =>
          args.join(' '),
    },
  );
  const tools = new BrowserTools({
    core: core as unknown as BrowserCore,
    sites: { rule: () => null } as unknown as SiteRules,
    log: log as never,
    strings: () => strings as never,
    panelPages: () => [],
    panelDevices: () => null,
  });
  const definition = tools.definition();
  const context = {
    grant: { id: 'g-new-turn', sessionKey: 'agent:scout:main', label: 'Scout', threadId: 't' },
    options: parseBrowserOptions({ profile: 'agent:scout' }),
    signal: new AbortController().signal,
    requestApproval: vi.fn(async () => 'allow' as const),
  } as never;
  const run = (name: string, input: Record<string, unknown>) => {
    const tool = definition.tools.find((entry) => entry.name === name);
    if (tool === undefined) throw new Error(`no ${name}`);
    return tool.run(input, context);
  };
  return { run, calls, core };
}

const text = (outcome: unknown): string =>
  typeof outcome === 'string' ? outcome : JSON.stringify(outcome);

describe('an agent’s tabs after a quit', () => {
  it('are its open tabs, the page in front the current one', async () => {
    const { run } = toolsOver(
      [
        tabOf({ id: 'docs', url: 'https://docs.example/', title: 'Docs', createdAt: 1 }),
        tabOf({ id: 'news', url: 'https://news.example/', title: 'News', createdAt: 2 }),
      ],
      'docs',
    );
    const listed = text(await run('tabs', {}));
    expect(listed).toContain('docs "Docs" https://docs.example/ (current, asleep)');
    expect(listed).toContain('news "News" https://news.example/ (asleep)');
  });

  it('are gone on with when it opens an address it already has, not opened again', async () => {
    const { run, calls, core } = toolsOver(
      [tabOf({ id: 'news', url: 'https://news.example/today', createdAt: 1 })],
      null,
    );
    const outcome = text(await run('navigate', { url: 'https://news.example/today/' }));
    expect(outcome).toContain('Loaded.');
    expect(core.open).not.toHaveBeenCalled();
    const methods = calls.map((call) => call.method);
    expect(methods).toContain('wake');
    // Asleep at that very address, it loads its page as it wakes: no second load.
    expect(methods).not.toContain('navigate');
  });
});
