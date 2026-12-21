/**
 * A watch's own page is never one of the agent's pages: its tools do not list
 * it, do not act on it when no tab is named, and refuse it by id.
 */
import { describe, expect, it } from 'vitest';
import type { EngineTab } from '../../shared/browser';
import type { BrowserCore } from './core';
import type { SiteRules } from './sites';
import { BrowserTools } from './toolset';

function tabOf(state: Partial<EngineTab> & { id: string }): EngineTab {
  return {
    profile: 'agent:scout',
    url: 'http://127.0.0.1/',
    title: 'Page',
    favicon: null,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    zoom: 1,
    crashed: false,
    asleep: false,
    error: null,
    find: null,
    openerId: null,
    openedBy: 'agent',
    createdAt: 0,
    ...state,
  };
}

function toolsOver(tabs: EngineTab[]) {
  const core = {
    available: true,
    onTab: () => () => undefined,
    listSync: () => tabs,
    engineTab: (id: string) => tabs.find((tab) => tab.id === id) ?? null,
    // No page was used yet: none is in front.
    front: () => null,
    held: () => false,
    agentActing: () => undefined,
    agentDone: () => undefined,
    call: async () => null,
  };
  const log = { child: () => log, info() {}, warn() {}, error() {}, debug() {} };
  const tools = new BrowserTools({
    core: core as unknown as BrowserCore,
    sites: {} as SiteRules,
    log: log as never,
    strings: () => ({}) as never,
  });
  const definition = tools.definition();
  const context = {
    grant: { id: 'g1' },
    options: { profile: 'agent:scout' },
    signal: new AbortController().signal,
  } as never;
  const run = (name: string, input: Record<string, unknown>) => {
    const tool = definition.tools.find((entry) => entry.name === name);
    if (tool === undefined) throw new Error(`no ${name}`);
    return tool.run(input, context);
  };
  return { run };
}

const text = (outcome: unknown): string =>
  typeof outcome === 'string' ? outcome : JSON.stringify(outcome);

describe('a watch’s own page and the agent’s tools', () => {
  const own = tabOf({ id: 't1', url: 'http://127.0.0.1/board', title: 'Board', createdAt: 1 });
  const watch = tabOf({
    id: 'w1',
    url: 'http://127.0.0.1/live',
    title: 'Live',
    openedBy: 'watch',
    createdAt: 2,
  });

  it('are not listed, and the newest page of the agent stays its current one', async () => {
    const { run } = toolsOver([own, watch]);
    const listed = text(await run('tabs', { action: 'list' }));
    expect(listed).toContain('t1');
    expect(listed).toContain('current');
    expect(listed).not.toContain('w1');
  });

  it('with only a watch page open, the agent has no tab', async () => {
    const { run } = toolsOver([watch]);
    expect(text(await run('tabs', { action: 'list' }))).toContain('No tabs are open');
  });

  it('are refused by id', async () => {
    const { run } = toolsOver([own, watch]);
    await expect(run('tabs', { action: 'switch', tabId: 'w1' })).rejects.toThrow(/no tab w1/);
  });
});
