/**
 * The sign-ins under way, how each tool signs in, and the names people gave their accounts, as
 * the host has them. Followed with one subscription each (no polling), from the first part that
 * draws them. An address shown whole is this window's alone, and only while it is on screen:
 * once the window goes to the tray or is minimized every address is half hidden again.
 */
import type { AccountLabel, SignIn, SignInWay } from '../../../shared/accounts';
import { accountKey } from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { createStore, useStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';
import { providers, refreshAccounts } from '../settings/data/stores';
import { nameOf } from './model';

interface State {
  readonly ways: readonly SignInWay[];
  readonly signIns: readonly SignIn[];
  readonly labels: readonly AccountLabel[];
}

const store = createStore<State>({ ways: [], signIns: [], labels: [] });
/** Addresses shown whole, by `accountKey`: never kept, never past the window's going away. */
const shown = createStore<ReadonlySet<string>>(new Set());
/** Tools whose terminal way is open under their row (a tool the app cannot sign in). */
const terminal = createStore<ReadonlySet<string>>(new Set());
const ended = new Set<(providerId: string, signedIn: boolean) => void>();

function put(signIn: SignIn): void {
  store.set((state) => ({
    ...state,
    signIns: [...state.signIns.filter((entry) => entry.providerId !== signIn.providerId), signIn],
  }));
}

function drop(providerId: string): void {
  store.set((state) => ({
    ...state,
    signIns: state.signIns.filter((entry) => entry.providerId !== providerId),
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
}

let started = false;

/** Follows the host from the first part that needs it, for as long as the window lives. */
function start(): void {
  if (started) return;
  started = true;
  host.on('accounts.signInChanged', put);
  host.on('accounts.signInEnded', ({ providerId, signedIn }) => {
    drop(providerId);
    if (signedIn) void refreshAccounts();
    for (const listener of [...ended]) listener(providerId, signedIn);
  });
  host.on('accounts.labelsChanged', (labels) => store.set((state) => ({ ...state, labels })));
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

export function useSignIn(providerId: string): SignIn | null {
  return useAccounts().signIns.find((entry) => entry.providerId === providerId) ?? null;
}

/** Starts the tool's sign-in; what it shows arrives as it goes. */
export async function signIn(providerId: string): Promise<void> {
  start();
  closeTerminalWay(providerId);
  put(await host.call('accounts.signIn', { providerId }));
}

export function answer(providerId: string, text: string): void {
  host.call('accounts.answer', { providerId, answer: text }).catch(() => undefined);
}

export function cancelSignIn(providerId: string): void {
  host.call('accounts.cancel', { providerId }).catch(() => undefined);
}

export function openPage(providerId: string): void {
  host.call('accounts.openPage', { providerId }).catch(() => undefined);
}

export function dismissSignIn(providerId: string): void {
  host.call('accounts.dismiss', { providerId }).catch(() => undefined);
}

/** Names an account; an empty name takes the name away. */
export async function rename(providerId: string, account: string, label: string): Promise<void> {
  const labels = await host.call('accounts.setLabel', {
    providerId,
    key: accountKey(providerId, account),
    label,
  });
  store.set((state) => ({ ...state, labels }));
}

/** Told when a sign-in is over, so a list that keeps its own copy of the tools reads them again. */
export function onSignInEnded(
  listener: (providerId: string, signedIn: boolean) => void,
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
