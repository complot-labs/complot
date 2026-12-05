/** The pages of an agent's own browser, kept current by the host's events. */
import { useEffect, useSyncExternalStore } from 'react';
import type { BrowserTab, ProfileId } from '../../../shared/browser';
import { host } from '../../lib/host';
import { createStore, type Store, useStore } from '../../lib/store';

export interface AgentTabs {
  readonly phase: 'loading' | 'ready' | 'error';
  /** Why the browser could not be asked, in the host's words. */
  readonly error: string | null;
  /** Oldest first. */
  readonly tabs: readonly BrowserTab[];
}

const NOTHING: AgentTabs = { phase: 'loading', error: null, tabs: [] };
const stores = new Map<ProfileId, Store<AgentTabs>>();
let wired = false;

export const profileOf = (agentId: string): ProfileId => `agent:${agentId}`;

const byAge = (a: BrowserTab, b: BrowserTab): number => a.createdAt - b.createdAt;

function wire(): void {
  if (wired) return;
  wired = true;
  host.on('browser.tabChanged', (tab) => {
    const store = stores.get(tab.profile);
    if (store === undefined || store.get().phase !== 'ready') return;
    store.set((before) => {
      const known = before.tabs.some((entry) => entry.id === tab.id);
      const tabs = known
        ? before.tabs.map((entry) => (entry.id === tab.id ? tab : entry))
        : [...before.tabs, tab].sort(byAge);
      return { ...before, tabs };
    });
  });
  host.on('browser.tabClosed', ({ tabId, profile }) => {
    const store = stores.get(profile);
    if (store === undefined) return;
    store.set((before) =>
      before.tabs.some((entry) => entry.id === tabId)
        ? { ...before, tabs: before.tabs.filter((entry) => entry.id !== tabId) }
        : before,
    );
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
    (tabs) => store.set({ phase: 'ready', error: null, tabs: [...tabs].sort(byAge) }),
    (error: unknown) =>
      store.set({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error),
        tabs: [],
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

/** The page the Computer tab shows: the one the person holds or is asked to take, else the one being driven, else the newest. */
export function mainTab(tabs: readonly BrowserTab[], asked: string | null): BrowserTab | null {
  return (
    tabs.find((tab) => tab.held) ??
    tabs.find((tab) => tab.id === asked) ??
    tabs.find((tab) => tab.request !== null) ??
    [...tabs].reverse().find((tab) => tab.agent !== null) ??
    tabs[tabs.length - 1] ??
    null
  );
}
