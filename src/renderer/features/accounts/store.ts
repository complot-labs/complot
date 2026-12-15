/**
 * The sign-ins under way, how each tool signs in, and the names people gave their accounts, as
 * the host has them. Followed with one subscription each (no polling), from the first part that
 * draws them. An address shown whole is this window's alone, and only while it is on screen:
 * once the window goes to the tray or is minimized every address is half hidden again.
 */
import { useEffect } from 'react';
import type {
  AccountDefaults,
  AccountHome,
  AccountLabel,
  SignIn,
  SignInWay,
} from '../../../shared/accounts';
import { accountKey, OWN_HOME } from '../../../shared/accounts';
import type { ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';
import { providers, refreshAccounts } from '../settings/data/stores';
import { accountName, hasSignedIn, inToolOrder } from './model';

interface State {
  readonly ways: readonly SignInWay[];
  readonly signIns: readonly SignIn[];
  readonly labels: readonly AccountLabel[];
  /** The accounts the person added, removed ones too (their conversations name them). */
  readonly homes: readonly AccountHome[];
  /** The account in use of each tool; a tool not listed uses its own. */
  readonly defaults: AccountDefaults;
}

/** An added account's figure on screen is asked again once older than this (the ring's pace). */
const ACCOUNT_USAGE_AGE_MS = 5 * 60_000;

/** The window shows: not hidden to the tray, not minimized, not covered. */
function windowShows(): boolean {
  return (
    document.documentElement.dataset.window !== 'hidden' && document.visibilityState !== 'hidden'
  );
}

const store = createStore<State>({
  ways: [],
  signIns: [],
  labels: [],
  homes: [],
  defaults: {},
});
/** Addresses shown whole, by `accountKey`: never kept, never past the window's going away. */
const shown = createStore<ReadonlySet<string>>(new Set());
/** Tools whose terminal way is open under their row (a tool the app cannot sign in). */
const terminal = createStore<ReadonlySet<string>>(new Set());
const ended = new Set<(providerId: string, signedIn: boolean, homeId: string) => void>();

function same(entry: SignIn, providerId: string, homeId: string): boolean {
  return entry.providerId === providerId && (entry.homeId ?? OWN_HOME) === homeId;
}

function put(signIn: SignIn): void {
  store.set((state) => ({
    ...state,
    signIns: [
      ...state.signIns.filter(
        (entry) => !same(entry, signIn.providerId, signIn.homeId ?? OWN_HOME),
      ),
      signIn,
    ],
  }));
}

function drop(providerId: string, homeId: string): void {
  store.set((state) => ({
    ...state,
    signIns: state.signIns.filter((entry) => !same(entry, providerId, homeId)),
  }));
}

function loadWays(): void {
  host
    .call('accounts.ways')
    .then((ways) => store.set((state) => ({ ...state, ways })))
    .catch(() => undefined);
}

function load(): void {
  loadWays();
  host
    .call('accounts.signIns')
    .then((signIns) => store.set((state) => ({ ...state, signIns })))
    .catch(() => undefined);
  host
    .call('accounts.labels')
    .then((labels) => hostSays({ labels }))
    .catch(() => undefined);
  host
    .call('accounts.homes')
    .then((homes) => hostSays({ homes }))
    .catch(() => undefined);
  host
    .call('accounts.defaults')
    .then((defaults) => hostSays({ defaults }))
    .catch(() => undefined);
}

let started = false;

/** Development pages only: the accounts come from fixtures, and the host's word on them waits. */
let frozen = false;

type Accounts = Pick<State, 'labels' | 'homes' | 'defaults'>;

function hostSays(patch: Partial<Accounts>): void {
  if (frozen) return;
  store.set((state) => ({ ...state, ...patch }));
}

/** Development pages: draw these accounts instead of the host's, until `null` gives them back. */
export function freezeAccounts(fixture: Accounts | null): void {
  start();
  frozen = fixture !== null;
  if (fixture !== null) store.set((state) => ({ ...state, ...fixture }));
  else if (host.status === 'connected') load();
}

/** Follows the host from the first part that needs it, for as long as the window lives. */
function start(): void {
  if (started) return;
  started = true;
  host.on('accounts.signInChanged', put);
  host.on('accounts.signInEnded', ({ providerId, homeId, signedIn }) => {
    const home = homeId ?? OWN_HOME;
    drop(providerId, home);
    if (signedIn && home === OWN_HOME) void refreshAccounts();
    for (const listener of [...ended]) listener(providerId, signedIn, home);
  });
  host.on('accounts.labelsChanged', (labels) => hostSays({ labels }));
  host.on('accounts.homesChanged', (homes) => hostSays({ homes }));
  host.on('accounts.defaultsChanged', (defaults) => hostSays({ defaults }));
  host.onStatus((status) => {
    if (status === 'connected') load();
  });
  // A tool found, lost or moved changes how it signs in.
  let seen = providers.store.get().value;
  providers.store.subscribe(() => {
    const next = providers.store.get().value;
    if (next === seen) return;
    seen = next;
    if (host.status === 'connected') loadWays();
  });
  onWindowVisibility((visibility) => {
    if (visibility === 'hidden') shown.set(new Set());
  });
  if (host.status === 'connected') load();
}

export function useAccounts(): State {
  start();
  return useStore(store);
}

export function useSignIn(providerId: string, homeId: string = OWN_HOME): SignIn | null {
  return useAccounts().signIns.find((entry) => same(entry, providerId, homeId)) ?? null;
}

/** Starts the tool's sign-in, in its own home or an added account's; it arrives as it goes. */
export async function signIn(providerId: string, homeId: string = OWN_HOME): Promise<void> {
  start();
  if (homeId === OWN_HOME) closeTerminalWay(providerId);
  put(await host.call('accounts.signIn', { providerId, homeId }));
}

export function answer(providerId: string, text: string, homeId: string = OWN_HOME): void {
  host.call('accounts.answer', { providerId, homeId, answer: text }).catch(() => undefined);
}

export function cancelSignIn(providerId: string, homeId: string = OWN_HOME): void {
  host.call('accounts.cancel', { providerId, homeId }).catch(() => undefined);
}

export function openPage(providerId: string, homeId: string = OWN_HOME): void {
  host.call('accounts.openPage', { providerId, homeId }).catch(() => undefined);
}

export function dismissSignIn(providerId: string, homeId: string = OWN_HOME): void {
  host.call('accounts.dismiss', { providerId, homeId }).catch(() => undefined);
}

/** Names an account; an empty name takes the name away. */
export async function rename(
  providerId: string,
  account: string,
  label: string,
  homeId: string = OWN_HOME,
): Promise<void> {
  const labels = await host.call('accounts.setLabel', {
    providerId,
    key: accountKey(providerId, account === '' ? null : account, homeId),
    label,
  });
  store.set((state) => ({ ...state, labels }));
}

/** Adds another account to a tool and starts its sign-in in the home made for it. */
export async function addAccount(providerId: string): Promise<AccountHome> {
  start();
  const home = await host.call('accounts.addHome', { providerId });
  store.set((state) => ({
    ...state,
    homes: [...state.homes.filter((entry) => entry.id !== home.id), home],
  }));
  return home;
}

/** Signs an added account out with the tool's own command and deletes its home. */
export async function removeAccount(homeId: string): Promise<void> {
  await host.call('accounts.removeHome', { homeId });
}

/** Uses this account of the tool for every new turn, everywhere. */
export async function switchAccount(providerId: string, homeId: string): Promise<void> {
  if (frozen) {
    store.set((state) => ({ ...state, defaults: { ...state.defaults, [providerId]: homeId } }));
    return;
  }
  const defaults = await host.call('accounts.setDefault', { providerId, homeId });
  store.set((state) => ({ ...state, defaults }));
}

/** The added accounts of a tool, in the order they were added; removed ones left out. */
export function useHomes(providerId: string): readonly AccountHome[] {
  return useAccounts().homes.filter((home) => home.providerId === providerId && !home.removed);
}

/** The account in use of a tool: `OWN_HOME` or an added one that is still there. */
export function inUseOf(state: Pick<State, 'defaults' | 'homes'>, providerId: string): string {
  const homeId = state.defaults[providerId];
  if (homeId === undefined || homeId === OWN_HOME) return OWN_HOME;
  return state.homes.some((home) => home.id === homeId && !home.removed) ? homeId : OWN_HOME;
}

/**
 * The usage figures as the ring reads them: a tool whose account in use is an added one shows
 * that account's own figure (the tool's own account's never stands in for it). The figure of the
 * account in use is asked again when it is drawn and older than the ring's pace.
 */
export function useInUseLimits(
  limits: readonly ProviderLimits[] | undefined,
): readonly ProviderLimits[] | undefined {
  const state = useAccounts();
  const used = state.homes.filter(
    (home) => !home.removed && inUseOf(state, home.providerId) === home.id,
  );
  const asked = used
    .filter((home) => home.state === 'ready')
    .map((home) => home.id)
    .join(',');
  useEffect(() => {
    if (asked === '' || frozen || !windowShows()) return;
    for (const homeId of asked.split(',')) {
      host
        .call('accounts.refreshUsage', { homeId, maxAgeMs: ACCOUNT_USAGE_AGE_MS })
        .catch(() => undefined);
    }
  }, [asked]);
  if (limits === undefined || used.length === 0) return limits;
  return limits.map((entry) => {
    const home = used.find((candidate) => candidate.providerId === entry.providerId);
    if (home === undefined) return entry;
    return home.limits === null
      ? {
          providerId: entry.providerId,
          account: null,
          state: 'unknown',
          windows: [],
          updatedAt: null,
          unavailable: null,
        }
      : { ...home.limits, providerId: entry.providerId };
  });
}

/** Told when a sign-in is over, so a list that keeps its own copy of the tools reads them again. */
export function onSignInEnded(
  listener: (providerId: string, signedIn: boolean, homeId: string) => void,
): () => void {
  start();
  ended.add(listener);
  return () => {
    ended.delete(listener);
  };
}

export function useShown(key: string): boolean {
  start();
  return useStore(shown).has(key);
}

export function setShown(key: string, show: boolean): void {
  shown.set((previous) => {
    const next = new Set(previous);
    if (show) next.add(key);
    else next.delete(key);
    return next;
  });
}

export function useTerminalWay(providerId: string): boolean {
  return useStore(terminal).has(providerId);
}

export function openTerminalWay(providerId: string): void {
  terminal.set((previous) => new Set([...previous, providerId]));
}

export function closeTerminalWay(providerId: string): void {
  terminal.set((previous) => {
    if (!previous.has(providerId)) return previous;
    const next = new Set(previous);
    next.delete(providerId);
    return next;
  });
}

/**
 * The names given to this tool's accounts, its own and the added ones, as a list for the search
 * of Settings (no hook there).
 */
export function accountNamesNow(provider: ProviderStatus): string[] {
  start();
  const { labels, homes } = store.get();
  return [
    { id: OWN_HOME, account: provider.account?.label ?? null },
    ...homes.filter((home) => home.providerId === provider.id && !home.removed),
  ].flatMap((home) => {
    const name = accountName(labels, provider.id, home.id, home.account);
    return name === null ? [] : [name];
  });
}

/**
 * Tools as their accounts are listed (`inToolOrder`): those with an account signed in first, the
 * same on Settings › Accounts and in the usage popover.
 */
export function useInToolOrder<T extends ProviderStatus>(tools: readonly T[]): T[] {
  const { homes } = useAccounts();
  return inToolOrder(tools, (tool) => hasSignedIn(tool, homes));
}
