/**
 * One account in use per tool. A tool with more than one account marks the one in use and offers
 * Use on each other one that is signed in, the same in Settings › Accounts and in the usage
 * popover over the ring. Every new turn of the tool, in any conversation, agent or routine, runs
 * on the one in use. An account is named by the name the person gave it, else by its address
 * half hidden, never by the whole address.
 */
import { type AccountHome, maskAddress, OWN_HOME } from '../../../shared/accounts';
import { ownStatusOf, type ProviderLimits, type ProviderStatus } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Badge, Button } from '../../ui';
import { nameOf } from './model';
import { inUseOf, switchAccount, useAccounts } from './store';
import { accountsStrings } from './strings';

/** One account of a tool, as the places that switch accounts draw it. */
export interface ToolAccount {
  readonly homeId: string;
  /** Its name, or its address half hidden, or what it is when the tool names neither. */
  readonly title: string;
  /** Its plan, in the tool's own words. */
  readonly plan: string | null;
  readonly ready: boolean;
  readonly inUse: boolean;
  /** An added account's own usage; the tool's own account's is the tool's figure. */
  readonly limits: ProviderLimits | null;
}

/**
 * The accounts of a tool, its own first; empty while it has only its own (a tool with one
 * account says nothing about accounts).
 */
export function useToolAccounts(provider: ProviderStatus | undefined): readonly ToolAccount[] {
  const s = useStrings(accountsStrings);
  const state = useAccounts();
  if (provider === undefined) return [];
  const homes = state.homes.filter((home) => home.providerId === provider.id && !home.removed);
  if (homes.length === 0) return [];
  const own = provider.account?.label ?? null;
  const addresses = [own, ...homes.map((home) => home.account)].filter(
    (entry): entry is string => entry !== null,
  );
  const inUse = inUseOf(state, provider.id);
  // The tool's own account as it stands, also while an added one makes the tool signed in.
  const ownReady = ownStatusOf(provider).state === 'ready';
  const title = (homeId: string, address: string | null, fallback: string): string =>
    nameOf(state.labels, provider.id, address ?? '', homeId) ??
    (address === null ? fallback : maskAddress(address, addresses));
  const added = (home: AccountHome): ToolAccount => ({
    homeId: home.id,
    title: title(home.id, home.account, s.addedAccount),
    plan: home.state === 'ready' ? home.plan : null,
    ready: home.state === 'ready',
    inUse: inUse === home.id,
    limits: home.limits,
  });
  return [
    {
      homeId: OWN_HOME,
      title: title(OWN_HOME, own, s.ownAccount),
      plan: ownReady ? (provider.account?.plan ?? null) : null,
      ready: ownReady,
      inUse: inUse === OWN_HOME,
      limits: null,
    },
    ...homes.map(added),
  ];
}

/**
 * Beside an account of a tool with more than one: "In use" on the one in use, Use on each other
 * that is signed in. Nothing for a tool with one account.
 */
export function UseControl({
  provider,
  homeId,
}: {
  readonly provider: ProviderStatus;
  readonly homeId: string;
}) {
  const s = useStrings(accountsStrings);
  const account = useToolAccounts(provider).find((entry) => entry.homeId === homeId);
  if (account === undefined) return null;
  if (account.inUse) {
    return (
      <span className="acc-in-use" data-in-use={homeId}>
        <Badge>{s.inUse}</Badge>
      </span>
    );
  }
  if (!account.ready) return null;
  return (
    <Button
      size={24}
      variant="outline"
      icon="arrow-left-right"
      data-use-account={homeId}
      onClick={() => void switchAccount(provider.id, homeId).catch(() => undefined)}
    >
      {s.use}
    </Button>
  );
}
