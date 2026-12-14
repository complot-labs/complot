/**
 * What the tools report about their plans, and their names, read once when
 * the first piece that shows usage mounts and then kept current by the host's
 * own events (`sessions.limitsChanged`, `sessions.providersChanged`).
 *
 * While such a piece is mounted and the window shows, the tools are asked
 * again, each through its own way and never by spending a turn: when the
 * piece mounts or a popover opens, after a turn of that tool ends, when a
 * window's reset passes, and every few minutes. Nothing is asked while the
 * window is hidden; showing it again asks what has grown old.
 */
import { useEffect } from 'react';
import type { ProviderLimits, ProviderStatus, Thread } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { every } from '../../lib/pacer';
import { createStore, useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';

export interface UsageState {
  /** `undefined` until the first answer. */
  readonly limits: readonly ProviderLimits[] | undefined;
  readonly providers: readonly ProviderStatus[] | undefined;
  /** When the limits were last received. */
  readonly receivedAt: number | null;
}

export const usageStore = createStore<UsageState>({
  limits: undefined,
  providers: undefined,
  receivedAt: null,
});

/** The slow timer: a figure older than this is asked again while the window shows. */
export const USAGE_PERIOD_MS = 5 * 60_000;
/** How often the slow timer looks, while the window shows. */
const TICK_MS = 60_000;
/** One tool is asked again for a passed reset at most this often. */
const RESET_ASK_MS = 60_000;

let users = 0;
let frozen = false;
let offs: (() => void)[] = [];
/** Each thread's last state, to see a turn end. */
const threadStates = new Map<string, Thread['state']>();
/** When each tool was last asked because a reset passed. */
const resetAsked = new Map<string, number>();

/** The window shows: not hidden to the tray, not minimized, not covered. */
function windowShows(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.documentElement.dataset.window !== 'hidden' && document.visibilityState !== 'hidden'
  );
}

/** Asks the host to read the tools' usage again, through each tool's own way, while the window shows. */
function ask(providerId: string | null, maxAgeMs?: number): void {
  if (frozen || !windowShows()) return;
  host
    .call('sessions.refreshLimits', {
      ...(providerId === null ? {} : { providerId }),
      ...(maxAgeMs === undefined ? {} : { maxAgeMs }),
    })
    .catch(() => undefined);
}

/** A tool that reports usage but shows no window now (its reset passed, or another account): asked again. */
function askPassed(limits: readonly ProviderLimits[]): void {
  const now = Date.now();
  for (const entry of limits) {
    const empty = entry.windows.length === 0 && entry.unavailable === null;
    const passed = entry.windows.some(
      (window) => window.resetsAt !== null && window.resetsAt <= now,
    );
    if (!empty && !passed) continue;
    if (now - (resetAsked.get(entry.providerId) ?? 0) < RESET_ASK_MS) continue;
    resetAsked.set(entry.providerId, now);
    ask(entry.providerId, 0);
  }
}

function setLimits(limits: readonly ProviderLimits[]): void {
  usageStore.set((previous) => ({ ...previous, limits, receivedAt: Date.now() }));
  askPassed(limits);
}

function setProviders(providers: readonly ProviderStatus[]): void {
  usageStore.set((previous) => ({ ...previous, providers }));
}

/** A turn of a tool ended: what it used is asked at once. */
function threadChanged(thread: Thread): void {
  const before = threadStates.get(thread.id);
  threadStates.set(thread.id, thread.state);
  if (before === 'running' && thread.state !== 'running') ask(thread.providerId, 0);
}

function load(): void {
  host
    .call('sessions.limits')
    .then(setLimits)
    .catch(() => undefined);
  host
    .call('sessions.providers')
    .then(setProviders)
    .catch(() => undefined);
  ask(null);
}

/** Starts following the host while at least one piece that shows usage is mounted. */
function retain(): () => void {
  users++;
  if (users === 1) {
    offs = [
      host.on('sessions.limitsChanged', setLimits),
      host.on('sessions.providersChanged', setProviders),
      host.on('sessions.threadChanged', threadChanged),
      // Shown again: whatever grew old while it was hidden is asked.
      onWindowVisibility((visibility) => {
        if (visibility === 'visible') ask(null);
      }),
      host.onStatus((status) => {
        if (status === 'connected') load();
      }),
      // Only while the window shows: the pace stops its loops while it is hidden.
      every(
        TICK_MS,
        () => {
          ask(null, USAGE_PERIOD_MS);
          askPassed(usageStore.get().limits ?? []);
        },
        { motion: false },
      ),
    ];
    if (host.status === 'connected') load();
  }
  return () => {
    users--;
    if (users > 0) return;
    for (const off of offs) off();
    offs = [];
    threadStates.clear();
  };
}

/**
 * For development pages: holds these and stops reading the host (pieces
 * mounted afterwards). `null` reads the host again.
 */
export function freezeUsage(state: Omit<UsageState, 'receivedAt'> | null): void {
  frozen = state !== null;
  if (state !== null) {
    usageStore.set({ ...state, receivedAt: Date.now() });
    return;
  }
  usageStore.set({ limits: undefined, providers: undefined, receivedAt: null });
  load();
}

export function useUsage(): UsageState {
  useEffect(() => (frozen ? undefined : retain()), []);
  return useStore(usageStore);
}

/**
 * Asks one tool, or every tool, again when its last reading is older than
 * `maxAgeMs` (a minute when left out; the host decides), while the window shows.
 */
export function refreshUsage(providerId: string | null = null, maxAgeMs?: number): void {
  ask(providerId, maxAgeMs);
}
