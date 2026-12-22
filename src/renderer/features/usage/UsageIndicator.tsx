/**
 * The plan-usage ring: 14 px, filled to the fullest window of one tool: the
 * tool of the chat it sits in, else the most constrained tool. Hovering it, or
 * reaching it with the keyboard, opens that tool's usage, with a row of every
 * tool's mark (the composer's selector's tools, in its order) to look at the
 * others with something to show; a press keeps that box open, and the next
 * one closes it. A tool with nothing to show (no usage reported, or not ready) has no
 * ring; while its figure is being read and another tool has one, the ring
 * says so with dots; while no tool has a figure, there is no ring. The ring reads the
 * account in use; a tool with more than one account shows each one in the popover, its plan and
 * its own usage, the one in use marked and Use on the others. The popover is as tall as what
 * the chosen tool shows, and its row of marks stands at the edge it hangs from.
 */
import './usage.css';
import { Popover as Base } from '@base-ui/react/popover';
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { OWN_HOME } from '../../../shared/accounts';
import type { LimitWindow, ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import { useLanguage, useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { Icon, Meter, Tooltip } from '../../ui';
import { cx } from '../../ui/cx';
import {
  AccountChoice,
  chooseAccount,
  onRowClick,
  type ToolAccount,
  tabStop,
  UseMark,
  UseWord,
  useToolAccounts,
} from '../accounts/InUse';
import { useInToolOrder, useInUseLimits } from '../accounts/store';
import { ToolTab } from '../composer/controls/ToolTab';
import { clockText, durationText, percentText, valueText } from '../settings/data/usage-model';
import { clampPercent, type Staleness, staleness, toneOf, windowName } from './model';
import { refreshUsage, USAGE_PERIOD_MS, useUsage } from './store';
import { usageStrings } from './strings';
import {
  openOn,
  pressed,
  type RingHold,
  ringOf,
  ringOpenChange,
  rowPlace,
  toolRow,
  toolUsage,
  underName,
} from './switch';

const R = 5.25;
const LENGTH = 2 * Math.PI * R;
/** Hover intent before the popover opens, and the grace to reach it. */
const OPEN_DELAY = 250;
const CLOSE_DELAY = 150;
/** Resting the pointer on a mark this long chooses it; crossing the row chooses nothing. */
export const REST_MS = 200;

export interface UsageIndicatorProps {
  /** The tool of the chat it sits in; the most constrained tool when left out. */
  readonly providerId?: string;
  readonly className?: string;
}

function Ring({ percent, tone }: { readonly percent: number; readonly tone: string }) {
  return (
    <svg
      className="ui-ring"
      viewBox="0 0 14 14"
      fill="none"
      strokeWidth="1.75"
      aria-hidden="true"
      data-tone={tone}
    >
      <circle cx="7" cy="7" r={R} />
      <circle
        cx="7"
        cy="7"
        r={R}
        strokeLinecap="round"
        strokeDasharray={`${(LENGTH * percent) / 100} ${LENGTH}`}
        opacity={percent === 0 ? 0 : 1}
      />
    </svg>
  );
}

/** Its tool's figure is being read: a ring of dots, which no share fills, so it never reads as 0 %. */
function ReadingRing() {
  return (
    <svg
      className="ui-ring usage-ring-reading"
      viewBox="0 0 14 14"
      fill="none"
      strokeWidth="1.75"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r={R} strokeLinecap="round" strokeDasharray={`0 ${LENGTH / 12}`} />
    </svg>
  );
}

export function UsageIndicator({ providerId, className }: UsageIndicatorProps) {
  const s = useStrings(usageStrings);
  const warnAt = useSetting('limits.warnAt');
  const usage = useUsage();
  const providers = usage.providers;
  // The figure of each tool's account in use.
  const limits = useInUseLimits(usage.limits);
  const [open, setOpen] = useState(false);
  /** What the last press on the ring asked for. */
  const hold = useRef<RingHold>('free');
  const [now, setNow] = useState(() => Date.now());
  // The tool chosen in the row: it lasts while the popover is open and is stored nowhere.
  const [chosen, setChosen] = useState<string | null>(null);

  const home = openOn(providerId, providers, limits);
  // A tool with more than one account shows them all: its ring is there for the one in use.
  const several = useToolAccounts(providers?.find((entry) => entry.id === home)).length > 1;
  const ring = ringOf(home, providers, limits, warnAt, several);
  if (home === null || ring === null) return null;

  const nameOf = (id: string) => providers?.find((provider) => provider.id === id)?.name ?? id;
  const label = s.usageOf(nameOf(home));
  const read = toolUsage(home, providers, limits);
  const said =
    ring.kind === 'figure'
      ? `${label} ${percentText(ring.percent)}`
      : // Being read: its name once, then the rest of its line ("Claude: Reading usage…").
        `${nameOf(home)}: ${underName(
          read.kind === 'reading' ? (read.failed ?? s.reading) : several ? s.notKnown : s.reading,
          nameOf(home),
        )}`;

  const show = (): void => {
    setNow(Date.now());
    setChosen(null);
    // Opening reads the tool it opens on, as the host allows (a minute when not asked sooner).
    refreshUsage(home);
    setOpen(true);
  };

  const hide = (): void => {
    hold.current = 'free';
    setOpen(false);
  };

  const choose = (id: string): void => {
    setChosen(id);
    setNow(Date.now());
    // What is stored shows at once; a figure older than the slow timer's is read again.
    if (toolUsage(id, providers, limits).kind !== 'nothing') refreshUsage(id, USAGE_PERIOD_MS);
  };

  return (
    <Base.Root open={open} onOpenChange={ringOpenChange(open, show, hide, () => hold.current)}>
      <Base.Trigger
        openOnHover
        delay={OPEN_DELAY}
        closeDelay={CLOSE_DELAY}
        render={
          <button
            type="button"
            className={cx('ui-btn usage-indicator', className)}
            data-variant="quiet"
            data-size="24"
            // A figure has its percent beside it: a bare ring read as a loader that never ends.
            data-icon-only={ring.kind === 'figure' ? undefined : ''}
            aria-label={said}
            data-tone={ring.kind === 'figure' ? ring.tone : undefined}
            data-figure={ring.kind === 'reading' ? 'reading' : undefined}
            data-provider={home}
            onKeyUp={(event) => {
              // Reached with Tab (its key comes up here), it opens as hover does; focus that comes
              // back to it on Escape or from Settings does not.
              if (event.key === 'Tab' && !open) show();
            }}
            onPointerLeave={() => {
              if (hold.current === 'shut') hold.current = 'free';
            }}
            onClick={() => {
              const next = pressed(open, hold.current);
              if (next === 'shut') setOpen(false);
              else if (!open) show();
              hold.current = next;
            }}
          />
        }
      >
        {ring.kind === 'figure' ? (
          <>
            <Ring percent={ring.percent} tone={ring.tone} />
            <span className="usage-indicator-figure" data-numeric="" aria-hidden="true">
              {percentText(ring.percent)}
            </span>
          </>
        ) : (
          <ReadingRing />
        )}
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={8}
        >
          <Base.Popup
            className="ui-popover ui-glass usage-popover"
            data-weight="thick"
            aria-label={s.usage}
            // The ring keeps the focus when it opens: Tab walks into the row, Tab again past it.
            initialFocus={false}
            render={(props, state) => {
              const place = rowPlace(state.side);
              return (
                <div {...props} data-row={place.edge}>
                  <UsageSwitch
                    providers={providers}
                    limits={limits}
                    shown={chosen ?? home}
                    now={now}
                    tipSide={place.tip}
                    // What the box opens on comes in with the box; a tool chosen after fades in.
                    entering={chosen !== null}
                    onChoose={choose}
                    onLeave={hide}
                  />
                </div>
              );
            }}
          />
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

/**
 * The popover's body: the row of tools and the chosen tool's usage, alone. The
 * box is as tall as what that tool shows: choosing another changes its height
 * in one step, and what it holds fades in.
 */
export function UsageSwitch({
  providers,
  limits,
  shown,
  now,
  tipSide,
  entering,
  onChoose,
  onLeave,
}: {
  readonly providers: readonly ProviderStatus[] | undefined;
  readonly limits: readonly ProviderLimits[] | undefined;
  readonly shown: string;
  readonly now: number;
  /** Where a mark's name opens: away from the box, over nothing being read. */
  readonly tipSide: 'top' | 'bottom';
  /** The tool was chosen in the open box: its usage fades in. */
  readonly entering: boolean;
  readonly onChoose: (providerId: string) => void;
  /** The person went to Settings from inside it. */
  readonly onLeave: () => void;
}) {
  const base = useId();
  // In the order of Settings › Accounts: a tool signed in before one that is not.
  const row = useInToolOrder(toolRow(providers, limits));
  const tabbed = row.length > 0;
  return (
    <>
      {tabbed && (
        <ToolRow
          tools={row}
          shown={shown}
          base={base}
          tipSide={tipSide}
          onChoose={onChoose}
          onLeave={onLeave}
        />
      )}
      <div
        // One tool at a time is laid out: a tool that is not shown takes no room.
        key={shown}
        id={`${base}-panel-${shown}`}
        className="usage-panel"
        data-provider={shown}
        data-shown=""
        data-enter={entering ? '' : undefined}
        {...(tabbed ? { role: 'tabpanel', 'aria-labelledby': `${base}-tab-${shown}` } : {})}
      >
        <ToolPanel providerId={shown} providers={providers} limits={limits} now={now} />
      </div>
    </>
  );
}

/** The tools' marks: a click chooses, resting the pointer chooses, the arrows choose. */
function ToolRow({
  tools,
  shown,
  base,
  tipSide,
  onChoose,
  onLeave,
}: {
  readonly tools: readonly ProviderStatus[];
  readonly shown: string;
  readonly base: string;
  readonly tipSide: 'top' | 'bottom';
  readonly onChoose: (providerId: string) => void;
  /** Closes the popover. */
  readonly onLeave: () => void;
}) {
  const s = useStrings(usageStrings);
  const resting = useRef<number | null>(null);
  const tabs = useRef(new Map<string, HTMLButtonElement>());
  const cancel = (): void => {
    if (resting.current !== null) window.clearTimeout(resting.current);
    resting.current = null;
  };
  // A rest that has not chosen yet ends with the row.
  useEffect(
    () => () => {
      if (resting.current !== null) window.clearTimeout(resting.current);
    },
    [],
  );
  // While the focus is outside the popover, its portal holds every stop inside it at -1 and
  // keeps each one's own value (`data-tabindex`) to put back when the focus comes in. A mark
  // chosen by the pointer meanwhile would get its stop at once and the old mark its kept one
  // back: two stops in the row. What is kept, and held, follows the chosen mark instead.
  useLayoutEffect(() => {
    const nodes = [...tabs.current];
    if (!nodes.some(([, node]) => node.dataset.tabindex !== undefined)) return;
    for (const [id, node] of nodes) {
      node.dataset.tabindex = id === shown ? '0' : '-1';
      node.setAttribute('tabindex', '-1');
    }
  }, [shown]);

  // A focused mark shows its name, and that tip takes Escape at the mark: the popover steps
  // aside for it and only the tip closed. The row takes Escape first and closes the popover
  // itself, the tip with it: one Escape, as anywhere else in the popover.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
    onLeave();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const at = Math.max(
      0,
      tools.findIndex((tool) => tool.id === shown),
    );
    const last = tools.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? at === last
          ? 0
          : at + 1
        : event.key === 'ArrowLeft'
          ? at === 0
            ? last
            : at - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : -1;
    const tool = tools[next];
    if (tool === undefined) return;
    event.preventDefault();
    cancel();
    onChoose(tool.id);
    tabs.current.get(tool.id)?.focus();
  };

  return (
    <div
      className="usage-tools"
      role="tablist"
      aria-label={s.usage}
      onKeyDown={onKeyDown}
      onKeyDownCapture={onKeyDownCapture}
    >
      {tools.map((tool) => (
        <ToolTab
          key={tool.id}
          ref={(node) => {
            if (node === null) tabs.current.delete(tool.id);
            else tabs.current.set(tool.id, node);
          }}
          tool={tool}
          selected={tool.id === shown}
          // Its name on hover, as the composer's rail says it: the mark alone does not name it.
          tipSide={tipSide}
          id={`${base}-tab-${tool.id}`}
          // Only the chosen tool's usage is there to name.
          aria-controls={tool.id === shown ? `${base}-panel-${tool.id}` : undefined}
          tabIndex={tool.id === shown ? 0 : -1}
          onClick={() => {
            cancel();
            onChoose(tool.id);
          }}
          onPointerEnter={() => {
            cancel();
            if (tool.id === shown) return;
            resting.current = window.setTimeout(() => {
              resting.current = null;
              onChoose(tool.id);
            }, REST_MS);
          }}
          onPointerLeave={cancel}
        />
      ))}
    </div>
  );
}

/** One tool, as one tool reads: its name, its windows, its age; or that they are being read. */
function ToolPanel({
  providerId,
  providers,
  limits,
  now,
}: {
  readonly providerId: string;
  readonly providers: readonly ProviderStatus[] | undefined;
  readonly limits: readonly ProviderLimits[] | undefined;
  readonly now: number;
}) {
  const s = useStrings(usageStrings);
  // The tool's own account's figure, as it came (the ring's list carries the one in use).
  const ownLimits = useUsage().limits;
  const provider = providers?.find((entry) => entry.id === providerId);
  const read = toolUsage(providerId, providers, limits);
  const stale = read.kind === 'figure' ? staleness(read.limits, now) : null;
  // The popover is about usage: the title is the tool's name, and each line under it says the
  // rest once, never the name again.
  const name = provider?.name ?? providerId;
  const accounts = useToolAccounts(provider);
  if (provider !== undefined && accounts.length > 1) {
    const stop = tabStop(accounts);
    return (
      <section className="usage-tool">
        <div className="usage-tool-head">
          <h3 className="usage-tool-name">{name}</h3>
        </div>
        <AccountChoice provider={provider} className="usage-accounts">
          {accounts.map((account) => (
            <AccountBlock
              key={account.homeId}
              provider={provider}
              account={account}
              tabStop={stop === account.homeId}
              // The tool's own account's figure is the tool's, as it came; an added one's is its own.
              limits={
                account.homeId === OWN_HOME
                  ? ownLimits?.find((entry) => entry.providerId === providerId)
                  : (account.limits ?? undefined)
              }
              now={now}
            />
          ))}
        </AccountChoice>
      </section>
    );
  }
  return (
    <section className="usage-tool">
      {/* An old figure says its age once, beside its tool: one grey line under each bar. */}
      <div className="usage-tool-head">
        <h3 className="usage-tool-name">{name}</h3>
        {stale !== null && <UsageAge stale={stale} className="usage-age" />}
      </div>
      {read.kind === 'figure' &&
        read.limits.windows.map((window) => (
          <WindowRow key={window.id} window={window} stale={stale !== null} now={now} />
        ))}
      {read.kind === 'reading' && (
        <p className="usage-note">{underName(read.failed ?? s.reading, name)}</p>
      )}
    </section>
  );
}

/**
 * One account of a tool with more than one, as its row in Settings › Accounts reads: the round
 * mark, its name or half-hidden address, its plan, "In use", and its windows under them; or, when
 * its figure is not here, one short line that says so.
 */
function AccountBlock({
  provider,
  account,
  tabStop: stop,
  limits,
  now,
}: {
  readonly provider: ProviderStatus;
  readonly account: ToolAccount;
  readonly tabStop: boolean;
  readonly limits: ProviderLimits | undefined;
  readonly now: number;
}) {
  const s = useStrings(usageStrings);
  const shown = limits !== undefined && limits.windows.length > 0 ? limits : null;
  const stale = shown === null ? null : staleness(shown, now);
  const line = !account.ready
    ? s.signedOut
    : shown !== null
      ? null
      : (limits?.unavailable ?? limits?.error ?? s.notKnown);
  const usable = account.ready && !account.inUse;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the round mark in it is the control; the block only widens where a click lands
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keys reach the mark, which is a button
    <div
      className="usage-account"
      data-account-block={account.homeId}
      data-usable={usable ? '' : undefined}
      onClick={
        usable ? (event) => onRowClick(event, () => chooseAccount(provider.id, account)) : undefined
      }
    >
      <UseMark account={account} tabStop={stop} />
      <span className="usage-account-name">{account.title}</span>
      <span className="usage-account-end">
        {account.plan !== null && <span className="usage-account-plan">{account.plan}</span>}
        <UseWord account={account} />
      </span>
      <div className="usage-account-more">
        {stale !== null && <UsageAge stale={stale} className="usage-age" />}
        {shown?.windows.map((window) => (
          <WindowRow key={window.id} window={window} stale={stale !== null} now={now} />
        ))}
        {line !== null && <p className="usage-note">{line}</p>}
      </div>
    </div>
  );
}

/** One window: its name and figure, its bar, and when it resets. */
function WindowRow({
  window,
  stale,
  now,
}: {
  readonly window: LimitWindow;
  readonly stale: boolean;
  readonly now: number;
}) {
  const s = useStrings(usageStrings);
  const language = useLanguage();
  const warnAt = useSetting('limits.warnAt');
  const used = clampPercent(window.usedPercent);
  const reset =
    window.resetsAt !== null && window.resetsAt > now
      ? s.resets(clockText(window.resetsAt, now, language))
      : null;
  return (
    <div className="usage-row">
      <div className="usage-row-head">
        <span className="usage-row-name">{windowName(window, s)}</span>
        <span
          className="usage-row-percent"
          data-numeric=""
          data-tone={window.usedPercent >= 100 ? 'bad' : undefined}
        >
          {valueText(window.usedPercent, language)}
        </span>
      </div>
      <Meter
        value={used}
        label={windowName(window, s)}
        tone={toneOf(window.usedPercent, warnAt)}
        stale={stale}
        {...(reset === null ? {} : { valueText: `${valueText(used, language)}, ${reset}` })}
      />
      {reset !== null && (
        <span className="usage-row-reset" data-numeric="">
          {reset}
        </span>
      )}
    </div>
  );
}

/**
 * "As of 2 h ago": under a tool whose figure is old enough to doubt, or was not
 * read again; why it was not is on hover. Shared by the popover and Settings.
 */
export function UsageAge({
  stale,
  className,
}: {
  readonly stale: Staleness;
  readonly className: string;
}) {
  const s = useStrings(usageStrings);
  const language = useLanguage();
  const ago = durationText(stale.ageMs, language);
  if (stale.error === null) {
    return (
      <span className={className} data-numeric="" data-usage-age="">
        {s.asOf(ago)}
      </span>
    );
  }
  return (
    // Beside the line, never above it: above, it covered the bar and the figure it explains.
    <Tooltip label={stale.error} side="right">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows why, as hover does */}
      <span className={className} data-numeric="" data-usage-age="" data-failed="" tabIndex={0}>
        {s.asOfFailed(ago)}
        {/* The reason is on hover: the glyph says there is one. */}
        <Icon name="info" size={12} />
      </span>
    </Tooltip>
  );
}

/** Every tool with a figure, one after another (development pages). */
export function UsageList({
  limits,
  providers,
  now,
  single,
}: {
  readonly limits: readonly ProviderLimits[];
  readonly providers: readonly ProviderStatus[] | undefined;
  readonly now: number;
  readonly single: boolean;
}) {
  const s = useStrings(usageStrings);
  return (
    <div className="usage-list">
      {limits.map((entry) => {
        const name = providers?.find((provider) => provider.id === entry.providerId)?.name;
        const stale = staleness(entry, now);
        return (
          <section key={entry.providerId} className="usage-tool">
            <div className="usage-tool-head">
              <h3 className="usage-tool-name">
                {single ? s.usageOf(name ?? entry.providerId) : (name ?? entry.providerId)}
              </h3>
              {stale !== null && <UsageAge stale={stale} className="usage-age" />}
            </div>
            {entry.windows.map((window) => (
              <WindowRow key={window.id} window={window} stale={stale !== null} now={now} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
