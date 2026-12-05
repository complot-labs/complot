import { useEffect, useMemo } from 'react';
import { defineStrings } from '../../../../shared/i18n';
import type { LimitWindow, ProviderLimits, ProviderStatus } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Badge, Collapsible, IconButton, Meter, SettingsRow } from '../../../ui';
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
import { ErrorLine, Masked, useNow } from './parts';

const strings = defineStrings({
  en: {
    signedOut: 'Signed out',
    unsupported: 'Not supported',
    failed: 'Not working',
    notInstalled: (count: number) =>
      count === 1 ? '1 tool not installed' : `${count} tools not installed`,
    updatedAgo: (text: string) => `Updated ${text} ago`,
    updatedNow: 'Updated just now',
    refresh: 'Refresh',
    forecast: (clock: string) => `At this pace the limit is reached around ${clock}`,
    reached: 'Limit reached',
    noTools: 'No coding tool was found on this computer.',
    readFailed: 'The tools could not be read.',
    usageFailed: 'Usage could not be read.',
    usage: (name: string) => `${name} usage`,
  },
  es: {
    signedOut: 'Sin sesión',
    unsupported: 'No compatible',
    failed: 'No funciona',
    notInstalled: (count: number) =>
      count === 1 ? '1 herramienta sin instalar' : `${count} herramientas sin instalar`,
    updatedAgo: (text: string) => `Actualizado hace ${text}`,
    updatedNow: 'Actualizado ahora',
    refresh: 'Actualizar',
    forecast: (clock: string) => `A este ritmo el límite se alcanza hacia ${clock}`,
    reached: 'Límite alcanzado',
    noTools: 'No se encontró ninguna herramienta en este equipo.',
    readFailed: 'No se pudieron leer las herramientas.',
    usageFailed: 'No se pudo leer el uso.',
    usage: (name: string) => `Uso de ${name}`,
  },
});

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
        .flatMap((entry) => entry.windows.map(windowName)),
    ],
  })),
);

/** A window's name: the tool's own, or its id when the tool sends no name. */
function windowName(window: LimitWindow): string {
  return window.label.trim() !== '' ? window.label : window.id.replaceAll('_', ' ');
}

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
  const language = useLanguage();
  const now = useNow();
  const name = windowName(window);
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
        {...(provider.version === null ? {} : { detail: provider.version })}
        {...(state !== null && provider.reason !== null ? { helper: provider.reason } : {})}
      >
        {state !== null ? (
          <Badge tone={provider.state === 'signedOut' ? 'warn' : 'bad'}>{state}</Badge>
        ) : (
          <>
            {account?.label != null && <Masked text={account.label} />}
            {account?.plan != null && <Badge>{account.plan}</Badge>}
          </>
        )}
      </SettingsRow>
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
