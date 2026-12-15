import { useEffect, useState } from 'react';
import type { ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { PROVIDERS } from '../../../dev/composer/fixtures';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui';
import { limits, providers } from '../../settings/data/stores';
import { openSettings } from '../../settings/dialog-store';
import { reported } from '../model';
import { freezeUsage } from '../store';
import { UsageIndicator, UsageList } from '../UsageIndicator';
import { UsageWarning } from '../UsageWarning';
import { type UsageDevWords, usageDevStrings } from './strings';

/**
 * Plan usage in every state it can be in, over fixtures (`#/dev/usage`): two
 * windows and one kept for a model (Claude Code), a window near its limit
 * (Claude Code's 5-hour), one at its limit (Grok), a figure that could not be
 * read again (Codex), windows per model group (Antigravity), and the tools
 * that report nothing, one of them holding the sentence it refused a turn
 * with (OpenCode). Settings › Accounts, the ring, its popover and the
 * composer's warning read the same records.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function tools(): ProviderStatus[] {
  const plan: Readonly<Record<string, string>> = {
    claude: 'Claude Ultra',
    codex: 'Plus',
    grok: 'Premium',
    opencode: '',
    antigravity: '',
    cursor: '',
  };
  // The tools with a figure first, then the two that report none, side by side.
  const order = ['claude', 'codex', 'grok', 'antigravity', 'opencode', 'cursor'];
  const rank = (id: string): number => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...PROVIDERS]
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((provider) => {
      const reports = ['claude', 'codex', 'grok', 'antigravity'].includes(provider.id);
      return {
        ...provider,
        state: 'ready',
        reason: null,
        version: provider.version ?? '1.0.0',
        account: { label: 'ada@example.com', plan: plan[provider.id] || null },
        capabilities: reports
          ? [...provider.capabilities.filter((c) => c !== 'limits'), 'limits']
          : provider.capabilities.filter((c) => c !== 'limits'),
      };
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
      state: 'warning',
      updatedAt: now - MINUTE,
      checkedAt: now - MINUTE,
      error: null,
      unavailable: null,
      windows: [
        {
          id: 'five_hour',
          label: '',
          usedPercent: 91,
          resetsAt: now + 48 * MINUTE,
          durationMs: 5 * HOUR,
        },
        {
          id: 'seven_day',
          label: '',
          usedPercent: 37,
          resetsAt: now + 5 * DAY,
          durationMs: 7 * DAY,
        },
        {
          id: 'seven_day_fable',
          label: 'Weekly Fable',
          usedPercent: 5,
          resetsAt: now + 5 * DAY,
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
          label: 'Weekly limit',
          usedPercent: 100,
          resetsAt: now + DAY + 2 * HOUR,
          durationMs: 7 * DAY,
        },
      ],
    },
    {
      providerId: 'antigravity',
      account: null,
      state: 'ok',
      updatedAt: now - 3 * MINUTE,
      checkedAt: now - 3 * MINUTE,
      error: null,
      unavailable: null,
      // As its own usage command names them (`agy usage --json`): a window per model group.
      windows: [
        {
          id: 'gemini-pro-weekly',
          label: 'Weekly Gemini Pro',
          usedPercent: 38,
          resetsAt: now + 6 * DAY,
          durationMs: 7 * DAY,
        },
        {
          id: 'gemini-pro-5h',
          label: '5h Gemini Pro',
          usedPercent: 9.6,
          resetsAt: now + 3 * HOUR,
          durationMs: 5 * HOUR,
        },
        {
          id: 'gemini-flash-weekly',
          label: 'Weekly Gemini Flash',
          usedPercent: 0,
          resetsAt: now + 6 * DAY,
          durationMs: 7 * DAY,
        },
      ],
    },
    {
      ...nothing('opencode', w.opencode),
      // Its own sentence when it refused a turn on its limit (OpenCode 1.19.6).
      refusal: { text: 'Free usage limit reached.', at: now - 12 * MINUTE },
    },
    nothing('cursor', w.cursor),
  ];
}

export function UsageDev() {
  const w = useStrings(usageDevStrings);
  const [ready, setReady] = useState(false);
  const [list] = useState(tools);
  const [shown, setShown] = useState<ProviderLimits[]>([]);
  useEffect(() => {
    const now = Date.now();
    const figures = usage(now, w);
    providers.freeze(list);
    limits.freeze(figures);
    freezeUsage({ limits: figures, providers: list });
    setShown(figures);
    setReady(true);
  }, [w, list]);
  useEffect(() => () => freezeUsage(null), []);
  if (!ready) return null;
  return (
    <div className="flex flex-col gap-16 p-24 text-ui">
      <p className="text-ink-3">
        Plan usage over fixtures: nothing here was read from this computer.
      </p>
      <div className="flex flex-wrap gap-8">
        <Button
          size={28}
          variant="outline"
          data-open="accounts"
          onClick={() => openSettings('accounts')}
        >
          Accounts
        </Button>
      </div>
      <section data-shot="rings" className="flex items-center gap-16" data-usage-rings="">
        <UsageIndicator />
        <UsageIndicator providerId="claude" />
        <UsageIndicator providerId="codex" />
        <UsageIndicator providerId="grok" />
        <UsageIndicator providerId="antigravity" />
      </section>
      <section data-shot="warning" className="flex flex-col gap-8">
        <UsageWarning providerId="claude" />
        <UsageWarning providerId="grok" />
      </section>
      <section data-shot="popover" className="flex">
        <div
          className="ui-popover ui-glass usage-popover"
          data-weight="thick"
          data-static-popover=""
        >
          <UsageList
            limits={shown.filter(reported)}
            providers={list}
            now={Date.now()}
            single={false}
          />
        </div>
      </section>
    </div>
  );
}
