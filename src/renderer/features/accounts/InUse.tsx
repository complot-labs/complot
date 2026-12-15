/**
 * One account in use per tool. A tool with more than one account lists them as one choice: a
 * round mark at the start of each account's row, filled on the one in use; the row itself, or
 * the mark, uses that account. The same in Settings › Accounts and in the usage popover over the
 * ring. The arrow keys move between the marks and Space or Enter uses the one reached: moving
 * alone never switches, because switching restarts the tool's open sessions of the other
 * account. Every new turn of the tool, in any conversation, agent or routine, runs on the one in
 * use. An account is named by the name the person gave it (added accounts only), else by its
 * address half hidden, never by the whole address.
 */
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from 'react';
import { type AccountHome, maskAddress, OWN_HOME } from '../../../shared/accounts';
import { ownStatusOf, type ProviderLimits, type ProviderStatus } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { accountName } from './model';
import { inUseOf, switchAccount, useAccounts } from './store';
import { accountsStrings } from './strings';
import './accounts.css';

/** One account of a tool, as the places that switch accounts draw it. */
export interface ToolAccount {
  readonly homeId: string;
  /** The name the person gave it: an added account's only. */
  readonly name: string | null;
  /** Its address as the tool gave it, whole: drawn half hidden. */
  readonly address: string | null;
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
  const account = (
    homeId: string,
    address: string | null,
    fallback: string,
  ): Pick<ToolAccount, 'homeId' | 'name' | 'address' | 'title' | 'inUse'> => {
    const name = accountName(state.labels, provider.id, homeId, address);
    return {
      homeId,
      name,
      address,
      title: name ?? (address === null ? fallback : maskAddress(address, addresses)),
      inUse: inUse === homeId,
    };
  };
  const added = (home: AccountHome): ToolAccount => ({
    ...account(home.id, home.account, s.addedAccount),
    plan: home.state === 'ready' ? home.plan : null,
    ready: home.state === 'ready',
    limits: home.limits,
  });
  return [
    {
      ...account(OWN_HOME, own, s.ownAccount),
      plan: ownReady ? (provider.account?.plan ?? null) : null,
      ready: ownReady,
      limits: null,
    },
    ...homes.map(added),
  ];
}

/** Uses this account of the tool for every new turn, everywhere; the one in use stays. */
export function chooseAccount(providerId: string, account: ToolAccount): void {
  if (account.inUse || !account.ready) return;
  void switchAccount(providerId, account.homeId).catch(() => undefined);
}

/** The mark the keys land on when the group is reached: the one in use, else the first usable. */
export function tabStop(accounts: readonly ToolAccount[]): string | null {
  const usable = accounts.filter((account) => account.ready);
  return (usable.find((account) => account.inUse) ?? usable[0])?.homeId ?? null;
}

/**
 * The round mark at the start of an account's row: filled on the one in use. An account that is
 * not signed in cannot be used: its place stays, empty, so the names keep one column.
 */
export function UseMark({
  account,
  tabStop: stop,
}: {
  readonly account: ToolAccount;
  /** The group's one stop for Tab. */
  readonly tabStop: boolean;
}) {
  if (!account.ready) return <span className="acc-mark" aria-hidden="true" />;
  return (
    <span className="acc-mark">
      {/* The click is the row's: it bubbles there, from the pointer and from Space or Enter. */}
      {/* biome-ignore lint/a11y/useSemanticElements: a native radio switches as the arrow keys move, and switching restarts the tool's open sessions; here moving never switches */}
      <button
        type="button"
        role="radio"
        aria-checked={account.inUse}
        aria-label={account.title}
        tabIndex={stop ? 0 : -1}
        data-stop={stop ? '' : undefined}
        className="ui-radio"
        data-checked={account.inUse ? '' : undefined}
        data-use-account={account.homeId}
      >
        {account.inUse && <span className="ui-radio-dot" />}
      </button>
    </span>
  );
}

/**
 * The end of an account's row in the choice: "In use" on the one in use; "Use" on each other
 * that can be, shown while the pointer is on its row or the keys are on its mark. Both words
 * stand in one place on every row, so it is as wide as the wider one everywhere and the plans
 * before it keep one column.
 */
export function UseWord({ account }: { readonly account: ToolAccount }) {
  const s = useStrings(accountsStrings);
  const state = account.inUse ? 'inUse' : account.ready ? 'use' : 'none';
  return (
    <span className="acc-use-word" data-state={state}>
      <span
        data-word="inUse"
        data-in-use={account.inUse ? account.homeId : undefined}
        aria-hidden={account.inUse ? undefined : 'true'}
      >
        {s.inUse}
      </span>
      <span data-word="use" aria-hidden="true">
        {s.use}
      </span>
    </span>
  );
}

/** The accounts of one tool as one choice: the arrow keys move between their marks. */
export function AccountChoice({
  provider,
  className,
  children,
}: {
  readonly provider: ProviderStatus;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const s = useStrings(accountsStrings);
  const group = useRef<HTMLDivElement>(null);
  // Inside a popover, while the focus is outside it, every stop is held at -1 and its own value
  // kept aside (`data-tabindex`) to put back when the focus comes in. A mark that became the stop
  // meanwhile (the pointer used another account) must be the one kept, or two marks are stops.
  useLayoutEffect(() => {
    for (const mark of group.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []) {
      if (mark.dataset.tabindex === undefined) continue;
      mark.dataset.tabindex = mark.dataset.stop === undefined ? '-1' : '0';
      mark.setAttribute('tabindex', '-1');
    }
  });
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={s.accountsOf(provider.name)}
      className={className}
      onKeyDown={moveAmongMarks}
    >
      {children}
    </div>
  );
}

const FORWARD = new Set(['ArrowDown', 'ArrowRight']);
const BACK = new Set(['ArrowUp', 'ArrowLeft']);

/** Moves the focus to the next or previous mark of the group; it uses nothing. */
function moveAmongMarks(event: KeyboardEvent<HTMLElement>): void {
  const { key } = event;
  if (!FORWARD.has(key) && !BACK.has(key) && key !== 'Home' && key !== 'End') return;
  const from = event.target;
  if (!(from instanceof HTMLElement) || from.getAttribute('role') !== 'radio') return;
  const marks = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = marks.indexOf(from);
  if (at < 0) return;
  const last = marks.length - 1;
  const next =
    key === 'Home'
      ? 0
      : key === 'End'
        ? last
        : FORWARD.has(key)
          ? at === last
            ? 0
            : at + 1
          : at === 0
            ? last
            : at - 1;
  event.preventDefault();
  marks[next]?.focus();
}

/**
 * A click anywhere on an account's row uses it, except on a control of its own (the address's
 * eye, the menu, Sign in, the name's field) and on what its menu opens elsewhere.
 */
export function onRowClick(event: MouseEvent<HTMLElement>, use: () => void): void {
  const target = event.target;
  if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
  const control = target.closest('button, a, input, textarea, [role="menuitem"]');
  if (control !== null && control.getAttribute('role') !== 'radio') return;
  use();
}
