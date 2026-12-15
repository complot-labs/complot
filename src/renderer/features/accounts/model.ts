/**
 * What the account parts draw, as plain functions: the name a person gave an account, the
 * addresses the half-hidden one must stay apart from, and how a sign-in that went wrong reads.
 */
import {
  type AccountHome,
  type AccountLabel,
  accountKey,
  isAddress,
  OWN_HOME,
  type SignIn,
  type SignInWay,
} from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import type { accountsStrings } from './strings';

type Words = (typeof accountsStrings)['en'];

/** The name the person gave this tool's account, or `null`. */
export function nameOf(
  labels: readonly AccountLabel[],
  providerId: string,
  account: string | null,
  homeId: string = OWN_HOME,
): string | null {
  if (account === null) return null;
  const key = accountKey(providerId, account === '' ? null : account, homeId);
  return (
    labels.find((entry) => entry.providerId === providerId && entry.key === key)?.label ?? null
  );
}

/**
 * The name an account of a tool reads by, or `null`: the name the person gave it, the tool's own
 * account as much as an added one. Kept by account (its address), or by its home when the tool
 * names no address.
 */
export function accountName(
  labels: readonly AccountLabel[],
  providerId: string,
  homeId: string,
  address: string | null,
): string | null {
  return nameOf(labels, providerId, address ?? '', homeId);
}

/** The tools in the order every list of their accounts follows. */
export const TOOL_ORDER: readonly string[] = [
  'claude',
  'codex',
  'antigravity',
  'grok',
  'cursor',
  'opencode',
];

/**
 * Tools as their accounts are listed: those with an account signed in first, then the rest, each
 * part in `TOOL_ORDER`; a tool the order does not know comes after the ones it knows.
 */
export function inToolOrder<T extends { readonly id: string }>(
  tools: readonly T[],
  signedIn: (tool: T) => boolean,
): T[] {
  const place = (tool: T): number => {
    const at = TOOL_ORDER.indexOf(tool.id);
    return (signedIn(tool) ? 0 : TOOL_ORDER.length + 1) + (at < 0 ? TOOL_ORDER.length : at);
  };
  return tools
    .map((tool, index) => ({ tool, index, place: place(tool) }))
    .sort((a, b) => a.place - b.place || a.index - b.index)
    .map((entry) => entry.tool);
}

/** A tool has an account signed in: the one in use, or any account added to it. */
export function hasSignedIn(provider: ProviderStatus, homes: readonly AccountHome[]): boolean {
  return (
    provider.state === 'ready' ||
    homes.some((home) => home.providerId === provider.id && !home.removed && home.state === 'ready')
  );
}

/** Every address the tools are signed in with: a half-hidden one shows enough to tell them apart. */
export function addressesOf(providers: readonly ProviderStatus[]): string[] {
  return providers
    .map((provider) => provider.account?.label ?? null)
    .filter((label): label is string => label !== null && isAddress(label));
}

/** The line a failed sign-in says, in the app's words. */
export function failureLine(signIn: SignIn, tool: string, command: string, s: Words): string {
  switch (signIn.failure) {
    case 'notSignedIn':
      return s.failedNobody(tool);
    case 'timeout':
      return s.failedTimeout;
    case 'notStarted':
      return s.failedStart(command);
    case 'terminal':
      return s.failedTerminal(tool);
    default:
      return s.failedExit(tool);
  }
}

/** A sign-in that ended in a way the terminal mends offers the command to run there. */
export function offersTerminal(signIn: SignIn): boolean {
  return signIn.failure === 'terminal' || signIn.failure === 'notStarted';
}

/** The way a tool signs in, if the app knows one. */
export function wayOf(ways: readonly SignInWay[], providerId: string): SignInWay | null {
  return ways.find((way) => way.providerId === providerId) ?? null;
}
