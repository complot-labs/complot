import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import type { SiteRuleKind } from '../../../../shared/browser';
import { defineStrings } from '../../../../shared/i18n';
import type { KnownFolder } from '../../../../shared/machine';
import { defaultSettings, type SettingKey, settingSpecs } from '../../../../shared/settings';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { getSettings, resetSetting, setSetting, useSetting } from '../../../lib/settings';
import {
  Button,
  Collapsible,
  CopyButton,
  confirm,
  IconButton,
  MiddleTruncate,
  Segmented,
  SettingsRow,
  toast,
} from '../../../ui';
import { errorText, useResource } from '../data/resource';
import { archivedThreads, machine, providers, siteRules, tabMemory } from '../data/stores';
import { ErrorLine, Value } from './parts';

const strings = defineStrings({
  en: {
    // Browser
    memoryValue: (megabytes: number, tabs: number) =>
      tabs === 1 ? `${megabytes} MB in 1 tab` : `${megabytes} MB in ${tabs} tabs`,
    noTabs: 'No tabs open',
    // Privacy
    factApp: 'The app',
    factAppLine: 'Sends nothing about you or how you use it. No analytics, no account.',
    factTools: 'Coding tools',
    factToolsLine: 'Run on this computer and talk to their own services, with your accounts.',
    factGit: 'Git and GitHub',
    factGitLine:
      'Git fetches and pushes to your remotes. GitHub is asked about pull requests only while connected.',
    factBrowser: 'Browser',
    factBrowserLine: 'Loads the sites you or a thread open.',
    noSites: 'No site has a rule yet. A site gets one when you answer its first request.',
    allow: 'Allow',
    deny: 'Block',
    forget: (origin: string) => `Forget ${origin}`,
    sitesFailed: 'The site rules could not be read.',
    exportFile: 'Export…',
    importFile: 'Import…',
    imported: (count: number) =>
      count === 1 ? '1 setting imported' : `${count} settings imported`,
    importFailed: 'That file is not a settings file of this app.',
    clear: 'Clear',
    archivedCount: (count: number) => (count === 1 ? '1 thread' : `${count} threads`),
    deleteAll: 'Delete all',
    deleteArchivedTitle: (count: number) =>
      count === 1 ? 'Delete 1 archived thread?' : `Delete ${count} archived threads?`,
    deleteArchivedBody:
      'Their conversations are removed from this computer. This cannot be undone.',
    // Advanced
    resetAll: 'Reset all settings',
    resetAllTitle: 'Reset every setting?',
    resetAllBody:
      'Every setting goes back to what it was when the app was installed. Accounts, projects and threads stay.',
    resetDone: 'Settings reset',
    nothingToReset: 'Nothing has been changed',
    // About
    openFolder: 'Open the folder',
    copyPath: 'Copy the path',
    packages: (count: number) => `Built with ${count} open-source packages`,
    copyDiagnostics: 'Copy diagnostics',
    development: 'development build',
  },
  es: {
    memoryValue: (megabytes: number, tabs: number) =>
      tabs === 1 ? `${megabytes} MB en 1 pestaña` : `${megabytes} MB en ${tabs} pestañas`,
    noTabs: 'No hay pestañas abiertas',
    factApp: 'La app',
    factAppLine: 'No envía nada sobre ti ni sobre cómo la usas. Sin analíticas, sin cuenta.',
    factTools: 'Herramientas de código',
    factToolsLine:
      'Se ejecutan en este equipo y hablan con sus propios servicios, con tus cuentas.',
    factGit: 'Git y GitHub',
    factGitLine:
      'Git trae y envía a tus remotos. A GitHub solo se le pregunta por pull requests mientras está conectado.',
    factBrowser: 'Navegador',
    factBrowserLine: 'Carga los sitios que abres tú o un hilo.',
    noSites:
      'Ningún sitio tiene una regla todavía. La recibe cuando respondes a su primera petición.',
    allow: 'Permitir',
    deny: 'Bloquear',
    forget: (origin: string) => `Olvidar ${origin}`,
    sitesFailed: 'No se pudieron leer las reglas de sitios.',
    exportFile: 'Exportar…',
    importFile: 'Importar…',
    imported: (count: number) =>
      count === 1 ? '1 ajuste importado' : `${count} ajustes importados`,
    importFailed: 'Ese archivo no es un archivo de ajustes de esta app.',
    clear: 'Borrar',
    archivedCount: (count: number) => (count === 1 ? '1 hilo' : `${count} hilos`),
    deleteAll: 'Eliminar todos',
    deleteArchivedTitle: (count: number) =>
      count === 1 ? '¿Eliminar 1 hilo archivado?' : `¿Eliminar ${count} hilos archivados?`,
    deleteArchivedBody: 'Sus conversaciones se quitan de este equipo. No se puede deshacer.',
    resetAll: 'Restablecer todos los ajustes',
    resetAllTitle: '¿Restablecer todos los ajustes?',
    resetAllBody:
      'Cada ajuste vuelve a como estaba al instalar la app. Las cuentas, los proyectos y los hilos se quedan.',
    resetDone: 'Ajustes restablecidos',
    nothingToReset: 'No se ha cambiado nada',
    openFolder: 'Abrir la carpeta',
    copyPath: 'Copiar la ruta',
    packages: (count: number) => `Hecha con ${count} paquetes de código abierto`,
    copyDiagnostics: 'Copiar el diagnóstico',
    development: 'compilación de desarrollo',
  },
});

interface RowProps {
  readonly labelId: string;
}

// ------------------------------------------------------------------- browser

/** How much memory the browser's tabs hold right now. */
export function BrowserMemoryControl(_: RowProps) {
  const s = useStrings(strings);
  const memory = useResource(tabMemory);
  useEffect(() => {
    void tabMemory.refresh();
    const timer = setInterval(() => void tabMemory.refresh(), 5000);
    return () => clearInterval(timer);
  }, []);
  if (memory.value === undefined) return null;
  const known = memory.value.filter((tab) => tab.workingSetMB !== null);
  if (memory.value.length === 0) return <Value>{s.noTabs}</Value>;
  // A tab that is asleep holds nothing worth counting; one not measured yet is left out, not counted as zero.
  if (known.length === 0) return null;
  const total = known.reduce((sum, tab) => sum + (tab.workingSetMB ?? 0), 0);
  return <Value>{s.memoryValue(Math.round(total), known.length)}</Value>;
}

// ------------------------------------------------------------------- privacy

/** What leaves this computer, said plainly. */
export function PrivacyStatement() {
  const s = useStrings(strings);
  const facts: readonly (readonly [string, string])[] = [
    [s.factApp, s.factAppLine],
    [s.factTools, s.factToolsLine],
    [s.factGit, s.factGitLine],
    [s.factBrowser, s.factBrowserLine],
  ];
  return (
    <div className="ui-settings-card">
      <dl className="settings-block settings-facts">
        {facts.map(([name, line]) => (
          <div key={name} className="settings-fact">
            <dt>{name}</dt>
            <dd>{line}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** What each site may do in the person's browser: the answers given so far, changeable here. */
export function SiteRules() {
  const s = useStrings(strings);
  const rules = useResource(siteRules);
  const set = (origin: string, rule: SiteRuleKind | null): void => {
    host
      .call('browser.setSiteRule', { profile: 'person', origin, rule })
      .then((next) => siteRules.set(next))
      .catch(() => void siteRules.refresh());
  };
  if (rules.value === undefined) {
    return rules.error === null ? null : (
      <div className="ui-settings-card">
        <div className="settings-block">
          <ErrorLine
            text={s.sitesFailed}
            reason={rules.error}
            onRetry={() => void siteRules.refresh()}
          />
        </div>
      </div>
    );
  }
  if (rules.value.length === 0) {
    return (
      <div className="ui-settings-card">
        <p className="settings-block settings-note">{s.noSites}</p>
      </div>
    );
  }
  return (
    <div className="ui-settings-card">
      {rules.value.map((rule) => (
        <SettingsRow key={rule.origin} label={<span className="font-code">{rule.origin}</span>}>
          <Segmented
            label={rule.origin}
            value={rule.rule}
            onValueChange={(next) => set(rule.origin, next)}
            options={[
              { value: 'allow', label: s.allow },
              { value: 'deny', label: s.deny },
            ]}
          />
          <IconButton
            label={s.forget(rule.origin)}
            icon="x"
            size={28}
            tooltipSide="top"
            onClick={() => set(rule.origin, null)}
          />
        </SettingsRow>
      ))}
    </div>
  );
}

/** Interface state that follows the window around; it is no preference, so it stays out of a settings file. */
function isPreference(key: string): boolean {
  return !key.startsWith('workspace.');
}

const DEFAULTS = defaultSettings();

function changedSettings(): Record<string, unknown> {
  const now = getSettings();
  const out: Record<string, unknown> = {};
  for (const key of settingSpecs.keys()) {
    if (!isPreference(key)) continue;
    const value = now[key as SettingKey];
    if (JSON.stringify(value) !== JSON.stringify(DEFAULTS[key as SettingKey])) out[key] = value;
  }
  return out;
}

const FILE_KIND = 'complot-settings';

/** The settings as a file: out, and back in. Only what differs from the defaults is written. */
export function SettingsFileControl(_: RowProps) {
  const s = useStrings(strings);
  const file = useRef<HTMLInputElement>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const exportFile = (): void => {
    const text = `${JSON.stringify({ kind: FILE_KIND, version: 1, settings: changedSettings() }, null, 2)}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'complot-settings.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const importFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const picked = event.target.files?.[0];
    event.target.value = '';
    if (picked === undefined) return;
    try {
      if (picked.size > 2_000_000) throw new Error(s.importFailed);
      const parsed = JSON.parse(await picked.text()) as {
        kind?: unknown;
        settings?: unknown;
      } | null;
      const settings = parsed?.settings;
      if (parsed?.kind !== FILE_KIND || typeof settings !== 'object' || settings === null) {
        throw new Error(s.importFailed);
      }
      let count = 0;
      for (const [key, raw] of Object.entries(settings)) {
        const spec = settingSpecs.get(key);
        if (spec === undefined || !isPreference(key)) continue;
        // Every value passes the setting's own check; what does not is left out.
        const value = spec.parse(raw);
        if (value === undefined) continue;
        await setSetting(key as SettingKey, value as never);
        count++;
      }
      setFailure(null);
      toast(s.imported(count));
    } catch (error) {
      setFailure(error instanceof SyntaxError ? s.importFailed : errorText(error));
    }
  };

  if (failure !== null) {
    return <ErrorLine text={failure} onRetry={() => setFailure(null)} />;
  }
  return (
    <>
      <Button size={28} variant="outline" onClick={exportFile}>
        {s.exportFile}
      </Button>
      <Button size={28} variant="outline" onClick={() => file.current?.click()}>
        {s.importFile}
      </Button>
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => void importFile(event)}
      />
    </>
  );
}

/** The models used lately, which the picker shows first. */
export function RecentModelsControl(_: RowProps) {
  const s = useStrings(strings);
  return (
    <Button size={28} variant="outline" onClick={() => void resetSetting('composer.recentModels')}>
      {s.clear}
    </Button>
  );
}

/** Archived threads: how many there are, and a way to delete them for good. */
export function ArchivedThreadsControl(_: RowProps) {
  const s = useStrings(strings);
  const threads = useResource(archivedThreads);
  const [busy, setBusy] = useState(false);
  const list = threads.value ?? [];
  const remove = async (): Promise<void> => {
    const yes = await confirm({
      title: s.deleteArchivedTitle(list.length),
      body: s.deleteArchivedBody,
      confirmLabel: s.deleteAll,
      danger: true,
    });
    if (!yes) return;
    setBusy(true);
    try {
      for (const thread of list) await host.call('sessions.removeThread', { id: thread.id });
    } finally {
      setBusy(false);
      await archivedThreads.refresh();
    }
  };
  return (
    <>
      <Value>{s.archivedCount(list.length)}</Value>
      <Button size={28} variant="outline" loading={busy} onClick={() => void remove()}>
        {s.deleteAll}
      </Button>
    </>
  );
}

// ------------------------------------------------------------------ advanced

/** Every preference back to what it was. Accounts, projects and threads are no settings: they stay. */
export function ResetAllControl(_: RowProps) {
  const s = useStrings(strings);
  // Subscribed, so the button follows what there is to reset.
  useSetting('general.language');
  const reset = async (): Promise<void> => {
    const keys = Object.keys(changedSettings()) as SettingKey[];
    if (keys.length === 0) {
      toast(s.nothingToReset);
      return;
    }
    const yes = await confirm({
      title: s.resetAllTitle,
      body: s.resetAllBody,
      confirmLabel: s.resetAll,
      danger: true,
    });
    if (!yes) return;
    for (const key of keys) await resetSetting(key);
    toast(s.resetDone);
  };
  return (
    <Button size={28} variant="outline" onClick={() => void reset()}>
      {s.resetAll}
    </Button>
  );
}

// --------------------------------------------------------------------- about

const VERSION = import.meta.env.COMPLOT_VERSION ?? '';
const COMMIT = import.meta.env.COMPLOT_COMMIT ?? '';
const PACKAGES = import.meta.env.COMPLOT_PACKAGES ?? [];

export function VersionControl(_: RowProps) {
  const s = useStrings(strings);
  const text = [VERSION, COMMIT].filter((part) => part !== '').join(' · ');
  return (
    <>
      <Value>
        {text}
        {import.meta.env.COMPLOT_DEV_PAGES ? ` · ${s.development}` : ''}
      </Value>
      <CopyButton text={text} size={24} />
    </>
  );
}

export function RuntimeControl(_: RowProps) {
  const info = useResource(machine);
  if (info.value === undefined) return null;
  const { electron, chromium, node, sqlite } = info.value;
  return (
    <Value>
      {[
        electron === '' ? '' : `Electron ${electron}`,
        chromium === '' ? '' : `Chromium ${chromium}`,
        `Node ${node}`,
        `SQLite ${sqlite}`,
      ]
        .filter((part) => part !== '')
        .join(' · ')}
    </Value>
  );
}

function FolderControl({ folder, path }: { readonly folder: KnownFolder; readonly path: string }) {
  const s = useStrings(strings);
  return (
    <>
      <span className="settings-value settings-path-inline font-code">
        <MiddleTruncate text={path} keep={24} />
      </span>
      <CopyButton text={path} label={s.copyPath} size={24} />
      <IconButton
        label={s.openFolder}
        icon="folder-open"
        size={24}
        tooltipSide="top"
        onClick={() => void host.call('machine.openFolder', { folder })}
      />
    </>
  );
}

export function DataFolderControl(_: RowProps) {
  const info = useResource(machine);
  return info.value === undefined ? null : (
    <FolderControl folder="data" path={info.value.dataDir} />
  );
}

export function LogsFolderControl(_: RowProps) {
  const info = useResource(machine);
  return info.value === undefined ? null : (
    <FolderControl folder="logs" path={info.value.logsDir} />
  );
}

/** The packages the app is built with, and the license each one declares. */
export function LicensesControl(_: RowProps) {
  const s = useStrings(strings);
  if (PACKAGES.length === 0) return null;
  return (
    <Collapsible className="settings-collapsible" title={s.packages(PACKAGES.length)}>
      <ul className="settings-licenses">
        {PACKAGES.map((entry) => (
          <li key={entry.name}>
            <span className="font-code">{entry.name}</span>
            <span>{entry.version}</span>
            <span>{entry.license}</span>
          </li>
        ))}
      </ul>
    </Collapsible>
  );
}

/**
 * What to paste into a report: versions, the system, the tools and their
 * state, and which settings were changed. No account, no path, no value.
 */
export function DiagnosticsControl(_: RowProps) {
  const s = useStrings(strings);
  const language = useLanguage();
  const text = (): string => {
    const info = machine.store.get().value;
    const tools = providers.store.get().value ?? [];
    return [
      `Complot ${VERSION}${COMMIT === '' ? '' : ` (${COMMIT})`}`,
      info === undefined
        ? ''
        : `Electron ${info.electron} · Chromium ${info.chromium} · Node ${info.node} · SQLite ${info.sqlite}`,
      info === undefined ? '' : `${info.system} · ${info.arch}`,
      `Language: ${language}`,
      'Tools:',
      ...tools.map(
        (tool) => `  ${tool.id}: ${tool.state}${tool.version === null ? '' : ` ${tool.version}`}`,
      ),
      `Changed settings: ${Object.keys(changedSettings()).join(', ') || 'none'}`,
    ]
      .filter((line) => line !== '')
      .join('\n');
  };
  return <CopyButton text={text} label={s.copyDiagnostics} size={28} />;
}
