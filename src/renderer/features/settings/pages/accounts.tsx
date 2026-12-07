import { useEffect, useMemo, useState } from 'react';
import type { LimitWindow, ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Badge, Button, Collapsible, IconButton, Meter, SettingsRow, Tooltip } from '../../../ui';
import { ToolVersion, UpdateAction, UpdateBlock } from '../../toolUpdates/card';
import { windowName } from '../../usage/model';
import { usageStrings } from '../../usage/strings';
import { useResource } from '../data/resource';
import { limits, providers, refreshAccounts } from '../data/stores';
import {
  clockText,
  durationText,
  forecast,
  maskEmail,
  paceOf,
  usageLine,
  usageTone,
} from '../data/usage-model';
import { samplesOf } from '../data/usage-samples';
import { rowDomId } from '../RowView';
import { addLiveEntries, liveChanged } from '../runtime';
import { toolNote } from './accounts-model';
import { ErrorLine, Masked, useNow } from './parts';
import { accountsPageStrings as strings } from './strings';

// The tools, their plans and their windows can be found from the search of Settings.
addLiveEntries(() =>
  (providers.store.get().value ?? []).filter(installed).map((provider) => ({
    key: `accounts/${provider.id}`,
    kind: 'live' as const,
    page: 'accounts' as const,
    row: provider.id,
    title: () => provider.name,
    terms: [
      ...(provider.account?.plan != null ? [provider.account.plan] : []),
      ...(provider.account?.label != null ? [maskEmail(provider.account.label)] : []),
      ...(limits.store.get().value ?? [])
        .filter((entry) => entry.providerId === provider.id)
        .flatMap((entry) =>
          // Found by its name in either language.
          entry.windows.flatMap((window) => [
            windowName(window, usageStrings.en),
            windowName(window, usageStrings.es),
          ]),
        ),
    ],
  })),
);

function installed(provider: ProviderStatus): boolean {
  return provider.state !== 'notInstalled';
}

/** "Updated 2 min ago", with the refresh beside it. */
function Updated({ at, busy }: { readonly at: number | null; readonly busy: boolean }) {
  const s = useStrings(strings);
  const language = useLanguage();
  const now = useNow();
  return (
    <span className="settings-inline">
      {at !== null && (
        <span className="settings-quiet">
          {now - at < 60_000 ? s.updatedNow : s.updatedAgo(durationText(now - at, language))}
        </span>
      )}
      <IconButton
        label={s.refresh}
        icon="refresh"
        size={24}
        tooltipSide="top"
        data-busy={busy ? '' : undefined}
        className="settings-refresh"
        onClick={() => void refreshAccounts()}
      />
    </span>
  );
}

/** At the end of the page's title line. */
export function AccountsTools() {
  const state = useResource(limits);
  const tools = useResource(providers);
  return <Updated at={state.updatedAt ?? tools.updatedAt} busy={state.loading || tools.loading} />;
}

function WindowUsage({
  providerId,
  window,
}: {
  readonly providerId: string;
  readonly window: LimitWindow;
}) {
  const s = useStrings(strings);
  const usageWords = useStrings(usageStrings);
  const language = useLanguage();
  const now = useNow();
  const name = windowName(window, usageWords);
  const pace = paceOf(window, now);
  const line = usageLine(window, now, language);
  const reachedAt = forecast(samplesOf(providerId, window.id), window, now);
  return (
    <div className="settings-usage">
      <div className="settings-usage-head">
        <span className="settings-usage-name">{name}</span>
        <span className="settings-usage-line">{line}</span>
      </div>
      <Meter
        value={window.usedPercent}
        {...(pace === null ? {} : { pace })}
        label={name}
        valueText={line}
        tone={usageTone(window, now)}
      />
      {window.usedPercent >= 100 ? (
        <span className="settings-note" data-tone="bad">
          {s.reached}
        </span>
      ) : (
        reachedAt !== null && (
          <span className="settings-note" data-tone="warn">
            {s.forecast(clockText(reachedAt, now, language))}
          </span>
        )
      )}
    </div>
  );
}

/**
 * A tool whose check failed: the app says so in words. What the tool reported (often only an
 * exit code) is on hover.
 */
function FailedCheck({ name, detail }: { readonly name: string; readonly detail: string | null }) {
  const s = useStrings(strings);
  const text = <span tabIndex={detail === null ? undefined : 0}>{s.checkFailed(name)}</span>;
  return detail === null ? (
    text
  ) : (
    <Tooltip label={detail} side="top">
      {text}
    </Tooltip>
  );
}

/** Looking again stands at the row's end, as every action in a settings row does. */
function CheckAgain() {
  const s = useStrings(strings);
  const [checking, setChecking] = useState(false);
  return (
    <Button
      size={28}
      variant="outline"
      loading={checking}
      onClick={() => {
        setChecking(true);
        void refreshAccounts().finally(() => setChecking(false));
      }}
    >
      {s.refresh}
    </Button>
  );
}

function ToolCard({
  provider,
  usage,
  usageError,
}: {
  readonly provider: ProviderStatus;
  readonly usage: ProviderLimits | undefined;
  readonly usageError: string | null;
}) {
  const s = useStrings(strings);
  const account = provider.account;
  const note = toolNote(provider);
  const state =
    provider.state === 'ready'
      ? null
      : provider.state === 'signedOut'
        ? s.signedOut
        : provider.state === 'unsupported'
          ? s.unsupported
          : s.failed;
  return (
    <div className="ui-settings-card">
      <SettingsRow
        id={rowDomId('accounts', provider.id)}
        leading={<ProviderMark id={provider.id} size={16} />}
        label={provider.name}
        {...(provider.version === null ? {} : { detail: <ToolVersion provider={provider} /> })}
        {...(note === null
          ? {}
          : {
              helper:
                note.kind === 'reason' ? (
                  note.text
                ) : (
                  <FailedCheck name={provider.name} detail={note.detail} />
                ),
            })}
      >
        {state !== null ? (
          <>
            <UpdateAction provider={provider} />
            {note?.kind === 'failed' && <CheckAgain />}
            <Badge tone={provider.state === 'signedOut' ? 'warn' : 'bad'}>{state}</Badge>
          </>
        ) : (
          <>
            <UpdateAction provider={provider} />
            {account?.label != null && <Masked text={account.label} />}
            {account?.plan != null && <Badge>{account.plan}</Badge>}
          </>
        )}
      </SettingsRow>
      <UpdateBlock provider={provider} />
      {provider.state === 'ready' && usage !== undefined && usage.windows.length > 0 && (
        <section className="settings-block settings-usages" aria-label={s.usage(provider.name)}>
          {usage.windows.map((window) => (
            <WindowUsage key={window.id} providerId={provider.id} window={window} />
          ))}
        </section>
      )}
      {provider.state === 'ready' &&
        usage !== undefined &&
        usage.windows.length === 0 &&
        usage.unavailable !== null && (
          <p className="settings-block settings-note">{usage.unavailable}</p>
        )}
      {provider.state === 'ready' && usage === undefined && usageError !== null && (
        <div className="settings-block">
          <ErrorLine
            text={s.usageFailed}
            reason={usageError}
            onRetry={() => void limits.refresh()}
          />
        </div>
      )}
    </div>
  );
}

/** Accounts: one card per tool on this computer, then the ones that are not installed, in one row. */
export function AccountsPage() {
  const s = useStrings(strings);
  const tools = useResource(providers);
  const usage = useResource(limits);
  const list = tools.value ?? [];
  const present = list.filter(installed);
  const missing = list.filter((provider) => !installed(provider));

  const signature = useMemo(
    () => (usage.value ?? []).map((entry) => `${entry.providerId}:${entry.windows.length}`).join(),
    [usage.value],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the windows' names changed
  useEffect(() => liveChanged(), [signature]);

  if (tools.value === undefined) {
    return tools.error === null ? null : (
      <div className="ui-settings-card">
        <div className="settings-block">
          <ErrorLine
            text={s.readFailed}
            reason={tools.error}
            onRetry={() => void providers.refresh()}
          />
        </div>
      </div>
    );
  }
  return (
    <>
      {present.map((provider) => (
        <ToolCard
          key={provider.id}
          provider={provider}
          usage={usage.value?.find((entry) => entry.providerId === provider.id)}
          usageError={usage.error}
        />
      ))}
      {present.length === 0 && (
        <div className="ui-settings-card">
          <p className="settings-block settings-note">{s.noTools}</p>
        </div>
      )}
      {missing.length > 0 && (
        <div className="ui-settings-card">
          <Collapsible
            className="settings-collapsible"
            title={s.notInstalled(missing.length)}
            trailing={
              <span className="settings-marks">
                {missing.map((provider) => (
                  <ProviderMark key={provider.id} id={provider.id} size={14} />
                ))}
              </span>
            }
          >
            {missing.map((provider) => (
              <SettingsRow
                key={provider.id}
                leading={<ProviderMark id={provider.id} size={16} />}
                label={provider.name}
                {...(provider.reason === null ? {} : { helper: provider.reason })}
              />
            ))}
          </Collapsible>
        </div>
      )}
    </>
  );
}
