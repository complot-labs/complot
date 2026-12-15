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
import { nameOf } from './model';

interface State {
  readonly ways: readonly SignInWay[];
  readonly signIns: readonly SignIn[];
  readonly labels: readonly AccountLabel[];
  /** The accounts the person added, removed ones too (their conversations name them). */
  readonly homes: readonly AccountHome[];
  /** Which account each tool's new threads use; a tool not listed uses its own. */
  readonly defaults: AccountDefaults;
  /** Which account each thread of a tool with an added account uses. */
  readonly threadHomes: Readonly<Record<string, string>>;
  /** The account picked in the composer for a tool's next new thread (this window only). */
  readonly picks: Readonly<Record<string, string>>;
  /** The account each agent's new conversations start in (agents given one). */
  readonly agentHomes: Readonly<Record<string, string>>;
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
  threadHomes: {},
  picks: {},
  agentHomes: {},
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
    .then((labels) => store.set((state) => ({ ...state, labels })))
    .catch(() => undefined);
  host
    .call('accounts.homes')
    .then((homes) => store.set((state) => ({ ...state, homes })))
    .catch(() => undefined);
  host
    .call('accounts.defaults')
    .then((defaults) => store.set((state) => ({ ...state, defaults })))
    .catch(() => undefined);
  host
    .call('accounts.threadHomes')
    .then((threadHomes) => store.set((state) => ({ ...state, threadHomes })))
    .catch(() => undefined);
  host
    .call('accounts.agentHomes')
    .then((agentHomes) => store.set((state) => ({ ...state, agentHomes })))
    .catch(() => undefined);
}

let started = false;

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
  host.on('accounts.labelsChanged', (labels) => store.set((state) => ({ ...state, labels })));
  host.on('accounts.homesChanged', (homes) => store.set((state) => ({ ...state, homes })));
  host.on('accounts.defaultsChanged', (defaults) => store.set((state) => ({ ...state, defaults })));
  host.on('accounts.threadHomesChanged', (threadHomes) =>
    store.set((state) => ({ ...state, threadHomes })),
  );
  host.on('accounts.agentHomesChanged', (agentHomes) =>
    store.set((state) => ({ ...state, agentHomes })),
  );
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

/** The account a tool's new threads use. */
export async function setNewThreadsAccount(providerId: string, homeId: string): Promise<void> {
  const defaults = await host.call('accounts.setDefault', { providerId, homeId });
  store.set((state) => ({ ...state, defaults }));
}

/** Sets the account of a thread that has not begun (the composer's pick). */
export async function chooseThreadAccount(threadId: string, homeId: string): Promise<void> {
  await host.call('accounts.useHome', { threadId, homeId });
  store.set((state) => ({ ...state, threadHomes: { ...state.threadHomes, [threadId]: homeId } }));
}

/** The added accounts of a tool, in the order they were added; removed ones left out. */
export function useHomes(providerId: string): readonly AccountHome[] {
  return useAccounts().homes.filter((home) => home.providerId === providerId && !home.removed);
}

/** The added accounts a new thread of a tool can start in: live and signed in. */
function usable(homes: readonly AccountHome[], providerId: string): readonly AccountHome[] {
  return homes.filter(
    (home) => home.providerId === providerId && !home.removed && home.state === 'ready',
  );
}

function pickOf(state: State, providerId: string): string | null {
  const choices = usable(state.homes, providerId);
  if (choices.length === 0) return null;
  const live = (homeId: string | undefined): homeId is string =>
    homeId !== undefined && (homeId === OWN_HOME || choices.some((home) => home.id === homeId));
  const picked = state.picks[providerId];
  if (live(picked)) return picked;
  const preset = state.defaults[providerId];
  return live(preset) ? preset : OWN_HOME;
}

/** The added accounts a new thread of the tool can start in; none: the tool has one account. */
export function useUsableHomes(providerId: string): readonly AccountHome[] {
  const { homes } = useAccounts();
  return usable(homes, providerId);
}

/** The account the tool's next new thread starts in; `null` while the tool has only its own. */
export function usePickedHome(providerId: string): string | null {
  return pickOf(useAccounts(), providerId);
}

/** As `usePickedHome`, read once (when the thread is started). */
export function pickedHomeNow(providerId: string): string | null {
  return pickOf(store.get(), providerId);
}

/** The account an agent's new conversations start in; its begun ones keep theirs. */
export async function setAgentAccount(
  agentId: string,
  providerId: string,
  homeId: string,
): Promise<void> {
  const agentHomes = await host.call('accounts.setAgentHome', { agentId, providerId, homeId });
  store.set((state) => ({ ...state, agentHomes }));
}

export function pickHome(providerId: string, homeId: string): void {
  store.set((state) => ({ ...state, picks: { ...state.picks, [providerId]: homeId } }));
}

/**
 * The usage figures as a thread sees them: when the thread runs in an added account, its tool's
 * entry is that account's own figure (the tool's own account's never stands in for it). Every
 * other place gets the list as it came.
 */
export function useThreadLimits(
  threadId: string | null | undefined,
  limits: readonly ProviderLimits[] | undefined,
): readonly ProviderLimits[] | undefined {
  const { homes, threadHomes } = useAccounts();
  const homeId = threadId == null ? undefined : threadHomes[threadId];
  const home = homeId === undefined ? undefined : homes.find((entry) => entry.id === homeId);
  // Its figure grows old as the tool's own does: asked again when the thread comes on screen.
  const asked = home !== undefined && !home.removed && home.state === 'ready' ? home.id : null;
  useEffect(() => {
    if (asked === null || !windowShows()) return;
    host
      .call('accounts.refreshUsage', { homeId: asked, maxAgeMs: ACCOUNT_USAGE_AGE_MS })
      .catch(() => undefined);
  }, [asked]);
  if (limits === undefined || home === undefined) return limits;
  const providerId = home.providerId;
  const own: ProviderLimits = home.removed
    ? {
        providerId,
        account: null,
        state: 'unknown',
        windows: [],
        updatedAt: null,
        // Removed: nothing to show for it, and the thread says why it cannot go on.
        unavailable: '',
      }
    : home.limits === null
      ? {
          providerId,
          account: null,
          state: 'unknown',
          windows: [],
          updatedAt: null,
          unavailable: null,
        }
      : { ...home.limits, providerId };
  return limits.map((entry) => (entry.providerId === providerId ? own : entry));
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

/** The name given to this tool's account, as a list for the search of Settings (no hook there). */
export function accountNamesNow(provider: ProviderStatus): string[] {
  start();
  const name = nameOf(store.get().labels, provider.id, provider.account?.label ?? '');
  return name === null ? [] : [name];
}
