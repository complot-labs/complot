/**
 * Who is signed in to a tool, as the app names them: the person's own name for the account
 * first ("Main"), its half-hidden address after it. Rename stands in a small menu at the row's
 * end and edits the name in place: Enter keeps it, Escape leaves it as it was, an empty name
 * takes it away. The name is kept by the app, for this tool and this account.
 */
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { ACCOUNT_LABEL_MAX, OWN_HOME } from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { IconButton, Input, Menu, MenuItem } from '../../ui';
import { Address } from './Address';
import { nameOf } from './model';
import { rename, useAccounts } from './store';
import { accountsStrings } from './strings';
import './accounts.css';

/** The name a person gave this tool's account, or `null`: for any place that names the account. */
export function useAccountName(provider: ProviderStatus): string | null {
  const { labels } = useAccounts();
  return nameOf(labels, provider.id, provider.account?.label ?? '');
}

/** The name a person gave an added account of a tool, or `null`. */
export function useHomeName(
  providerId: string,
  homeId: string,
  address: string | null,
): string | null {
  const { labels } = useAccounts();
  return nameOf(labels, providerId, address ?? '', homeId);
}

/** Which account the row is about: the tool's own, or an added one (its home and address). */
interface Which {
  readonly homeId: string;
  readonly address: string | null;
}

function AccountName({
  provider,
  which,
  others,
  editing,
  onEditingChange,
  field,
}: {
  readonly provider: ProviderStatus;
  readonly which: Which;
  readonly others: readonly string[];
  readonly editing: boolean;
  readonly onEditingChange: (editing: boolean) => void;
  readonly field: RefObject<HTMLInputElement | null>;
}) {
  const s = useStrings(accountsStrings);
  const name = useHomeName(provider.id, which.homeId, which.address);
  const address = which.address;
  if (editing) {
    const keep = (text: string): void => {
      onEditingChange(false);
      if (text.trim() !== (name ?? '')) {
        void rename(provider.id, address ?? '', text, which.homeId).catch(() => undefined);
      }
    };
    return (
      <Input
        ref={field}
        autoFocus
        size={28}
        defaultValue={name ?? ''}
        placeholder={s.name}
        aria-label={s.nameOf(provider.name)}
        maxLength={ACCOUNT_LABEL_MAX}
        spellCheck={false}
        fieldClassName="acc-name-field"
        data-account-name-field=""
        onBlur={(event) => {
          // The menu that opened the field hands the focus back to its trigger as it closes,
          // sometimes after the field took it: the field keeps it then.
          const to = event.relatedTarget;
          if (
            to instanceof HTMLElement &&
            to.dataset.accountMenu === menuId(provider.id, which.homeId)
          ) {
            const input = event.currentTarget;
            requestAnimationFrame(() => input.focus());
            return;
          }
          keep(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onEditingChange(false);
          }
        }}
      />
    );
  }
  return (
    <span className="acc-name">
      {name !== null && (
        <span className="acc-name-label" data-account-name="">
          {name}
        </span>
      )}
      {address !== null && <Address providerId={provider.id} text={address} others={others} />}
    </span>
  );
}

function menuId(providerId: string, homeId: string): string {
  return homeId === OWN_HOME ? providerId : `${providerId}:${homeId}`;
}

/** At the row's end: what can be done with the account, one icon and a short label each. */
function AccountMenu({
  provider,
  homeId,
  onRename,
  field,
  items,
}: {
  readonly provider: ProviderStatus;
  readonly homeId: string;
  readonly onRename: () => void;
  readonly field: RefObject<HTMLInputElement | null>;
  readonly items?: ReactNode;
}) {
  const s = useStrings(accountsStrings);
  return (
    <Menu
      align="end"
      // Closing, the menu hands the focus to the name's field, not back to its trigger.
      finalFocus={field}
      trigger={
        <IconButton
          icon="ellipsis"
          label={s.more}
          size={24}
          tooltipSide="top"
          data-account-menu={menuId(provider.id, homeId)}
        />
      }
    >
      <MenuItem icon="pencil" onSelect={onRename}>
        {s.rename}
      </MenuItem>
      {items}
    </Menu>
  );
}

/**
 * The end of a signed-in tool's row: the account's name and address, what the row adds after
 * them (the plan), and the menu. While the name is edited the field takes the name's place.
 */
export function AccountEnd({
  provider,
  others,
  children,
  homeId = OWN_HOME,
  address,
  menu,
}: {
  readonly provider: ProviderStatus;
  readonly others: readonly string[];
  readonly children?: ReactNode;
  /** An added account: its home, and its address as the tool gave it. */
  readonly homeId?: string;
  readonly address?: string | null;
  /** More of the menu, after Rename. */
  readonly menu?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const which: Which = {
    homeId,
    address: address !== undefined ? address : (provider.account?.label ?? null),
  };
  return (
    <>
      <AccountName
        provider={provider}
        which={which}
        others={others}
        editing={editing}
        onEditingChange={setEditing}
        field={field}
      />
      {children}
      <AccountMenu
        provider={provider}
        homeId={homeId}
        onRename={() => setEditing(true)}
        field={field}
        items={menu}
      />
    </>
  );
}
