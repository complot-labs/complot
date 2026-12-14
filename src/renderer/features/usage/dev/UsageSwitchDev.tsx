import { useEffect, useState } from 'react';
import type { ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { PROVIDERS } from '../../../dev/composer/fixtures';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui';
import { limits, providers } from '../../settings/data/stores';
import { freezeUsage } from '../store';
import { UsageIndicator } from '../UsageIndicator';
import { type UsageDevWords, usageDevStrings } from './strings';

/**
 * The usage popover one tool at a time, over fixtures (`#/dev/usage/switch`):
 * six tools in the selector's order, each kind of tool there is (two windows,
 * one window at its limit, a figure that could not be read again, none
 * reported, signed out), one ring per tool, and the same with two tools.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ORDER = ['claude', 'codex', 'grok', 'opencode', 'antigravity', 'cursor'];

function tools(count: 'six' | 'two'): ProviderStatus[] {
  const kept = count === 'six' ? ORDER : ['claude', 'codex'];
  return kept.flatMap((id): ProviderStatus[] => {
    const provider = PROVIDERS.find((entry) => entry.id === id);
    if (provider === undefined) return [];
    const reports = ['claude', 'codex', 'grok'].includes(id);
    // Signed out, with no reason of its own: the app's words say it in either language.
    if (id === 'antigravity') {
      return [{ ...provider, state: 'signedOut', reason: null, capabilities: [] }];
    }
    return [
      {
        ...provider,
        state: 'ready',
        reason: null,
        version: provider.version ?? '1.0.0',
        account: { label: 'ada@example.com', plan: null },
        capabilities: reports
          ? [...provider.capabilities.filter((c) => c !== 'limits'), 'limits']
          : provider.capabilities.filter((c) => c !== 'limits'),
      },
    ];
  });
}

function usage(now: number, w: UsageDevWords): ProviderLimits[] {
  const nothing = (providerId: string, reason: string): ProviderLimits => ({
    providerId,
    account: null,
    state: 'unknown',
    windows: [],
    updatedAt: null,
    unavailable: reason,
  });
  return [
    {
      providerId: 'claude',
      account: null,
      state: 'ok',
      updatedAt: now - MINUTE,
      checkedAt: now - MINUTE,
      error: null,
      unavailable: null,
      windows: [
        {
          id: 'five_hour',
          label: '',
          usedPercent: 62,
          resetsAt: now + 2 * HOUR,
          durationMs: 5 * HOUR,
        },
        {
          id: 'seven_day',
          label: '',
          usedPercent: 31,
          resetsAt: now + 4 * DAY,
          durationMs: 7 * DAY,
        },
      ],
    },
    {
      providerId: 'codex',
      account: null,
      state: 'ok',
      updatedAt: now - 2 * HOUR,
      checkedAt: now - MINUTE,
      error: w.timedOut,
      unavailable: null,
      windows: [
        {
          id: 'primary',
          label: 'Monthly credits',
          usedPercent: 64,
          resetsAt: now + 9 * DAY,
          durationMs: 30 * DAY,
        },
      ],
    },
    {
      providerId: 'grok',
      account: null,
      state: 'reached',
      updatedAt: now - 2 * MINUTE,
      checkedAt: now - 2 * MINUTE,
      error: null,
      unavailable: null,
      windows: [
        {
          id: 'weekly',
          label: 'weekly credits',
          usedPercent: 100,
          resetsAt: now + DAY + 2 * HOUR,
          durationMs: 7 * DAY,
        },
      ],
    },
    nothing('opencode', w.opencode),
    nothing('antigravity', w.antigravity),
    nothing('cursor', w.cursor),
  ];
}

export function UsageSwitchDev() {
  const w = useStrings(usageDevStrings);
  const [count, setCount] = useState<'six' | 'two'>('six');
  const [list, setList] = useState<ProviderStatus[] | null>(null);
  useEffect(() => {
    const kept = tools(count);
    const ids = new Set(kept.map((entry) => entry.id));
    const figures = usage(Date.now(), w).filter((entry) => ids.has(entry.providerId));
    providers.freeze(kept);
    limits.freeze(figures);
    freezeUsage({ limits: figures, providers: kept });
    setList(kept);
  }, [w, count]);
  useEffect(() => () => freezeUsage(null), []);
  if (list === null) return null;
  return (
    <div className="flex flex-col gap-16 p-24 text-ui" data-usage-switch="">
      <p className="text-ink-3">
        Plan usage over fixtures, one tool at a time: nothing here was read from this computer.
      </p>
      <div className="flex flex-wrap gap-8">
        <Button
          size={28}
          variant={count === 'six' ? 'primary' : 'outline'}
          data-count="six"
          onClick={() => setCount('six')}
        >
          Six tools
        </Button>
        <Button
          size={28}
          variant={count === 'two' ? 'primary' : 'outline'}
          data-count="two"
          onClick={() => setCount('two')}
        >
          Two tools
        </Button>
      </div>
      {/* One ring per tool, each opening on its own: a figure, or the form that says none. */}
      <section key={count} className="flex items-center gap-16" data-usage-rings="">
        {list.map((entry) => (
          <UsageIndicator key={entry.id} providerId={entry.id} />
        ))}
      </section>
    </div>
  );
}
