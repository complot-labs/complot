/**
 * The accounts a person adds to a tool that can keep more than one (`HOME_TOOLS`): one row each
 * under the tool's own, with its name, its half-hidden address, its plan, its mark in the choice
 * of the account in use, and a menu (Rename, Remove). Add account makes a folder for it inside
 * the app's data folder that holds only its sign-in (everything else is the tool's own home,
 * linked) and starts the tool's own sign-in there. A tool with a second store in its own home
 * instead (`STORE_TOOLS`, Antigravity) holds one added account there: once it exists, Add account
 * is absent, with no line. A tool that keeps one account says so in one line and has no Add
 * account.
 */
import { type ReactNode, useState } from 'react';
import {
  type AccountHome,
  canAddAccount,
  canAddAnother,
  STORE_TOOLS,
} from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Badge, Button, MenuItem, Spinner } from '../../ui';
import { confirm } from '../../ui/ConfirmDialog';
import { AccountRow } from './AccountName';
import type { ToolAccount } from './InUse';
import { SignInFlow } from './SignIn';
import { addAccount, removeAccount, signIn, useHomes, useSignIn } from './store';
import { accountsStrings } from './strings';
import './accounts.css';

const ACTION = 24;

type Words = (typeof accountsStrings)['en'];

/** Why a tool has no Add account, in one line; `null` for a tool that has one or says nothing. */
export function oneAccountLine(provider: ProviderStatus, s: Words): string | null {
  switch (provider.id) {
    case 'cursor':
    case 'opencode':
      return s.noWay(provider.name);
    default:
      return null;
  }
}

function HomeRow({
  provider,
  home,
  others,
  choice,
  tabStop,
  onRemove,
  removing = false,
  usage,
}: {
  readonly provider: ProviderStatus;
  readonly home: AccountHome;
  readonly others: readonly string[];
  readonly choice: ToolAccount | null;
  readonly tabStop: boolean;
  readonly onRemove: () => void;
  /** Its tool is signing it out. */
  readonly removing?: boolean;
  readonly usage?: (home: AccountHome) => ReactNode;
}) {
  const s = useStrings(accountsStrings);
  const current = useSignIn(provider.id, home.id);
  const [starting, setStarting] = useState(false);
  return (
    <>
      <AccountRow
        provider={provider}
        homeId={home.id}
        address={home.account}
        fallback={s.addedAccount}
        others={others}
        choice={choice}
        tabStop={tabStop}
        data={{ 'data-account-home': home.id, 'data-home-state': home.state }}
        menu={
          <MenuItem icon="trash" onSelect={onRemove}>
            {s.remove}
          </MenuItem>
        }
        end={
          <>
            {removing && <Spinner size={12} />}
            {home.state === 'checking' && (
              <span className="settings-quiet acc-checking">
                <Spinner size={12} />
                {s.checkingAccount}
              </span>
            )}
            {home.state === 'signedOut' && current === null && (
              <Button
                size={ACTION}
                variant="outline"
                loading={starting}
                data-sign-in={`${provider.id}:${home.id}`}
                onClick={() => {
                  setStarting(true);
                  void signIn(provider.id, home.id)
                    .catch(() => undefined)
                    .finally(() => setStarting(false));
                }}
              >
                {s.signIn}
              </Button>
            )}
            {home.state === 'signedOut' && <Badge tone="warn">{s.signedOut}</Badge>}
            {home.state === 'error' && <Badge tone="bad">{s.failed}</Badge>}
            {home.state === 'ready' && home.plan !== null && <Badge>{home.plan}</Badge>}
          </>
        }
      >
        {home.state === 'error' && home.reason !== null ? (
          <p className="settings-note">{home.reason}</p>
        ) : home.state === 'ready' ? (
          usage?.(home)
        ) : null}
      </AccountRow>
      <SignInFlow provider={provider} homeId={home.id} />
    </>
  );
}

/** Under a tool's own account: one row for each account the person added. */
export function AddedAccounts({
  provider,
  others,
  accounts,
  tabStop,
  usage,
}: {
  readonly provider: ProviderStatus;
  /** Every address the person is signed in with, so each half-hidden one tells itself apart. */
  readonly others: readonly string[];
  /** The tool's accounts in the choice (`useToolAccounts`). */
  readonly accounts: readonly ToolAccount[];
  /** The account whose mark Tab reaches. */
  readonly tabStop: string | null;
  /** An added account's own usage, drawn as the tool's own account draws its own. */
  readonly usage?: (home: AccountHome) => ReactNode;
}) {
  const s = useStrings(accountsStrings);
  const homes = useHomes(provider.id);
  const [removing, setRemoving] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (provider.state === 'notInstalled' || !canAddAccount(provider.id)) return null;
  const all = [
    ...others,
    ...homes.flatMap((home) => (home.account === null ? [] : [home.account])),
  ];
  return (
    <>
      {homes.map((home) => (
        <HomeRow
          key={home.id}
          provider={provider}
          home={home}
          others={all}
          choice={accounts.find((account) => account.homeId === home.id) ?? null}
          tabStop={tabStop === home.id}
          {...(usage === undefined ? {} : { usage })}
          removing={removing === home.id}
          onRemove={() => {
            setFailure(null);
            void (async () => {
              // The app's one confirmation, over Settings: what goes, and what stays.
              const yes = await confirm({
                title: s.removeTitle(provider.name),
                body: STORE_TOOLS.includes(provider.id)
                  ? s.removeStoreLine(provider.name)
                  : s.removeLine(provider.name),
                confirmLabel: s.remove,
                danger: true,
              });
              if (!yes) return;
              setRemoving(home.id);
              try {
                await removeAccount(home.id);
              } catch {
                setFailure(s.removeFailed);
              } finally {
                setRemoving(null);
              }
            })();
          }}
        />
      ))}
      {failure !== null && <p className="settings-block settings-note">{failure}</p>}
    </>
  );
}

/** At a tool's card's foot: Add account, or why the tool keeps one account. */
export function AddAccount({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(accountsStrings);
  const homes = useHomes(provider.id);
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (provider.state === 'notInstalled') return null;
  if (!canAddAccount(provider.id)) {
    const why = oneAccountLine(provider, s);
    return why === null ? null : (
      <p className="settings-block settings-note" data-one-account={provider.id}>
        {why}
      </p>
    );
  }
  // A tool with a second store holds one added account: then there is nothing to add.
  if (!canAddAnother(provider.id, homes)) return null;
  return (
    <div className="settings-block acc-add" data-add-account-block={provider.id}>
      <Button
        size={ACTION}
        variant="outline"
        icon="plus"
        loading={adding}
        data-add-account={provider.id}
        onClick={() => {
          setAdding(true);
          setFailure(null);
          void addAccount(provider.id)
            .catch(() => setFailure(s.addFailed))
            .finally(() => setAdding(false));
        }}
      >
        {s.addAccount}
      </Button>
      {failure !== null && <span className="settings-note">{failure}</span>}
    </div>
  );
}
