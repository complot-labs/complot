import { useEffect, useState } from 'react';
import { defineStrings } from '../../../../shared/i18n';
import type { Project, ProjectSettings, RunScript } from '../../../../shared/projects';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { createStore, useStore } from '../../../lib/store';
import {
  Button,
  IconButton,
  Input,
  Segmented,
  Select,
  SettingsCard,
  SettingsRow,
  Textarea,
} from '../../../ui';
import { errorText, useResource } from '../data/resource';
import { projects } from '../data/stores';
import { rowDomId } from '../RowView';
import { addLiveEntries } from '../runtime';
import { ErrorLine } from './parts';

const strings = defineStrings({
  en: {
    project: 'Project',
    threads: 'New threads',
    worktreesOf: (name: string) => `Worktrees of ${name}`,
    runIn: 'New threads run in',
    runInTip: 'A worktree keeps each thread’s changes apart from the others.',
    worktree: 'Their own worktree',
    root: 'The project folder',
    baseBranch: 'Worktrees start from',
    baseBranchAuto: (branch: string | null) =>
      branch === null ? 'The default branch' : `${branch} (default)`,
    setup: 'Setup script',
    setupHelper: 'Runs in a shell inside every new worktree of this project.',
    setupPlaceholder: 'pnpm install',
    copyFiles: 'Files copied into a new worktree',
    copyTip: 'Untracked files a worktree needs, as patterns: .env*, config/*.local.json',
    copyPlaceholder: '.env*',
    scripts: 'Run scripts',
    scriptName: 'Name',
    scriptCommand: 'Command',
    addScript: 'Add a script',
    removeScript: (name: string) => `Remove “${name}”`,
    detected: 'Found in the project’s package.json',
    useDetected: 'Use the ones found in the project',
    saveFailed: 'Could not be saved.',
  },
  es: {
    project: 'Proyecto',
    threads: 'Hilos nuevos',
    worktreesOf: (name: string) => `Worktrees de ${name}`,
    runIn: 'Los hilos nuevos se ejecutan en',
    runInTip: 'Un worktree mantiene los cambios de cada hilo separados de los demás.',
    worktree: 'Su propio worktree',
    root: 'La carpeta del proyecto',
    baseBranch: 'Los worktrees parten de',
    baseBranchAuto: (branch: string | null) =>
      branch === null ? 'La rama predeterminada' : `${branch} (predeterminada)`,
    setup: 'Script de preparación',
    setupHelper: 'Se ejecuta en un shell dentro de cada worktree nuevo de este proyecto.',
    setupPlaceholder: 'pnpm install',
    copyFiles: 'Archivos que se copian a un worktree nuevo',
    copyTip:
      'Archivos sin seguimiento que un worktree necesita, como patrones: .env*, config/*.local.json',
    copyPlaceholder: '.env*',
    scripts: 'Scripts de ejecución',
    scriptName: 'Nombre',
    scriptCommand: 'Comando',
    addScript: 'Añadir un script',
    removeScript: (name: string) => `Quitar «${name}»`,
    detected: 'Encontrados en el package.json del proyecto',
    useDetected: 'Usar los encontrados en el proyecto',
    saveFailed: 'No se pudo guardar.',
  },
});

/** The project the page is about. `null`: the first one. */
const scope = createStore<string | null>(null);

function chosen(list: readonly Project[], id: string | null): Project | undefined {
  return list.find((project) => project.id === id) ?? list[0];
}

const isRepository = (project: Project): boolean => project.exists && project.git.isRepository;

// The rows these blocks draw, and the projects by name, for the search of Settings.
const both = (pick: (s: (typeof strings)['en']) => string) => (language: 'en' | 'es') =>
  pick(strings[language]);
addLiveEntries(() => {
  const list = projects.store.get().value ?? [];
  if (list.length === 0) return [];
  const rowsOf = (
    page: 'code' | 'git',
    rows: readonly (readonly [string, (s: (typeof strings)['en']) => string, readonly string[]])[],
  ) =>
    rows.map(([row, label, terms]) => ({
      key: `${page}/${row}`,
      kind: 'row' as const,
      page,
      row,
      title: both(label),
      terms,
    }));
  return [
    ...rowsOf('code', [
      ['run-in', (s) => s.runIn, ['worktree', 'folder', 'carpeta']],
      ['run-scripts', (s) => s.scripts, ['dev', 'test', 'build', 'package.json']],
    ]),
    ...(list.some(isRepository)
      ? rowsOf('git', [
          ['base-branch', (s) => s.baseBranch, ['base branch', 'rama base']],
          ['setup-script', (s) => s.setup, ['install', 'instalar']],
          ['copy-files', (s) => s.copyFiles, ['.env', 'untracked', 'sin seguimiento']],
        ])
      : []),
    ...list.map((project) => ({
      key: `code/project/${project.id}`,
      kind: 'live' as const,
      page: 'code' as const,
      row: 'run-in',
      title: () => project.name,
      terms: [project.path],
    })),
  ];
});

/** The scope switch: which project the page is about. At the end of the page's title line. */
function ScopeSwitch({ only }: { readonly only: (project: Project) => boolean }) {
  const s = useStrings(strings);
  const list = (useResource(projects).value ?? []).filter(only);
  const id = useStore(scope);
  const current = chosen(list, id);
  if (list.length < 2 || current === undefined) return null;
  return (
    <Select
      label={s.project}
      look="chevron"
      align="end"
      value={current.id}
      onValueChange={(next) => scope.set(next)}
      options={list.map((project) => ({ value: project.id, label: project.name, icon: 'folder' }))}
    />
  );
}

const anyProject = (): boolean => true;

export function CodeTools() {
  return <ScopeSwitch only={anyProject} />;
}

/** On the Git page the switch lists repositories only: nothing there applies to a plain folder. */
export function GitTools() {
  return <ScopeSwitch only={isRepository} />;
}

function useUpdate(project: Project | undefined): {
  readonly update: (patch: Partial<ProjectSettings>) => void;
  readonly failure: string | null;
  readonly dismiss: () => void;
} {
  const [failure, setFailure] = useState<string | null>(null);
  const update = (patch: Partial<ProjectSettings>): void => {
    if (project === undefined) return;
    setFailure(null);
    host
      .call('projects.updateSettings', { id: project.id, settings: patch })
      .then((fresh) =>
        projects.set(
          (projects.store.get().value ?? []).map((entry) =>
            entry.id === fresh.id ? fresh : entry,
          ),
        ),
      )
      .catch((error: unknown) => setFailure(errorText(error)));
  };
  return { update, failure, dismiss: () => setFailure(null) };
}

/** A text that is written when the field is left or Enter is pressed. */
function useDraft(value: string, commit: (next: string) => void) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return {
    value: draft,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur: () => {
      if (draft.trim() !== value) commit(draft.trim());
    },
  };
}

/** Code: what a project's new threads run in, and the commands its Run button offers. */
export function ProjectSettingsBlock() {
  const s = useStrings(strings);
  const list = useResource(projects).value ?? [];
  const project = chosen(list, useStore(scope));
  const { update, failure, dismiss } = useUpdate(project);
  if (project === undefined) return null;

  return (
    <>
      <SettingsCard label={list.length > 1 ? s.threads : project.name}>
        <SettingsRow id={rowDomId('code', 'run-in')} label={s.runIn} tip={s.runInTip}>
          <Segmented
            label={s.runIn}
            value={project.settings.defaultWorkspace}
            onValueChange={(next) => update({ defaultWorkspace: next })}
            options={[
              { value: 'worktree', label: s.worktree },
              { value: 'root', label: s.root },
            ]}
          />
        </SettingsRow>
        {failure !== null && (
          <div className="settings-block">
            <ErrorLine text={s.saveFailed} reason={failure} onRetry={dismiss} />
          </div>
        )}
      </SettingsCard>
      <ScriptsCard key={`scripts-${project.id}`} project={project} update={update} />
    </>
  );
}

/** Git: what a project's worktrees start from. They apply to every worktree of the project, however it was asked for. */
export function ProjectWorktreesBlock() {
  const s = useStrings(strings);
  const list = (useResource(projects).value ?? []).filter(isRepository);
  const project = chosen(list, useStore(scope));
  const { update, failure, dismiss } = useUpdate(project);
  if (project === undefined) return null;
  return (
    <SettingsCard label={s.worktreesOf(project.name)}>
      <BaseBranchRow key={`base-${project.id}`} project={project} update={update} />
      <SetupRow key={`setup-${project.id}`} project={project} update={update} />
      <CopyRow key={`copy-${project.id}`} project={project} update={update} />
      {failure !== null && (
        <div className="settings-block">
          <ErrorLine text={s.saveFailed} reason={failure} onRetry={dismiss} />
        </div>
      )}
    </SettingsCard>
  );
}

interface RowProps {
  readonly project: Project;
  readonly update: (patch: Partial<ProjectSettings>) => void;
}

function BaseBranchRow({ project, update }: RowProps) {
  const s = useStrings(strings);
  const stored = project.settings.baseBranch ?? '';
  const draft = useDraft(stored, (next) => update({ baseBranch: next === '' ? null : next }));
  return (
    <SettingsRow
      id={rowDomId('git', 'base-branch')}
      label={s.baseBranch}
      {...(stored === ''
        ? {}
        : {
            onReset: () => update({ baseBranch: null }),
            defaultText: s.baseBranchAuto(project.git.defaultBranch),
          })}
    >
      {(labelId) => (
        <Input
          size={28}
          aria-labelledby={labelId}
          fieldClassName="settings-field"
          className="font-code"
          placeholder={s.baseBranchAuto(project.git.defaultBranch)}
          {...draft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      )}
    </SettingsRow>
  );
}

function SetupRow({ project, update }: RowProps) {
  const s = useStrings(strings);
  const stored = project.settings.setupScript ?? '';
  const draft = useDraft(stored, (next) => update({ setupScript: next === '' ? null : next }));
  return (
    <SettingsRow
      id={rowDomId('git', 'setup-script')}
      label={s.setup}
      helper={s.setupHelper}
      layout="stack"
    >
      {(labelId) => (
        <Textarea
          aria-labelledby={labelId}
          className="settings-script font-code"
          rows={2}
          spellCheck={false}
          placeholder={s.setupPlaceholder}
          {...draft}
        />
      )}
    </SettingsRow>
  );
}

function CopyRow({ project, update }: RowProps) {
  const s = useStrings(strings);
  const stored = project.settings.copyFiles.join(', ');
  const draft = useDraft(stored, (next) =>
    update({
      copyFiles: next
        .split(/[,\n]/)
        .map((pattern) => pattern.trim())
        .filter((pattern) => pattern !== ''),
    }),
  );
  return (
    <SettingsRow id={rowDomId('git', 'copy-files')} label={s.copyFiles} tip={s.copyTip}>
      {(labelId) => (
        <Input
          size={28}
          aria-labelledby={labelId}
          fieldClassName="settings-field"
          className="font-code"
          placeholder={s.copyPlaceholder}
          {...draft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      )}
    </SettingsRow>
  );
}

/** The commands the Run button offers: the project's own, or the ones found in its package.json. */
function ScriptsCard({ project, update }: RowProps) {
  const s = useStrings(strings);
  const own = project.settings.runScripts;
  const list = own ?? project.detectedScripts;
  const [rows, setRows] = useState<readonly RunScript[]>(list);
  const signature = JSON.stringify(list);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `signature` is the list, as text
  useEffect(() => setRows(list), [signature]);

  const commit = (next: readonly RunScript[]): void => {
    const clean = next
      .map((script) => ({ name: script.name.trim(), command: script.command.trim() }))
      .filter((script) => script.name !== '' && script.command !== '');
    if (JSON.stringify(clean) !== signature) update({ runScripts: clean });
  };
  const change = (index: number, patch: Partial<RunScript>): void =>
    setRows((previous) =>
      previous.map((script, at) => (at === index ? { ...script, ...patch } : script)),
    );

  if (rows.length === 0 && own === null) {
    return (
      <SettingsCard label={s.scripts}>
        <div className="settings-block">
          <Button
            size={28}
            variant="outline"
            icon="plus"
            onClick={() => setRows([{ name: '', command: '' }])}
          >
            {s.addScript}
          </Button>
        </div>
      </SettingsCard>
    );
  }
  return (
    <SettingsCard
      label={s.scripts}
      trailing={
        own === null ? (
          <span className="settings-quiet">{s.detected}</span>
        ) : project.detectedScripts.length > 0 ? (
          <Button size={24} variant="quiet" onClick={() => update({ runScripts: null })}>
            {s.useDetected}
          </Button>
        ) : undefined
      }
    >
      <div id={rowDomId('code', 'run-scripts')} className="settings-block settings-scripts">
        {rows.map((script, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the rows are edited in place; their order is their identity
          <div key={index} className="settings-script-row">
            <Input
              size={28}
              aria-label={s.scriptName}
              placeholder={s.scriptName}
              fieldClassName="settings-script-name"
              value={script.name}
              onChange={(event) => change(index, { name: event.target.value })}
              onBlur={() => commit(rows)}
            />
            <Input
              size={28}
              aria-label={s.scriptCommand}
              placeholder={s.scriptCommand}
              className="font-code"
              value={script.command}
              onChange={(event) => change(index, { command: event.target.value })}
              onBlur={() => commit(rows)}
            />
            <IconButton
              label={s.removeScript(script.name)}
              icon="x"
              size={28}
              onClick={() => {
                const next = rows.filter((_, at) => at !== index);
                setRows(next);
                commit(next);
              }}
            />
          </div>
        ))}
        <Button
          size={28}
          variant="quiet"
          icon="plus"
          onClick={() => setRows([...rows, { name: '', command: '' }])}
        >
          {s.addScript}
        </Button>
      </div>
    </SettingsCard>
  );
}
