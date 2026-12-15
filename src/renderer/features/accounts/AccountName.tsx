/**
 * Who is signed in to a tool, as the app names them: the person's own name for the account
 * first ("Main"), its half-hidden address after it. Rename stands in a small menu at the row's
 * end and edits the name in place: Enter keeps it, Escape leaves it as it was, an empty name
 * takes it away. The name is kept by the app, for this tool and this account.
 */
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { ACCOUNT_LABEL_MAX } from '../../../shared/accounts';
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

function AccountName({
  provider,
  others,
  editing,
  onEditingChange,
  field,
}: {
  readonly provider: ProviderStatus;
  readonly others: readonly string[];
  readonly editing: boolean;
  readonly onEditingChange: (editing: boolean) => void;
  readonly field: RefObject<HTMLInputElement | null>;
}) {
  const s = useStrings(accountsStrings);
  const name = useAccountName(provider);
  const address = provider.account?.label ?? null;
  if (editing) {
    const keep = (text: string): void => {
      onEditingChange(false);
      if (text.trim() !== (name ?? '')) {
        void rename(provider.id, address ?? '', text).catch(() => undefined);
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
          if (to instanceof HTMLElement && to.dataset.accountMenu === provider.id) {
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

/** At the row's end: what can be done with the account, one icon and a short label each. */
function AccountMenu({
  provider,
  onRename,
  field,
}: {
  readonly provider: ProviderStatus;
  readonly onRename: () => void;
  readonly field: RefObject<HTMLInputElement | null>;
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
          data-account-menu={provider.id}
        />
      }
    >
      <MenuItem icon="pencil" onSelect={onRename}>
        {s.rename}
      </MenuItem>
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
}: {
  readonly provider: ProviderStatus;
  readonly others: readonly string[];
  readonly children?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <AccountName
        provider={provider}
        others={others}
        editing={editing}
        onEditingChange={setEditing}
        field={field}
      />
      {children}
      <AccountMenu provider={provider} onRename={() => setEditing(true)} field={field} />
    </>
  );
}
