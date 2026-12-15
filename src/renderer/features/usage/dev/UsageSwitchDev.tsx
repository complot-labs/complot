import { useEffect, useState } from 'react';
import { type AccountHome, accountKey, OWN_HOME } from '../../../../shared/accounts';
import type { ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { PROVIDERS } from '../../../dev/composer/fixtures';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui';
import { freezeAccounts } from '../../accounts/store';
import { limits, providers } from '../../settings/data/stores';
import { openSettings } from '../../settings/dialog-store';
import { freezeUsage } from '../store';
import { UsageIndicator } from '../UsageIndicator';
import { type UsageDevWords, usageDevStrings } from './strings';

/**
 * The usage popover one tool at a time, over fixtures (`#/dev/usage/switch`):
 * six tools in the selector's order, each kind of tool there is (two windows,
 * a figure that could not be read again, a new week at 0 %, windows per model
 * group, none reported, signed out), one ring per tool, and the same with two
 * tools. The two with nothing to show have no ring and no mark.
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
    const reports = ['claude', 'codex', 'grok', 'antigravity'].includes(id);
    // Signed out, with no reason of its own: it has nothing to show, and is not there.
    if (id === 'cursor') {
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
      state: 'ok',
      updatedAt: now - 2 * MINUTE,
      checkedAt: now - 2 * MINUTE,
      error: null,
      unavailable: null,
      // A week nothing was used in yet: Grok's answer leaves the share out (grok/limits.ts).
      windows: [
        {
          id: 'weekly',
          label: 'Weekly limit',
          usedPercent: 0,
          resetsAt: now + 6 * DAY + 19 * HOUR,
          durationMs: 7 * DAY,
        },
      ],
    },
    nothing('opencode', w.opencode),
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
    nothing('cursor', w.cursor),
  ];
}

/**
 * Codex with three accounts: its own (a long address, a plan, a name kept from when the own
 * account could be renamed, which is not shown), one added and named, with its figure, and one
 * added and signed in whose figure is not known yet. The own one is in use.
 */
function codexAccounts(now: number): Parameters<typeof freezeAccounts>[0] {
  const month = (usedPercent: number): ProviderLimits => ({
    providerId: 'codex',
    account: null,
    state: 'ok',
    updatedAt: now - MINUTE,
    unavailable: null,
    windows: [
      {
        id: 'primary',
        label: 'Monthly credits',
        usedPercent,
        resetsAt: now + 20 * DAY,
        durationMs: 30 * DAY,
      },
    ],
  });
  const home = (id: string, account: string, limits: ProviderLimits | null): AccountHome => ({
    id,
    providerId: 'codex',
    createdAt: now - DAY,
    removed: false,
    state: 'ready',
    account,
    plan: 'Free',
    reason: null,
    limits,
  });
  return {
    labels: [
      { providerId: 'codex', key: accountKey('codex', OWN_ADDRESS), label: 'a' },
      {
        providerId: 'codex',
        key: accountKey('codex', 'ada.home@example.com', 'dev-2'),
        label: 'a2',
      },
    ],
    homes: [
      home('dev-2', 'ada.home@example.com', month(0)),
      home('dev-3', 'ada.studio@example.com', null),
    ],
    defaults: { codex: OWN_HOME },
  };
}

const OWN_ADDRESS = 'x5kq7m2p9t@privaterelay.example.com';

export function UsageSwitchDev() {
  const w = useStrings(usageDevStrings);
  const [count, setCount] = useState<'six' | 'two'>('six');
  const [several, setSeveral] = useState(false);
  const [list, setList] = useState<ProviderStatus[] | null>(null);
  useEffect(() => {
    const kept = tools(count).map((entry) =>
      several && entry.id === 'codex'
        ? { ...entry, account: { label: OWN_ADDRESS, plan: 'Free' } }
        : entry,
    );
    const ids = new Set(kept.map((entry) => entry.id));
    const figures = usage(Date.now(), w).filter((entry) => ids.has(entry.providerId));
    providers.freeze(kept);
    limits.freeze(figures);
    freezeUsage({ limits: figures, providers: kept });
    freezeAccounts(several ? codexAccounts(Date.now()) : null);
    setList(kept);
  }, [w, count, several]);
  useEffect(
    () => () => {
      freezeUsage(null);
      freezeAccounts(null);
    },
    [],
  );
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
        <Button
          size={28}
          variant={several ? 'primary' : 'outline'}
          data-several=""
          aria-pressed={several}
          onClick={() => setSeveral((on) => !on)}
        >
          Codex with three accounts
        </Button>
        <Button
          size={28}
          variant="outline"
          data-open-accounts=""
          onClick={() => openSettings('accounts', 'codex')}
        >
          Open Accounts
        </Button>
      </div>
      {/* One ring per tool with something to show, each opening on its own. */}
      <section key={count} className="flex items-center gap-16" data-usage-rings="">
        {list.map((entry) => (
          <UsageIndicator key={entry.id} providerId={entry.id} />
        ))}
      </section>
    </div>
  );
}
