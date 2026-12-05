import { useEffect } from 'react';
import { defineStrings } from '../../../../shared/i18n';
import type { ControlOption, ProviderStatus, SessionControl } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { useStore } from '../../../lib/store';
import { Select, SettingsCard, SettingsRow } from '../../../ui';
import { useResource } from '../data/resource';
import { loadToolDefaults, providers, setToolDefault, toolDefaults } from '../data/stores';
import { rowDomId, TextControl } from '../RowView';
import { addLiveEntries } from '../runtime';
import { ErrorLine } from './parts';

const strings = defineStrings({
  en: {
    startsWith: (name: string) => `New ${name} threads start with`,
    defaultsTip:
      'What a new thread starts with: the values you used last. Starting a thread with others changes them.',
    perThread: (names: string) => `${names}: chosen per thread, never kept as a default.`,
    readFailed: 'The choices could not be read.',
    saveFailed: 'The choice could not be saved.',
    writerAuto: 'The first tool that can',
    executables: 'Where the tools are',
    pathOf: (name: string) => `Path to ${name}`,
    pathAuto: 'Found automatically',
    pathTip: 'Leave it empty to let the app find the tool.',
  },
  es: {
    startsWith: (name: string) => `Los hilos nuevos de ${name} empiezan con`,
    defaultsTip:
      'Con qué empieza un hilo nuevo: los valores que usaste la última vez. Empezar un hilo con otros los cambia.',
    perThread: (names: string) =>
      `${names}: se elige en cada hilo, nunca queda como valor inicial.`,
    readFailed: 'No se pudieron leer las opciones.',
    saveFailed: 'No se pudo guardar la opción.',
    writerAuto: 'La primera herramienta que pueda',
    executables: 'Dónde están las herramientas',
    pathOf: (name: string) => `Ruta de ${name}`,
    pathAuto: 'Se busca automáticamente',
    pathTip: 'Déjalo vacío para que la app encuentre la herramienta.',
  },
});

function ready(provider: ProviderStatus): boolean {
  return provider.state === 'ready';
}

/** What can be a default: what the tool offers now, minus what stops asking or leaves the sandbox. */
function offered(control: SessionControl): readonly ControlOption[] {
  return control.options.filter(
    (option) => option.unavailable === null && option.risk !== 'unrestricted',
  );
}

function ToolDefaultsCard({ provider }: { readonly provider: ProviderStatus }) {
  const s = useStrings(strings);
  const state = useStore(toolDefaults)[provider.id];
  useEffect(() => {
    void loadToolDefaults(provider.id);
  }, [provider.id]);
  const controls = (state?.controls ?? []).filter((control) => offered(control).length > 0);
  if (state === undefined) return null;
  if (state.controls === undefined) {
    return (
      <SettingsCard label={s.startsWith(provider.name)}>
        <div className="settings-block">
          <ErrorLine
            text={s.readFailed}
            reason={state.error}
            onRetry={() => void loadToolDefaults(provider.id)}
          />
        </div>
      </SettingsCard>
    );
  }
  if (controls.length === 0) return null;
  return (
    <SettingsCard label={s.startsWith(provider.name)}>
      {controls.map((control) => {
        const options = offered(control);
        const held = control.options.filter((option) => option.risk === 'unrestricted');
        // The words are the tool's own: its noun for the control, its names for the values.
        const value = options.some((option) => option.id === control.value) ? control.value : null;
        return (
          <SettingsRow
            key={control.id}
            id={rowDomId('models', `${provider.id}-${control.id}`)}
            leading={
              control.role === 'model' ? <ProviderMark id={provider.id} size={16} /> : undefined
            }
            label={control.label}
            tip={s.defaultsTip}
            {...(held.length > 0
              ? { helper: s.perThread(held.map((option) => option.label).join(', ')) }
              : {})}
          >
            {(labelId) => (
              <Select
                labelledBy={labelId}
                value={value}
                onValueChange={(next) => void setToolDefault(provider.id, control.id, next)}
                options={options.map((option) => ({ value: option.id, label: option.label }))}
              />
            )}
          </SettingsRow>
        );
      })}
      {state.error !== null && (
        <div className="settings-block">
          <ErrorLine
            text={s.saveFailed}
            reason={state.error}
            onRetry={() => void loadToolDefaults(provider.id)}
          />
        </div>
      )}
    </SettingsCard>
  );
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

/** Models: per tool, what a new thread starts with, in the tool's own words. */
export function ModelDefaults() {
  const tools = useResource(providers);
  const list = (tools.value ?? []).filter(ready);

  return (
    <>
      {list.map((provider) => (
        <ToolDefaultsCard key={provider.id} provider={provider} />
      ))}
    </>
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

/** Where each tool is: found by the app, or the path the person gives. */
export function ExecutablePaths() {
  const s = useStrings(strings);
  const language = useLanguage();
  const tools = useResource(providers);
  const paths = useSetting('sessions.executablePaths');
  const list = tools.value ?? [];

  const setPath = (id: string, path: string): void => {
    const next = { ...paths };
    if (path === '') delete next[id];
    else next[id] = path;
    void setSetting('sessions.executablePaths', next).then(() =>
      host.call('sessions.refreshProviders').then((fresh) => providers.set(fresh)),
    );
  };

  if (list.length === 0) return null;
  return (
    <SettingsCard label={s.executables}>
      {list.map((provider) => {
        const own = paths[provider.id] ?? '';
        const broken = own !== '' && provider.state !== 'ready' && provider.reason !== null;
        return (
          <SettingsRow
            key={provider.id}
            id={rowDomId('models', `path-${provider.id}`)}
            leading={<ProviderMark id={provider.id} size={16} />}
            label={provider.name}
            tip={s.pathTip}
            {...(provider.version === null ? {} : { detail: provider.version })}
            {...(own === ''
              ? {}
              : { onReset: () => setPath(provider.id, ''), defaultText: s.pathAuto })}
            {...(broken ? { helper: provider.reason } : {})}
          >
            {(labelId) => (
              <TextControl
                key={language}
                value={own}
                labelId={labelId}
                mono
                wide
                placeholder={provider.path ?? s.pathAuto}
                onCommit={(next) => setPath(provider.id, next)}
              />
            )}
          </SettingsRow>
        );
      })}
    </SettingsCard>
  );
}
