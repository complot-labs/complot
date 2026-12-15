/**
 * What the account parts draw, as plain functions: the name a person gave an account, the
 * addresses the half-hidden one must stay apart from, and how a sign-in that went wrong reads.
 */
import {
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
 * The name an account of a tool reads by, or `null`: the name the person gave an added account.
 * The tool's own account is never named by the person: it reads as the account it is (its
 * address). A name stored for it before Rename left it stays stored and is not shown.
 */
export function accountName(
  labels: readonly AccountLabel[],
  providerId: string,
  homeId: string,
  address: string | null,
): string | null {
  if (!canRename(homeId)) return null;
  return nameOf(labels, providerId, address ?? '', homeId);
}

/** Only an account the person added can be renamed: never a tool, never a tool's own account. */
export function canRename(homeId: string): boolean {
  return homeId !== OWN_HOME;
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
