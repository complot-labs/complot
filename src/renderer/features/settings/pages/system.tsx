import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import type { SiteRuleKind } from '../../../../shared/browser';
import type { KnownFolder } from '../../../../shared/machine';
import { defaultSettings, type SettingKey, settingSpecs } from '../../../../shared/settings';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { getSettings, resetSetting, setSetting, useSettings } from '../../../lib/settings';
import {
  Button,
  CopyButton,
  confirm,
  IconButton,
  MiddleTruncate,
  Segmented,
  SettingsRow,
} from '../../../ui';
import { errorText, useResource } from '../data/resource';
import { archivedThreads, machine, providers, siteRules, tabMemory } from '../data/stores';
import { ErrorLine, Value } from './parts';
import { systemPageStrings as strings } from './strings';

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
            onRetry={() => siteRules.refresh()}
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
  // Said in the row: Settings is a dialog, and a toast never draws over one.
  const [imported, setImported] = useState<number | null>(null);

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
      setImported(count);
    } catch (error) {
      setFailure(error instanceof SyntaxError ? s.importFailed : errorText(error));
    }
  };

  if (failure !== null) {
    return <ErrorLine text={failure} onRetry={() => setFailure(null)} />;
  }
  return (
    <>
      {imported !== null && (
        <span className="settings-value" role="status">
          {s.imported(imported)}
        </span>
      )}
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
      // As every deletion of a thread: its session closes and its own worktree goes with it.
      await host.call('code.remove', { threadIds: list.map((thread) => thread.id) });
    } catch (error) {
      reportError('error', error);
    } finally {
      setBusy(false);
      await archivedThreads.refresh();
    }
  };
  return (
    <>
      <Value>{s.archivedCount(list.length)}</Value>
      <Button size={28} variant="danger" loading={busy} onClick={() => void remove()}>
        {s.deleteAll}
      </Button>
    </>
  );
}

// ------------------------------------------------------------------ advanced

/** Every preference back to what it was. Accounts, projects and threads are no settings: they stay. */
export function ResetAllControl(_: RowProps) {
  const s = useStrings(strings);
  // Read so the row follows every change: with nothing changed there is nothing to reset.
  useSettings();
  const [done, setDone] = useState(false);
  const keys = Object.keys(changedSettings()) as SettingKey[];
  const reset = async (): Promise<void> => {
    const yes = await confirm({
      title: s.resetAllTitle,
      body: s.resetAllBody,
      confirmLabel: s.resetAll,
      danger: true,
    });
    if (!yes) return;
    for (const key of keys) await resetSetting(key);
    setDone(true);
  };
  // A control that does not apply is not drawn: the row says why instead, and once the reset
  // has run it says that.
  if (keys.length === 0) {
    return (
      <span className="settings-value" role="status">
        {done ? s.resetDone : s.nothingToReset}
      </span>
    );
  }
  return (
    <Button size={28} variant="danger" onClick={() => void reset()}>
      {s.resetAll}
    </Button>
  );
}

// --------------------------------------------------------------------- about

const VERSION = import.meta.env.COMPLOT_VERSION ?? '';
const COMMIT = import.meta.env.COMPLOT_COMMIT ?? '';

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
  return <CopyButton text={text} label={s.copyDiagnostics} size={24} />;
}
