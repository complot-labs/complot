import { describe, expect, it } from 'vitest';
import type { EngineTab } from '../../shared/browser';
import type { BrowserCore } from './core';
import { WatchPages } from './watch-pages';

const PART = { css: '#score', anchor: null, tag: 'p', label: 'Score' };

/** A tab as the engine reports it, with what a test changes. */
function tabOf(state: Partial<EngineTab>): EngineTab {
  return {
    id: 'w1',
    profile: 'agent:scout',
    url: 'http://score.test/',
    title: 'Board',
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
    openedBy: 'watch',
    createdAt: 0,
    ...state,
  };
}

/**
 * The engine in memory: one tab; `navigate` loads (the error goes, or stays while the network
 * is down); a read of the part answers with the score.
 */
function engine(start: EngineTab, down: () => boolean) {
  let tab = start;
  const listeners = new Set<(tab: EngineTab | null, id: string) => void>();
  const calls: { method: string; params: unknown }[] = [];
  const core = {
    available: true,
    engineTab: (id: string) => (id === tab.id ? tab : null),
    onTab: (listener: (tab: EngineTab | null, id: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'navigate') {
        tab = { ...tab, loading: true, error: null };
        for (const listener of [...listeners]) listener(tab, tab.id);
        tab = {
          ...tab,
          loading: false,
          url: String(params.url),
          error: down()
            ? { code: -102, description: 'ERR_CONNECTION_REFUSED', url: String(params.url) }
            : null,
        };
        for (const listener of [...listeners]) listener(tab, tab.id);
        return null;
      }
      if (method === 'cdp') {
        const cdp = params as { method: string };
        if (cdp.method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f1' } } };
        if (cdp.method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
        return {
          result: {
            value: { found: true, text: '2 – 0', signIn: false, url: tab.url, title: 'Board' },
          },
        };
      }
      return null;
    },
  };
  return { core: core as unknown as BrowserCore, calls };
}

describe('a watch’s own page', () => {
  it('that failed to load while the network was down is loaded again on the next look', async () => {
    let down = false;
    const failed = tabOf({
      url: 'http://score.test/',
      error: { code: -102, description: 'ERR_CONNECTION_REFUSED', url: 'http://score.test/' },
    });
    const { core, calls } = engine(failed, () => down);
    const pages = new WatchPages(core);
    const signal = new AbortController().signal;
    // The network is back: the look loads the page again and reads the part.
    const read = await pages.read('w1', PART, null, signal);
    expect(calls.filter((c) => c.method === 'navigate')).toEqual([
      { method: 'navigate', params: { tabId: 'w1', url: 'http://score.test/' } },
    ]);
    expect(read).toMatchObject({ status: 'found', text: '2 – 0' });
    // Still down: the look says the site is unreachable (it waits; it does not count to a stop).
    down = true;
    const again = await pages.read('w1', PART, 'http://score.test/', signal);
    expect(again).toMatchObject({ status: 'failed', unreachable: true });
  });

  it('that loaded is read as it is, with no load', async () => {
    const { core, calls } = engine(tabOf({}), () => false);
    const pages = new WatchPages(core);
    const read = await pages.read('w1', PART, null, new AbortController().signal);
    expect(read).toMatchObject({ status: 'found' });
    expect(calls.some((c) => c.method === 'navigate')).toBe(false);
  });
});
