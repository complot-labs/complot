import { useEffect, useMemo } from 'react';
import { maskAddress, OWN_HOME } from '../../../../shared/accounts';
import {
  type LimitWindow,
  ownStatusOf,
  type ProviderLimits,
  type ProviderStatus,
} from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { getSetting, useSetting } from '../../../lib/settings';
import {
  Badge,
  Button,
  Collapsible,
  CopyButton,
  cx,
  IconButton,
  Meter,
  SettingsRow,
  Tooltip,
} from '../../../ui';
import {
  AccountChoice,
  AccountRow,
  AddAccount,
  AddedAccounts,
  accountNamesNow,
  addressesOf,
  SignInButton,
  SignInFlow,
  tabStop,
  useInToolOrder,
  useSignInWay,
  useToolAccounts,
} from '../../accounts';
import { ACTION, ToolVersion, UpdateBlock, useUpdateFailed } from '../../toolUpdates/card';
import { checkVersions, useToolUpdates } from '../../toolUpdates/store';
import { awaiting, staleness, toneOf, windowName } from '../../usage/model';
import { refreshUsage } from '../../usage/store';
import { usageStrings } from '../../usage/strings';
import { UsageAge } from '../../usage/UsageIndicator';
import { useResource } from '../data/resource';
import { limits, providers, refreshAccounts } from '../data/stores';
import {
  clockText,
  durationText,
  forecast,
  refusalLine,
  usageLine,
  valueText,
} from '../data/usage-model';
import { samplesOf } from '../data/usage-samples';
import { rowDomId } from '../RowView';
import { addLiveEntries, liveChanged } from '../runtime';
import { MARK, missingStep, toolNote } from './accounts-model';
import { ErrorLine, useNow } from './parts';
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
      // Found by the name the person gave the account, and by its address as the card shows it.
      ...accountNamesNow(provider),
      ...(provider.account?.label != null ? [maskAddress(provider.account.label)] : []),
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

/**
 * Tools that report no plan usage in any version, plan or account: nothing to say about it. A
 * reason of the others is something the person can change (another plan, an older version).
 */
const NO_USAGE: ReadonlySet<string> = new Set(['cursor', 'opencode']);

function installed(provider: ProviderStatus): boolean {
  return provider.state !== 'notInstalled';
}

/**
 * "Checked 2 min ago": when the tools and their usage were last read, with Check again beside
 * it. Not "Updated": that word belongs to a tool's new version. Its arrow turns while any check
 * runs, the one it started and the ones the page starts by itself, at least one whole turn. It is
 * the page's one check: it also searches for new versions when that search is on.
 */
function Updated({ at, busy }: { readonly at: number | null; readonly busy: boolean }) {
  const s = useStrings(strings);
  const language = useLanguage();
  const now = useNow();
  return (
    <span className="settings-inline">
      {at !== null && (
        <span className="settings-quiet">
          {now - at < 60_000 ? s.checkedNow : s.checkedAgo(durationText(now - at, language))}
        </span>
      )}
      <IconButton
        label={s.refresh}
        icon="refresh"
        size={24}
        tooltipSide="top"
        busy={busy}
        data-check-again=""
        onClick={() => {
          void refreshAccounts();
          if (getSetting('toolUpdates.check')) checkVersions();
        }}
      />
    </span>
  );
}

/**
 * At the end of the page's title line. While a figure on the page is old, the title line says no
 * age: that card says its own, under its bars, and "Checked just now" above it would contradict it.
 */
export function AccountsTools() {
  const state = useResource(limits);
  const tools = useResource(providers);
  const versions = useToolUpdates();
  const now = useNow();
  const ready = new Set(
    (tools.value ?? []).filter((tool) => tool.state === 'ready').map((tool) => tool.id),
  );
  const old = (state.value ?? []).some(
    (entry) =>
      ready.has(entry.providerId) && entry.windows.length > 0 && staleness(entry, now) !== null,
  );
  return (
    <Updated
      at={old ? null : (state.updatedAt ?? tools.updatedAt)}
      busy={state.loading || tools.loading || versions.checking}
    />
  );
}

/**
 * An added account's usage under its own row: its windows as the tool's card draws its own, or
 * its one reason, or the sentence it refused a turn with. Never the tool's own account's figure.
 */
function HomeUsage({
  provider,
  usage,
}: {
  readonly provider: ProviderStatus;
  readonly usage: ProviderLimits | null;
}) {
  const s = useStrings(strings);
  const now = useNow();
  if (usage === null) return null;
  if (usage.windows.length > 0) {
    const stale = staleness(usage, now);
    return (
      <section className="settings-usages" aria-label={s.usage(provider.name)} data-home-usage="">
        {usage.windows.map((window) => (
          <WindowUsage
            key={window.id}
            providerId={provider.id}
            window={window}
            stale={stale !== null}
          />
        ))}
        {stale !== null && <UsageAge stale={stale} className="settings-quiet" />}
      </section>
    );
  }
  const line = usage.refusal?.text ?? (usage.unavailable === '' ? null : usage.unavailable);
  return line === null ? null : (
    <p className="settings-note" data-home-usage="">
      {line}
    </p>
  );
}

function WindowUsage({
  providerId,
  window,
  stale,
}: {
  readonly providerId: string;
  readonly window: LimitWindow;
  /** The figure is not current: drawn quieter, and no forecast is read from it. */
  readonly stale: boolean;
}) {
  const s = useStrings(strings);
  const usageWords = useStrings(usageStrings);
  const language = useLanguage();
  const warnAt = useSetting('limits.warnAt');
  const now = useNow();
  const name = windowName(window, usageWords);
  const full = window.usedPercent >= 100;
  const reset =
    window.resetsAt !== null && window.resetsAt > now
      ? usageWords.lineResets(clockText(window.resetsAt, now, language))
      : null;
  const reachedAt = stale || full ? null : forecast(samplesOf(providerId, window.id), window, now);
  return (
    <div className="settings-usage">
      <div className="settings-usage-head">
        <span className="settings-usage-name">{name}</span>
        {/* The figure is the value, in the first ink; a full window says so in words, once. */}
        <span className="settings-usage-line">
          <span className="settings-usage-value" data-tone={full ? 'bad' : undefined}>
            {valueText(window.usedPercent, language)}
          </span>
          {reset !== null && ` · ${reset}`}
        </span>
      </div>
      <Meter
        value={window.usedPercent}
        label={name}
        valueText={usageLine(window, now, language)}
        // The ring's and the composer's tone: the same window reads the same everywhere.
        tone={toneOf(window.usedPercent, warnAt)}
        stale={stale}
      />
      {reachedAt !== null && (
        <span className="settings-note" data-tone="warn">
          {s.forecast(clockText(reachedAt, now, language))}
        </span>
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
  const text = (
    <span className="settings-note" data-tone="bad" tabIndex={detail === null ? undefined : 0}>
      {s.checkFailed(name)}
    </span>
  );
  return detail === null ? (
    text
  ) : (
    // Beside the line, as a failed update's detail is: above, it covered the tool's own name.
    <Tooltip label={detail} side="right">
      {text}
    </Tooltip>
  );
}

/** Looking again stands at the row's end, as every action in a settings row does. */
function CheckAgain() {
  const s = useStrings(strings);
  return (
    <Button size={ACTION} variant="outline" icon="refresh" onClick={() => refreshAccounts()}>
      {s.refresh}
    </Button>
  );
}

/**
 * The tool's own account's usage: its windows, or that they are being read, or why there are
 * none. Under the own account's row (`block` false), or as blocks of the card when the tool has
 * no account row.
 */
function OwnUsage({
  provider,
  usage,
  usageError,
  block,
}: {
  readonly provider: ProviderStatus;
  readonly usage: ProviderLimits | undefined;
  readonly usageError: string | null;
  readonly block: boolean;
}) {
  const s = useStrings(strings);
  const usageWords = useStrings(usageStrings);
  const language = useLanguage();
  const now = useNow();
  if (provider.state !== 'ready') return null;
  const stale = usage === undefined ? null : staleness(usage, now);
  const waiting = awaiting(usage);
  const reason = NO_USAGE.has(provider.id) ? null : (usage?.unavailable ?? null);
  const blockOf = (name?: string): string | undefined =>
    cx(block && 'settings-block', name) || undefined;
  return (
    <>
      {usage !== undefined && usage.windows.length > 0 && (
        <section className={blockOf('settings-usages')} aria-label={s.usage(provider.name)}>
          {usage.windows.map((window) => (
            <WindowUsage
              key={window.id}
              providerId={provider.id}
              window={window}
              stale={stale !== null}
            />
          ))}
          {stale !== null && <UsageAge stale={stale} className="settings-quiet" />}
        </section>
      )}
      {waiting !== null &&
        (waiting.failed === null ? (
          <p className={blockOf('settings-note')} data-usage-reading="">
            {usageWords.reading}
          </p>
        ) : (
          <div className={blockOf()}>
            <ErrorLine
              text={s.usageFailed}
              reason={waiting.failed}
              onRetry={() => refreshUsage(provider.id, 0)}
            />
          </div>
        ))}
      {/* A tool with no figure: its one reason, said here and nowhere else in the app, when it is
          one the person can act on; and, while it holds, the sentence it refused a turn with. */}
      {usage !== undefined &&
        usage.windows.length === 0 &&
        (reason !== null || usage.refusal != null) && (
          <div className={blockOf('usage-none')}>
            {reason !== null && <p data-usage-reason="">{reason}</p>}
            {usage.refusal != null && (
              <RefusalLine line={refusalLine(provider.name, usage.refusal, now, language)} />
            )}
          </div>
        )}
      {usage === undefined && usageError !== null && (
        <div className={blockOf()}>
          <ErrorLine text={s.usageFailed} reason={usageError} onRetry={() => limits.refresh()} />
        </div>
      )}
    </>
  );
}

/**
 * One tool: a head with its mark, name and version, and its plan when it has one account (and
 * what the tool itself needs: Sign in, Check again, an update), then one row per account, its own
 * first. A tool with more than one account lists them as one choice of the account in use, each
 * with its own plan.
 */
function ToolCard({
  provider,
  others,
  usage,
  usageError,
}: {
  readonly provider: ProviderStatus;
  /** Every address the tools are signed in with: each half-hidden one shows enough to tell. */
  readonly others: readonly string[];
  readonly usage: ProviderLimits | undefined;
  readonly usageError: string | null;
}) {
  const s = useStrings(strings);
  const account = provider.account;
  const note = toolNote(provider);
  // One retry per card: after a failed update, its Try again is the one.
  const updateFailed = useUpdateFailed(provider.id);
  // A tool the app can sign in to offers Sign in in place of Check again.
  const way = useSignInWay(provider.id);
  const accounts = useToolAccounts(provider);
  const several = accounts.length > 1;
  const stop = tabStop(accounts);
  const ready = provider.state === 'ready';
  const signedOut = provider.state === 'signedOut';
  // The own account has a row when the tool names it (its address or its plan), and in a choice
  // of accounts, where it is one of them, signed in or not.
  const ownRow = several
    ? ready || signedOut
    : ready && account !== null && (account.label !== null || account.plan !== null);
  // What the head says is the tool's: a signed-out own account in a row says it there.
  const headNote = ownRow ? null : note;
  // The state is said once: by the tool's own line when it has one, else by the badge.
  const state = (shown: typeof note) =>
    ready || shown !== null
      ? null
      : signedOut
        ? s.signedOut
        : provider.state === 'unsupported'
          ? s.unsupported
          : provider.state === 'checking'
            ? s.checking
            : s.failed;
  const headState = ownRow ? null : state(headNote);
  const rows = (
    <>
      {ownRow && (
        <AccountRow
          provider={provider}
          homeId={OWN_HOME}
          address={account?.label ?? null}
          others={others}
          choice={several ? (accounts.find((entry) => entry.homeId === OWN_HOME) ?? null) : null}
          tabStop={stop === OWN_HOME}
          data={{ 'data-own-account': provider.id }}
          end={
            ready ? (
              // One account: its plan is the tool's, in the head. Several: each row says its own.
              several && account?.plan != null && <Badge>{account.plan}</Badge>
            ) : (
              <>
                <SignInButton provider={provider} />
                {state(note) !== null && <Badge tone="warn">{state(note)}</Badge>}
              </>
            )
          }
        >
          {ready ? (
            <OwnUsage provider={provider} usage={usage} usageError={usageError} block={false} />
          ) : (
            note?.kind === 'reason' && <p className="settings-note">{note.text}</p>
          )}
        </AccountRow>
      )}
      {ownRow && <SignInFlow provider={provider} />}
      <AddedAccounts
        provider={provider}
        others={others}
        accounts={accounts}
        tabStop={stop}
        usage={(home) => <HomeUsage provider={provider} usage={home.limits} />}
      />
    </>
  );
  return (
    <div className="ui-settings-card">
      <SettingsRow
        id={rowDomId('accounts', provider.id)}
        leading={<ProviderMark id={provider.id} size={MARK} />}
        label={provider.name}
        {...(provider.version === null ? {} : { detail: <ToolVersion provider={provider} /> })}
        {...(headNote === null
          ? {}
          : {
              helper:
                headNote.kind === 'reason' ? (
                  headNote.text
                ) : (
                  <FailedCheck name={provider.name} detail={headNote.detail} />
                ),
            })}
      >
        {ready && !several && account?.plan != null && <Badge>{account.plan}</Badge>}
        {!ready && !(ownRow && signedOut) && (
          <>
            {signedOut && way !== null ? (
              <SignInButton provider={provider} />
            ) : (
              !updateFailed && <CheckAgain />
            )}
            {headState !== null && <Badge tone={signedOut ? 'warn' : 'bad'}>{headState}</Badge>}
          </>
        )}
      </SettingsRow>
      {!ownRow && <SignInFlow provider={provider} />}
      <UpdateBlock provider={provider} />
      {!ownRow && (
        <OwnUsage provider={provider} usage={usage} usageError={usageError} block={true} />
      )}
      {several ? (
        <AccountChoice provider={provider} className="acc-rows">
          {rows}
        </AccountChoice>
      ) : (
        <div className="acc-rows">{rows}</div>
      )}
      <AddAccount provider={provider} />
    </div>
  );
}

/** What a tool with no figure said when it refused a turn on its limit, and when. */
function RefusalLine({
  line,
}: {
  readonly line: { readonly said: string; readonly seen: string };
}) {
  return (
    <p className="usage-none-refusal" data-usage-refusal="">
      {line.said} <span className="usage-none-seen">{line.seen}</span>
    </p>
  );
}

/** Under a tool that is not installed: the command that installs it, to copy. */
function InstallStep({ command }: { readonly command: string }) {
  const s = useStrings(strings);
  return (
    <span className="settings-step">
      <span className="settings-step-label">{s.installWith}</span>
      <code className="settings-step-command">{command}</code>
      <CopyButton text={command} size={24} tooltipSide="top" />
    </span>
  );
}

/** Accounts: one card per tool on this computer, then the ones that are not installed, in one row. */
export function AccountsPage() {
  const s = useStrings(strings);
  const paths = useSetting('sessions.executablePaths');
  const tools = useResource(providers);
  const usage = useResource(limits);
  const list = tools.value ?? [];
  // Claude Code, Codex, Antigravity, Grok, Cursor, OpenCode; a tool signed in comes before one
  // that is not.
  const present = useInToolOrder(list.filter(installed));
  const missing = useInToolOrder(list.filter((provider) => !installed(provider)));

  // Opening Accounts asks every tool whose figure is older than a minute.
  useEffect(() => refreshUsage(), []);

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
          <ErrorLine text={s.readFailed} reason={tools.error} onRetry={() => providers.refresh()} />
        </div>
      </div>
    );
  }
  return (
    <>
      {present.map((provider) => (
        <ToolCard
          key={provider.id}
          // Each card speaks for the tool's own account; its added accounts are listed under it.
          provider={ownStatusOf(provider)}
          others={addressesOf(list)}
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
                  <ProviderMark key={provider.id} id={provider.id} size={MARK} />
                ))}
              </span>
            }
          >
            {missing.map((provider) => {
              // The heading already says they are not installed: a row says only what to do.
              const step = missingStep(provider, (paths[provider.id] ?? '') !== '');
              return (
                <SettingsRow
                  key={provider.id}
                  leading={<ProviderMark id={provider.id} size={MARK} />}
                  label={provider.name}
                  {...(step === null
                    ? {}
                    : {
                        helper:
                          step.kind === 'command' ? (
                            <InstallStep command={step.command} />
                          ) : (
                            step.text
                          ),
                      })}
                />
              );
            })}
          </Collapsible>
        </div>
      )}
    </>
  );
}
