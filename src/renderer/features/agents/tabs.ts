/** The pages of an agent's own browser, kept current by the host's events. */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { BrowserTab, ProfileId } from '../../../shared/browser';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';
import { sortedTabs, usedAfter, usedIn, withoutTab, withTab } from './panel/pages';
import { actingPage } from './stage/stage';
import { useAgents } from './store';

export interface AgentTabs {
  readonly phase: 'loading' | 'ready' | 'error';
  /** Why the browser could not be asked, in the host's words. */
  readonly error: string | null;
  /** Oldest first. */
  readonly tabs: readonly BrowserTab[];
  /** The page the agent acted on last while this window looked, if it is still open. */
  readonly lastUsed: string | null;
}

const NOTHING: AgentTabs = { phase: 'loading', error: null, tabs: [], lastUsed: null };
const stores = new Map<ProfileId, Store<AgentTabs>>();
let wired = false;

export const profileOf = (agentId: string): ProfileId => `agent:${agentId}`;

function wire(): void {
  if (wired) return;
  wired = true;
  host.on('browser.tabChanged', (tab) => {
    const store = stores.get(tab.profile);
    if (store === undefined || store.get().phase !== 'ready') return;
    store.set((before) => ({
      ...before,
      tabs: withTab(before.tabs, tab),
      // Its computer shows the page it used last, once the action itself is over.
      lastUsed: usedAfter(before.lastUsed, before.tabs, tab),
    }));
  });
  host.on('browser.tabClosed', ({ tabId, profile }) => {
    const store = stores.get(profile);
    if (store === undefined) return;
    store.set((before) => {
      const tabs = withoutTab(before.tabs, tabId);
      if (tabs === before.tabs) return before;
      return { ...before, tabs, lastUsed: before.lastUsed === tabId ? null : before.lastUsed };
    });
  });
  // After the host comes back its tabs are read again.
  host.onStatus((status) => {
    if (status !== 'connected') return;
    for (const profile of stores.keys()) void read(profile);
  });
}

function read(profile: ProfileId): Promise<void> {
  const store = stores.get(profile);
  if (store === undefined) return Promise.resolve();
  return host.call('browser.tabs', { profile }).then(
    (tabs) =>
      store.set((before) => {
        const sorted = sortedTabs(tabs);
        return {
          phase: 'ready',
          error: null,
          tabs: sorted,
          lastUsed: usedIn(sorted, before.lastUsed),
        };
      }),
    (error: unknown) =>
      store.set({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        tabs: [],
        lastUsed: null,
      }),
  );
}

function storeOf(profile: ProfileId): Store<AgentTabs> {
  let store = stores.get(profile);
  if (store === undefined) {
    store = createStore(NOTHING);
    stores.set(profile, store);
  }
  return store;
}

/**
 * Whether the person holds a page of this agent's browser. It reads what the
 * agent's room already keeps (a page is only ever taken from there) and asks
 * the host nothing.
 */
export function useHolding(agentId: string): boolean {
  const store = storeOf(profileOf(agentId));
  return useSyncExternalStore(store.subscribe, () => store.get().tabs.some((tab) => tab.held));
}

/**
 * Keeps an agent's pages read and current without drawing again on every
 * change of them: for a view that reads one page or one fact (`useAgentTab`,
 * `useHolding`). While an agent works its pages change on every action.
 */
export function useAgentTabsKept(agentId: string): void {
  const profile = profileOf(agentId);
  storeOf(profile);
  useEffect(() => {
    wire();
    void read(profile);
  }, [profile]);
}

/**
 * An agent's pages as they are now, read without drawing again when they change: for what a
 * row reads as it is drawn (a site's icon). Kept current by `useAgentTabsKept`.
 */
export function agentTabsNow(agentId: string): readonly BrowserTab[] {
  return storeOf(profileOf(agentId)).get().tabs;
}

/** One page of an agent's browser, or `null`: drawn again only when that page changes. */
export function useAgentTab(agentId: string, tabId: string | null): BrowserTab | null {
  const store = storeOf(profileOf(agentId));
  return useSyncExternalStore(store.subscribe, () =>
    tabId === null ? null : (store.get().tabs.find((tab) => tab.id === tabId) ?? null),
  );
}

export function useAgentTabs(agentId: string): AgentTabs {
  const profile = profileOf(agentId);
  const store = storeOf(profile);
  const state = useStore(store);
  useEffect(() => {
    wire();
    void read(profile);
  }, [profile]);
  return state;
}

/** `actingPage` for one agent, kept from one drawing to the next. */
export function useActingPage(agentId: string, tabs: readonly BrowserTab[]): string | null {
  const working = useAgents().statuses[agentId]?.state === 'working';
  const last = useRef<string | null>(null);
  last.current = actingPage(tabs, working, last.current);
  return last.current;
}
