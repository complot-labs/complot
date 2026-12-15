/**
 * One account of a tool, as Settings › Accounts draws it: one row under the tool's head. Its
 * name leads (an added account's, when the person gave it one) with its half-hidden address on
 * the line under it, or its address alone leads when it has no name: the two never share a line.
 * At the row's end its plan, then "In use" and, on an added account, a menu with Rename and
 * Remove. The tool's own account has no menu: it reads as the account it is. Rename edits the
 * name in place: Enter keeps it, Escape leaves it as it was, an empty name takes it away. Under
 * the row's first line: what more it says (its usage, why it cannot be used).
 */
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { ACCOUNT_LABEL_MAX } from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { IconButton, Input, Menu, MenuItem } from '../../ui';
import { cx } from '../../ui/cx';
import { Address } from './Address';
import { chooseAccount, onRowClick, type ToolAccount, UseMark, UseWord } from './InUse';
import { accountName, canRename } from './model';
import { rename, useAccounts } from './store';
import { accountsStrings } from './strings';
import './accounts.css';

/** The field that takes the name's place while it is edited. */
function NameField({
  provider,
  homeId,
  address,
  name,
  field,
  onDone,
}: {
  readonly provider: ProviderStatus;
  readonly homeId: string;
  readonly address: string | null;
  readonly name: string | null;
  readonly field: RefObject<HTMLInputElement | null>;
  readonly onDone: () => void;
}) {
  const s = useStrings(accountsStrings);
  const keep = (text: string): void => {
    onDone();
    if (text.trim() !== (name ?? '')) {
      void rename(provider.id, address ?? '', text, homeId).catch(() => undefined);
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
        if (to instanceof HTMLElement && to.dataset.accountMenu === menuId(provider.id, homeId)) {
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
          onDone();
        }
      }}
    />
  );
}

function menuId(providerId: string, homeId: string): string {
  return `${providerId}:${homeId}`;
}

/** At an added account's end: Rename, then what the row adds (Remove). One icon and a label each. */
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

export interface AccountRowProps {
  readonly provider: ProviderStatus;
  readonly homeId: string;
  /** Its address as the tool gave it; `null` when the tool names none. */
  readonly address: string | null;
  /** What the row is called when it has neither a name nor an address: "Own account" by default. */
  readonly fallback?: string;
  /** Every address the person is signed in with, so each half-hidden one tells itself apart. */
  readonly others: readonly string[];
  /** In a tool with more than one account: this account, with its mark and the row's click. */
  readonly choice?: ToolAccount | null;
  /** Its mark is the one Tab reaches in the choice. */
  readonly tabStop?: boolean;
  /** Before "In use" at the row's end: the plan, a state, Sign in. */
  readonly end?: ReactNode;
  /** An added account's menu, after Rename. */
  readonly menu?: ReactNode;
  /** Under the first line: its usage, its reason. */
  readonly children?: ReactNode;
  readonly className?: string;
  /** Marks for the row (`data-*`). */
  readonly data?: Readonly<Record<`data-${string}`, string | undefined>>;
}

/** One account's row. */
export function AccountRow({
  provider,
  homeId,
  address,
  fallback: called,
  others,
  choice = null,
  tabStop = false,
  end,
  menu,
  children,
  className,
  data,
}: AccountRowProps) {
  const s = useStrings(accountsStrings);
  const { labels } = useAccounts();
  const fallback = called ?? (canRename(homeId) ? s.addedAccount : s.ownAccount);
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const renameable = canRename(homeId);
  const name = accountName(labels, provider.id, homeId, address);
  const shown =
    address === null ? null : <Address providerId={provider.id} text={address} others={others} />;
  // The name leads; the address takes the second line under a name, or the first without one.
  const title = editing ? (
    <NameField
      provider={provider}
      homeId={homeId}
      address={address}
      name={name}
      field={field}
      onDone={() => setEditing(false)}
    />
  ) : name !== null ? (
    <span className="acc-row-name" data-account-name="">
      {name}
    </span>
  ) : (
    (shown ?? <span className="acc-row-name">{fallback}</span>)
  );
  const under = shown !== null && (name !== null || editing);
  // An account that can be used and is not in use yet: a click on its row uses it.
  const pick = choice?.ready && !choice.inUse ? choice : null;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the round mark in it is the control; the row only widens where a click lands
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keys reach the mark, which is a button
    <div
      className={cx('acc-row', className)}
      data-choice={choice === null ? undefined : ''}
      data-usable={pick === null ? undefined : ''}
      onClick={
        pick === null
          ? undefined
          : (event) => onRowClick(event, () => chooseAccount(provider.id, pick))
      }
      {...data}
    >
      {choice !== null && <UseMark account={choice} tabStop={tabStop} />}
      <span className="acc-row-title">{title}</span>
      {under && <span className="acc-row-address">{shown}</span>}
      <div className="acc-row-end">
        {end}
        {choice !== null && <UseWord account={choice} />}
        {!renameable && choice !== null && <span className="acc-menu-place" aria-hidden="true" />}
        {renameable && (
          <AccountMenu
            provider={provider}
            homeId={homeId}
            onRename={() => setEditing(true)}
            field={field}
            items={menu}
          />
        )}
      </div>
      {children !== undefined && children !== null && children !== false && (
        <div className="acc-row-more">{children}</div>
      )}
    </div>
  );
}
