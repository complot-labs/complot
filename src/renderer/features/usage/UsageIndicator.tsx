/**
 * The plan-usage ring: 14 px, filled to the most constrained window of a tool
 * (or of every tool), neutral until the warning share and the warning color
 * from there. Hover shows each window in the tool's own words; a click opens
 * Settings › Accounts at that tool. A tool that reports nothing has no ring.
 */
import './usage.css';
import { Popover as Base } from '@base-ui/react/popover';
import { useState } from 'react';
import type { ProviderLimits, ProviderStatus } from '../../../shared/sessions';
import { useLanguage, useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { Icon, Meter, Tooltip } from '../../ui';
import { cx } from '../../ui/cx';
import { clockText, durationText, percentText, valueText } from '../settings/data/usage-model';
import { openSettings } from '../settings/dialog-store';
import {
  clampPercent,
  mostConstrained,
  reported,
  type Staleness,
  staleness,
  toneOf,
  windowName,
} from './model';
import { refreshUsage, useUsage } from './store';
import { usageStrings } from './strings';

const R = 5.25;
const LENGTH = 2 * Math.PI * R;
/** Hover intent before the popover opens, and the grace to reach it. */
const OPEN_DELAY = 250;
const CLOSE_DELAY = 150;

export interface UsageIndicatorProps {
  /** One tool; every tool that reports usage when left out. */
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

export function UsageIndicator({ providerId, className }: UsageIndicatorProps) {
  const s = useStrings(usageStrings);
  const warnAt = useSetting('limits.warnAt');
  const { limits, providers } = useUsage();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const shown = (limits ?? []).filter(
    (entry) => reported(entry) && (providerId === undefined || entry.providerId === providerId),
  );
  const top = mostConstrained(shown);
  if (top === null) return null;

  const percent = clampPercent(top.window.usedPercent);
  const tone = toneOf(top.window.usedPercent, warnAt);
  const nameOf = (id: string) => providers?.find((provider) => provider.id === id)?.name ?? id;
  const label = shown.length === 1 ? s.usageOf(nameOf(top.providerId)) : s.usage;

  return (
    <Base.Root
      open={open}
      onOpenChange={(next, details) => {
        // A click goes to Settings; hovering and the keyboard show the popover.
        if (next && details.reason === 'trigger-press') return;
        if (next) {
          setNow(Date.now());
          refreshUsage(providerId ?? null);
        }
        setOpen(next);
      }}
    >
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
            data-icon-only=""
            aria-label={`${label} ${percentText(percent)}`}
            data-tone={tone}
            onClick={() => {
              setOpen(false);
              openSettings('accounts', top.providerId);
            }}
          />
        }
      >
        <Ring percent={percent} tone={tone} />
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
            aria-label={label}
          >
            <UsageList limits={shown} providers={providers} now={now} single={shown.length === 1} />
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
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

/** One row per window, grouped per tool when there are several. */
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
  const language = useLanguage();
  const warnAt = useSetting('limits.warnAt');
  return (
    <div className="usage-list">
      {limits.map((entry) => {
        const name = providers?.find((provider) => provider.id === entry.providerId)?.name;
        const stale = staleness(entry, now);
        return (
          <section key={entry.providerId} className="usage-tool">
            {/* An old figure says its age once, beside its tool: one grey line under each bar. */}
            <div className="usage-tool-head">
              <h3 className="usage-tool-name">
                {single ? s.usageOf(name ?? entry.providerId) : (name ?? entry.providerId)}
              </h3>
              {stale !== null && <UsageAge stale={stale} className="usage-age" />}
            </div>
            {entry.windows.map((window) => {
              const used = clampPercent(window.usedPercent);
              const reset =
                window.resetsAt !== null && window.resetsAt > now
                  ? s.resets(clockText(window.resetsAt, now, language))
                  : null;
              return (
                <div key={window.id} className="usage-row">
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
                    stale={stale !== null}
                    {...(reset === null
                      ? {}
                      : { valueText: `${valueText(used, language)}, ${reset}` })}
                  />
                  {reset !== null && (
                    <span className="usage-row-reset" data-numeric="">
                      {reset}
                    </span>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
