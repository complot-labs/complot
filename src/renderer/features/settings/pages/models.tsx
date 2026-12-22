import { useEffect, useState } from 'react';
import type { ProviderStatus, SessionControl } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../../lib/settings';
import { useStore } from '../../../lib/store';
import { Button, Select, SettingsCard, SettingsRow, Tab, TabList, Tabs } from '../../../ui';
import { useInToolOrder } from '../../accounts';
import { ControlSelect, offered } from '../ControlSelect';
import { useResource } from '../data/resource';
import { loadToolDefaults, providers, setToolDefault, toolDefaults } from '../data/stores';
import { openSettings, settingsDialog } from '../dialog-store';
import { rowDomId, TextControl } from '../RowView';
import { addLiveEntries } from '../runtime';
import { ErrorLine } from './parts';
import { modelsPageStrings as strings } from './strings';

function ready(provider: ProviderStatus): boolean {
  return provider.state === 'ready';
}

/** What a new thread of a tool starts with: one row per control, in the tool's own words. */
function ToolDefaults({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(strings);
  const state = useStore(toolDefaults)[provider.id];
  useEffect(() => {
    void loadToolDefaults(provider.id);
  }, [provider.id]);
  if (state === undefined) return null;
  const retry = () => loadToolDefaults(provider.id);
  if (state.controls === undefined) {
    return (
      <div className="settings-block">
        <ErrorLine text={s.readFailed} reason={state.error} onRetry={retry} />
      </div>
    );
  }
  return (
    <>
      {state.controls
        .filter((control) => offered(control).length > 0)
        .map((control) => (
          <SettingsRow
            key={control.id}
            id={rowDomId('models', `${provider.id}-${control.id}`)}
            label={control.label}
            tip={tipOf(control, s)}
          >
            {(labelId) => (
              <ControlSelect
                providerId={provider.id}
                control={control}
                labelId={labelId}
                onPick={(next) => void setToolDefault(provider.id, control.id, next)}
              />
            )}
          </SettingsRow>
        ))}
      {state.error !== null && (
        <div className="settings-block">
          <ErrorLine text={s.saveFailed} reason={state.error} onRetry={retry} />
        </div>
      )}
    </>
  );
}

/** What the row's name explains: where its value comes from, or the values only a thread takes. */
function tipOf(control: SessionControl, s: (typeof strings)['en']): string {
  const held = control.options.filter((option) => option.risk === 'unrestricted');
  return held.length === 0
    ? s.defaultsTip
    : s.perThread(held.map((option) => option.label).join(', '), held.length);
}

// A tool's own words can be found from the search of Settings: its controls, its models, its levels.
addLiveEntries(() => {
  const names = new Map(
    (providers.store.get().value ?? []).map((provider) => [provider.id, provider.name]),
  );
  return Object.entries(toolDefaults.get()).flatMap(([providerId, state]) => {
    const tool = names.get(providerId) ?? providerId;
    return (state.controls ?? []).flatMap((control) => [
      {
        key: `models/${providerId}/${control.id}`,
        kind: 'live' as const,
        page: 'models' as const,
        row: `${providerId}-${control.id}`,
        title: () => `${tool} · ${control.label}`,
        terms: control.role === 'model' ? [] : control.options.map((option) => option.label),
      },
      ...(control.role === 'model'
        ? control.options.map((option) => ({
            key: `models/${providerId}/${control.id}/${option.id}`,
            kind: 'live' as const,
            page: 'models' as const,
            row: `${providerId}-${control.id}`,
            title: () => option.label,
            terms: [tool, option.id],
          }))
        : []),
    ]);
  });
});

/** Where a tool is: found by the app, or the path the person gives. */
function ToolPath({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(strings);
  const language = useLanguage();
  const paths = useSetting('sessions.executablePaths');
  const own = paths[provider.id] ?? '';
  const broken = own !== '' && !ready(provider) && provider.reason !== null;
  const setPath = (path: string): void => {
    const next = { ...paths };
    if (path === '') delete next[provider.id];
    else next[provider.id] = path;
    void setSetting('sessions.executablePaths', next).then(() =>
      host.call('sessions.refreshProviders').then((fresh) => providers.set(fresh)),
    );
  };
  return (
    <SettingsRow
      id={rowDomId('models', `path-${provider.id}`)}
      label={s.path}
      tip={s.pathTip}
      {...(provider.version === null ? {} : { detail: provider.version })}
      {...(own === '' ? {} : { onReset: () => setPath(''), defaultText: s.pathAuto })}
      {...(broken ? { helper: provider.reason } : {})}
    >
      {(labelId) => (
        <TextControl
          key={language}
          value={own}
          labelId={labelId}
          // A path is mono; the words in its place while there is none are not.
          mono={own !== '' || provider.path !== null}
          wide
          placeholder={provider.path ?? s.pathAuto}
          onCommit={setPath}
        />
      )}
    </SettingsRow>
  );
}

/** The tool a row of this page belongs to: `claude-model`, `path-claude`. */
function toolOfRow(row: string, tools: readonly ProviderStatus[]): string | null {
  return (
    tools.find((tool) => row === `path-${tool.id}` || row.startsWith(`${tool.id}-`))?.id ?? null
  );
}

/**
 * Models: one card, a tool at a time. Its tab says what a new thread of that tool starts with, in
 * the tool's own words, and where the tool is on this computer. A tool that is not ready has only
 * the second, and the way to the page that gets it ready.
 */
export function ToolCard() {
  const s = useStrings(strings);
  const list = useInToolOrder(useResource(providers).value ?? []);
  const { page, row, jump } = useStore(settingsDialog);
  const [picked, setPicked] = useState<string | null>(null);
  // A row looked for (the search, a link) brings its tool's tab to the front, each time it is
  // asked for; a tab pressed after that stays.
  const [landed, setLanded] = useState(-1);
  if (jump !== landed) {
    const asked = page === 'models' && row !== null ? toolOfRow(row, list) : null;
    // The tools may still be arriving: the row is looked for again with them.
    if (asked !== null || list.length > 0) setLanded(jump);
    if (asked !== null) setPicked(asked);
  }
  const last = getSetting('code.lastProvider');
  const shown =
    list.find((tool) => tool.id === picked) ??
    list.find((tool) => tool.id === last && ready(tool)) ??
    list.find(ready) ??
    list[0];
  if (shown === undefined) return null;
  return (
    <SettingsCard label={s.startWith}>
      <Tabs value={shown.id} onValueChange={setPicked} className="settings-tools-tabs">
        <TabList label={s.tools} className="settings-tools">
          {list.map((tool) => (
            <Tab
              key={tool.id}
              value={tool.id}
              label={tool.name}
              mark={<ProviderMark id={tool.id} size={14} />}
            >
              {tool.name}
            </Tab>
          ))}
        </TabList>
      </Tabs>
      {ready(shown) ? (
        <ToolDefaults key={shown.id} provider={shown} />
      ) : (
        <SettingsRow label={shown.reason ?? s.notReady(shown.name)}>
          <Button size={28} variant="outline" onClick={() => openSettings('accounts', shown.id)}>
            {s.toAccounts}
          </Button>
        </SettingsRow>
      )}
      <ToolPath key={`path:${shown.id}`} provider={shown} />
    </SettingsCard>
  );
}

addLiveEntries(() =>
  (providers.store.get().value ?? []).map((provider) => ({
    key: `models/path/${provider.id}`,
    kind: 'live' as const,
    page: 'models' as const,
    row: `path-${provider.id}`,
    title: (language) => strings[language].pathOf(provider.name),
    terms: ['executable', 'ejecutable', 'path', 'ruta', 'cli'],
  })),
);

const AUTO = 'auto';

/** Which tool writes titles, branch names and messages: the first that can, or one in particular. */
export function WriterControl({ labelId }: { readonly labelId: string }) {
  const s = useStrings(strings);
  const value = useSetting('sessions.writerProvider');
  const tools = useResource(providers);
  const list = (tools.value ?? []).filter(ready);
  const options = [
    { value: AUTO, label: s.writerAuto },
    ...list.map((provider) => ({
      value: provider.id,
      label: provider.name,
      leading: <ProviderMark id={provider.id} size={14} />,
    })),
    // A tool chosen earlier that is not ready now still shows, as itself.
    ...(value !== '' && !list.some((provider) => provider.id === value)
      ? [{ value, label: tools.value?.find((provider) => provider.id === value)?.name ?? value }]
      : []),
  ];
  return (
    <Select
      labelledBy={labelId}
      value={value === '' ? AUTO : value}
      onValueChange={(next) =>
        void setSetting('sessions.writerProvider', next === AUTO ? '' : next)
      }
      options={options}
    />
  );
}
