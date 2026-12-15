/**
 * Which account a thread uses, for a tool with more than one (Settings → Accounts). Before the
 * thread begins: a pick, set to the account for new threads. After: a quiet mark, since a thread
 * keeps the account it began with. Nothing at all for a tool with one account.
 */
import { type AccountHome, maskAddress, OWN_HOME } from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { ChevronControl, Icon, Menu, MenuRadioGroup, MenuRadioItem } from '../../ui';
import './accounts.css';
import { nameOf } from './model';
import { pickHome, setAgentAccount, useAccounts, usePickedHome, useUsableHomes } from './store';
import { accountsStrings } from './strings';

type Words = (typeof accountsStrings)['en'];

/** What an account is called where there is no room to show its address whole. */
function titleOf(
  labels: ReturnType<typeof useAccounts>['labels'],
  providerId: string,
  homeId: string,
  address: string | null,
  others: readonly string[],
  fallback: string,
): string {
  const name = nameOf(labels, providerId, address ?? '', homeId);
  if (name !== null) return name;
  if (address !== null) return maskAddress(address, others);
  return fallback;
}

interface Choice {
  readonly homeId: string;
  readonly title: string;
}

function useChoices(provider: ProviderStatus, homes: readonly AccountHome[], s: Words): Choice[] {
  const { labels } = useAccounts();
  const own = provider.account?.label ?? null;
  const addresses = [own, ...homes.map((home) => home.account)].filter(
    (entry): entry is string => entry !== null,
  );
  return [
    {
      homeId: OWN_HOME,
      title: titleOf(labels, provider.id, OWN_HOME, own, addresses, s.ownAccount),
    },
    ...homes.map((home) => ({
      homeId: home.id,
      title: titleOf(labels, provider.id, home.id, home.account, addresses, s.addedAccount),
    })),
  ];
}

/** The composer's pick for a new thread; nothing while the tool has only its own account. */
export function AccountPick({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(accountsStrings);
  const homes = useUsableHomes(provider.id);
  const picked = usePickedHome(provider.id);
  const choices = useChoices(provider, homes, s);
  if (picked === null) return null;
  const current = choices.find((choice) => choice.homeId === picked) ?? choices[0];
  return (
    <Menu
      side="bottom"
      align="start"
      trigger={
        <ChevronControl
          size={24}
          icon="user"
          label={current?.title}
          aria-label={`${s.account}: ${current?.title ?? ''}`}
          data-control="account"
        />
      }
    >
      <MenuRadioGroup value={picked} onValueChange={(homeId) => pickHome(provider.id, homeId)}>
        {choices.map((choice) => (
          <MenuRadioItem key={choice.homeId} value={choice.homeId} icon="user">
            {choice.title}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Menu>
  );
}

/**
 * Which account an agent's conversations start in, for a tool with more than one: set for the
 * agent (a conversation that has begun keeps its own). Nothing for a tool with one account.
 */
export function AgentAccountPick({
  agentId,
  provider,
}: {
  readonly agentId: string;
  readonly provider: ProviderStatus;
}) {
  const s = useStrings(accountsStrings);
  const homes = useUsableHomes(provider.id);
  const { agentHomes, defaults } = useAccounts();
  const choices = useChoices(provider, homes, s);
  if (homes.length === 0) return null;
  const set = agentHomes[agentId];
  const live = (homeId: string | undefined): homeId is string =>
    homeId !== undefined && choices.some((choice) => choice.homeId === homeId);
  const value = live(set) ? set : live(defaults[provider.id]) ? defaults[provider.id] : OWN_HOME;
  const current = choices.find((choice) => choice.homeId === value) ?? choices[0];
  return (
    <Menu
      side="bottom"
      align="end"
      trigger={
        <ChevronControl
          size={24}
          icon="user"
          label={current?.title}
          aria-label={`${s.account}: ${current?.title ?? ''}`}
          data-control="agent-account"
        />
      }
    >
      <MenuRadioGroup
        value={value ?? OWN_HOME}
        onValueChange={(homeId) =>
          void setAgentAccount(agentId, provider.id, homeId).catch(() => undefined)
        }
      >
        {choices.map((choice) => (
          <MenuRadioItem key={choice.homeId} value={choice.homeId} icon="user">
            {choice.title}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Menu>
  );
}

/**
 * The account a thread that has begun uses, when its tool has more than one; a removed one says
 * so (the thread stays to read; the host refuses a new message with the reason).
 */
export function AccountMark({
  provider,
  threadId,
}: {
  readonly provider: ProviderStatus;
  readonly threadId: string;
}) {
  const s = useStrings(accountsStrings);
  const { homes, threadHomes } = useAccounts();
  const mine = homes.filter((home) => home.providerId === provider.id);
  const homeId = threadHomes[threadId];
  const choices = useChoices(
    provider,
    mine.filter((home) => !home.removed),
    s,
  );
  if (homeId === undefined) return null;
  const home = mine.find((entry) => entry.id === homeId);
  if (home?.removed === true) {
    return (
      <span className="acc-mark" data-account-mark="removed" role="status">
        <Icon name="triangle-alert" size={12} />
        {s.removedAccount(provider.name)}
      </span>
    );
  }
  // A tool with one account says nothing about it.
  if (mine.every((entry) => entry.removed)) return null;
  const title = choices.find((choice) => choice.homeId === homeId)?.title ?? s.ownAccount;
  return (
    <span className="acc-mark" data-account-mark={homeId}>
      <Icon name="user" size={12} />
      {title}
    </span>
  );
}
