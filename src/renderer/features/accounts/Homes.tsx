/**
 * The accounts a person adds to a tool that can keep more than one (`HOME_TOOLS`): one row each
 * under the tool's own, with its name, its half-hidden address, its plan, and a menu (Rename,
 * Use for new threads, Remove). Add account makes a home for it inside the app's data folder and
 * starts the tool's own sign-in there; the line beside it says, once, what that home starts
 * without. A tool that keeps one account says so in one line and has no Add account.
 */
import { type ReactNode, useState } from 'react';
import { type AccountHome, canAddAccount, OWN_HOME } from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Badge, Button, MenuItem, SettingsRow, Spinner } from '../../ui';
import { confirm } from '../../ui/ConfirmDialog';
import { AccountEnd } from './AccountName';
import { SignInFlow } from './SignIn';
import {
  addAccount,
  removeAccount,
  setNewThreadsAccount,
  signIn,
  useAccounts,
  useHomes,
  useSignIn,
} from './store';
import { accountsStrings } from './strings';
import './accounts.css';

const ACTION = 24;

type Words = (typeof accountsStrings)['en'];

/** Why a tool has no Add account, in one line; `null` for a tool that has one or says nothing. */
export function oneAccountLine(provider: ProviderStatus, s: Words): string | null {
  switch (provider.id) {
    // The maker's own words: it keeps one signed-in account at a time.
    case 'antigravity':
      return s.oneAccount(provider.name);
    case 'cursor':
    case 'opencode':
      return s.noWay(provider.name);
    default:
      return null;
  }
}

/** "Use for new threads": in the menu of every account of a tool that has more than one. */
export function NewThreadsItem({
  providerId,
  homeId,
}: {
  readonly providerId: string;
  readonly homeId: string;
}) {
  const s = useStrings(accountsStrings);
  const { defaults } = useAccounts();
  if ((defaults[providerId] ?? OWN_HOME) === homeId) return null;
  return (
    <MenuItem
      icon="check"
      onSelect={() => void setNewThreadsAccount(providerId, homeId).catch(() => undefined)}
    >
      {s.useForNewThreads}
    </MenuItem>
  );
}

/** The badge on the account a tool's new threads use, when the tool has more than one. */
export function NewThreadsBadge({
  providerId,
  homeId,
}: {
  readonly providerId: string;
  readonly homeId: string;
}) {
  const s = useStrings(accountsStrings);
  const { defaults } = useAccounts();
  const homes = useHomes(providerId);
  if (homes.length === 0 || (defaults[providerId] ?? OWN_HOME) !== homeId) return null;
  return <Badge data-new-threads="">{s.forNewThreads}</Badge>;
}

function HomeRow({
  provider,
  home,
  others,
  onRemove,
  removing = false,
  usage,
}: {
  readonly provider: ProviderStatus;
  readonly home: AccountHome;
  readonly others: readonly string[];
  readonly onRemove: () => void;
  /** Its tool is signing it out. */
  readonly removing?: boolean;
  readonly usage?: (home: AccountHome) => ReactNode;
}) {
  const s = useStrings(accountsStrings);
  const current = useSignIn(provider.id, home.id);
  const [starting, setStarting] = useState(false);
  const menu = (
    <>
      {home.state === 'ready' && <NewThreadsItem providerId={provider.id} homeId={home.id} />}
      <MenuItem icon="trash" onSelect={onRemove}>
        {s.remove}
      </MenuItem>
    </>
  );
  return (
    <>
      <SettingsRow
        label={s.addedAccount}
        {...(home.state === 'error' && home.reason !== null ? { helper: home.reason } : {})}
      >
        <span className="acc-home" data-account-home={home.id} data-home-state={home.state}>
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
          <AccountEnd
            provider={provider}
            others={others}
            homeId={home.id}
            address={home.account}
            menu={menu}
          >
            {home.state === 'ready' && home.plan !== null && <Badge>{home.plan}</Badge>}
            {home.state === 'ready' && (
              <NewThreadsBadge providerId={provider.id} homeId={home.id} />
            )}
          </AccountEnd>
        </span>
      </SettingsRow>
      <SignInFlow provider={provider} homeId={home.id} />
      {home.state === 'ready' && usage?.(home)}
    </>
  );
}

/** Under a tool's own account: the ones the person added, and Add account (or why there is none). */
export function AddedAccounts({
  provider,
  others,
  usage,
}: {
  readonly provider: ProviderStatus;
  /** Every address the person is signed in with, so each half-hidden one tells itself apart. */
  readonly others: readonly string[];
  /** An added account's own usage, drawn as the tool's card draws its own. */
  readonly usage?: (home: AccountHome) => ReactNode;
}) {
  const s = useStrings(accountsStrings);
  const homes = useHomes(provider.id);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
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
          {...(usage === undefined ? {} : { usage })}
          removing={removing === home.id}
          onRemove={() => {
            setFailure(null);
            void (async () => {
              // The app's one confirmation, over Settings: what goes, and what stays.
              const yes = await confirm({
                title: s.removeTitle(provider.name),
                body: s.removeLine(provider.name),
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
        <span className="settings-note">{failure ?? s.addLine}</span>
      </div>
    </>
  );
}
