/** An agent's details: who it is, what it runs on, what it remembers, what it does on its own, and what it may use. */
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Agent, AgentStatus, AgentTool } from '../../../../shared/agents';
import type { Project } from '../../../../shared/projects';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { bridge } from '../../../lib/bridge';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { MiddleTruncate } from '../../../ui/Row';
import { ScrollArea } from '../../../ui/ScrollArea';
import { Select } from '../../../ui/Select';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { Switch } from '../../../ui/Switch';
import { Textarea } from '../../../ui/Textarea';
import { addProjectAt } from '../../code/actions';
import { type ProviderPick, splitControls } from '../../composer';
import { openSettings } from '../../settings/dialog-store';
import { fail, setPaused, updateAgent } from '../actions';
import { useApps } from '../apps';
import { loadControls, useControls } from '../controls';
import { openAgentDialog } from '../dialogs';
import { FaceChooser } from '../FaceChooser';
import { detailSections, reasonOf, withProjectFolder } from '../model';
import { agentsStore, clearDetailsFocus, type DetailsSection, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { RiskNotes, ToolControls } from '../ToolControls';
import { ComputerSection } from './ComputerSection';
import { MemorySection } from './MemorySection';
import { RoutinesSection } from './RoutinesSection';

/** A text field that saves when the person leaves it or presses Enter. */
function SavedInput({
  value,
  onSave,
  label,
  placeholder,
  maxLength,
  required = false,
}: {
  readonly value: string;
  readonly onSave: (value: string) => void;
  readonly label: string;
  readonly placeholder?: string;
  readonly maxLength: number;
  readonly required?: boolean;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  // The value changed elsewhere (a rename from the roster): show it.
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  const commit = (): void => {
    const next = text.trim();
    if (next === value) return;
    if (required && next === '') {
      setText(value);
      return;
    }
    onSave(next);
  };
  return (
    <Input
      size={28}
      value={text}
      maxLength={maxLength}
      placeholder={placeholder}
      aria-labelledby={label}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape' && text !== value) {
          event.stopPropagation();
          setText(value);
        }
      }}
    />
  );
}

const SAVE_AFTER_MS = 700;

/** The instructions: saved a moment after the person stops typing, and when they leave the field. */
function Instructions({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const [text, setText] = useState(agent.instructions);
  const saved = useRef(agent.instructions);
  const latest = useRef(text);
  latest.current = text;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { id } = agent;

  const save = (): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const next = latest.current;
    if (next === saved.current) return;
    saved.current = next;
    void updateAgent(id, { instructions: next });
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  // Leaving the panel with something typed still saves it.
  useEffect(() => () => saveRef.current(), []);

  return (
    <Textarea
      rows={5}
      maxHeight="18rem"
      value={text}
      placeholder={s.instructionsPlaceholder}
      aria-label={s.fieldInstructions}
      data-field="instructions"
      onChange={(event) => {
        setText(event.currentTarget.value);
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => saveRef.current(), SAVE_AFTER_MS);
      }}
      onBlur={save}
    />
  );
}

function AboutSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  return (
    <SettingsCard label={s.about}>
      <div className="ag-detail-block">
        <FaceChooser
          value={{ seed: agent.faceSeed, color: agent.color }}
          onChange={(face) =>
            void updateAgent(agent.id, { faceSeed: face.seed, color: face.color })
          }
        />
      </div>
      <SettingsRow label={s.fieldName}>
        {(labelId) => (
          <SavedInput
            label={labelId}
            value={agent.name}
            maxLength={60}
            required
            onSave={(name) => void updateAgent(agent.id, { name })}
          />
        )}
      </SettingsRow>
      <SettingsRow label={s.fieldRole}>
        {(labelId) => (
          <SavedInput
            label={labelId}
            value={agent.role}
            maxLength={120}
            placeholder={s.rolePlaceholder}
            onSave={(role) => void updateAgent(agent.id, { role })}
          />
        )}
      </SettingsRow>
      <div className="ag-detail-block">
        <span className="ag-detail-label">{s.fieldInstructions}</span>
        <Instructions key={agent.id} agent={agent} />
      </div>
    </SettingsCard>
  );
}

function ModelSection({ agent, busy }: { readonly agent: Agent; readonly busy: boolean }) {
  const s = useStrings(agentsStrings);
  const { providers } = useAgents();
  const provider = providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.state === 'ready' ? provider.id : null, agent.controls);
  if (provider === null) return null;
  const controls = reading.controls ?? [];
  const sets = splitControls(controls);
  const change = (id: string, value: string): void => {
    void updateAgent(agent.id, { controls: { [id]: value } });
  };
  const move = (pick: ProviderPick): void => {
    void loadControls(pick.providerId)
      .catch(() => [])
      .then((list) => {
        const model = list.find((control) => control.role === 'model');
        return updateAgent(agent.id, {
          providerId: pick.providerId,
          controls: model === undefined ? {} : { [model.id]: pick.modelId },
        });
      });
  };
  const shared = {
    scopeKey: `agent:${agent.id}`,
    providers,
    provider,
    controls,
    busy,
    started: agent.mainThreadId !== null,
    onControlChange: change,
  } as const;
  return (
    <SettingsCard label={s.model}>
      <SettingsRow label={s.fieldModel}>
        {reading.controls === null ? (
          <span className="ag-detail-tool">
            <ProviderMark id={provider.id} size={14} />
            {provider.name}
          </span>
        ) : (
          <ToolControls {...shared} onProviderChange={move} />
        )}
      </SettingsRow>
      {sets.access.map((control) => (
        <SettingsRow key={control.id} label={control.label}>
          <ToolControls {...shared} show="access" only={control.id} />
        </SettingsRow>
      ))}
      {sets.other.map((control) => (
        <SettingsRow key={control.id} label={control.label}>
          {(labelId) => (
            <Select
              size={28}
              labelledBy={labelId}
              value={control.value}
              onValueChange={(value) => change(control.id, value)}
              options={control.options
                .filter((option) => option.unavailable === null || option.id === control.value)
                .map((option) => ({ value: option.id, label: option.label }))}
            />
          )}
        </SettingsRow>
      ))}
      {provider.state !== 'ready' && (
        <p className="ag-detail-note" role="status">
          {reasonOf(provider) ?? s.toolNotReady(provider.name)}
        </p>
      )}
      {reading.error !== null && (
        <p className="ag-detail-note" role="status">
          {reading.error}
        </p>
      )}
      {busy && controls.length > 0 && <p className="ag-detail-note">{s.nextTurn}</p>}
      <RiskNotes controls={controls} />
    </SettingsCard>
  );
}

const TOOL_WORDS = {
  browser: ['toolBrowser', 'toolBrowserLine'],
  memory: ['toolMemory', 'toolMemoryLine'],
  routines: ['toolRoutines', 'toolRoutinesLine'],
  agents: ['toolAgents', 'toolAgentsLine'],
  apps: ['toolApps', 'toolAppsLine'],
} as const satisfies Record<AgentTool, readonly [keyof AgentsStrings, keyof AgentsStrings]>;

const TOOL_ORDER: readonly AgentTool[] = ['browser', 'memory', 'routines', 'agents', 'apps'];

function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function Folders({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const [projects, setProjects] = useState<readonly Project[] | null>(null);
  const load = (): void => {
    host
      .call('projects.list')
      .then(setProjects)
      .catch(() => setProjects([]));
  };
  const granted = new Set(agent.folders.map((folder) => folder.path.toLowerCase()));
  const free = (projects ?? []).filter(
    (project) => project.exists && !granted.has(project.path.toLowerCase()),
  );
  const reveal = (path: string): void => {
    void host.call('files.reveal', { path }).catch(fail);
  };
  // Any other folder: the system's dialog, then the project, as Code adds one; this agent may use it.
  const choose = async (): Promise<void> => {
    const path = await bridge.files.pickFolder().catch(fail);
    if (path === null || path === undefined) return;
    const project = await addProjectAt(path);
    if (project === undefined) return;
    const now = agentsStore.get().agents.find((entry) => entry.id === agent.id) ?? agent;
    const folders = withProjectFolder(now.folders, project);
    if (folders !== null) await updateAgent(agent.id, { folders });
  };
  return (
    <SettingsCard label={s.folders}>
      <div className="ag-folder">
        <span className="ag-folder-text">
          <span className="ag-folder-name">{s.workspace}</span>
          <MiddleTruncate text={agent.workspace} keep={24} />
        </span>
        <IconButton
          label={s.fileReveal}
          icon="folder-open"
          size={24}
          onClick={() => reveal(agent.workspace)}
        />
      </div>
      {agent.folders.map((folder) => (
        <div key={folder.path} className="ag-folder" data-folder={folder.path}>
          <span className="ag-folder-text">
            <span className="ag-folder-name">{folderName(folder.path)}</span>
            <MiddleTruncate text={folder.path} keep={24} />
          </span>
          <IconButton
            label={s.fileReveal}
            icon="folder-open"
            size={24}
            onClick={() => reveal(folder.path)}
          />
          <IconButton
            label={s.folderRemove}
            icon="x"
            size={24}
            onClick={() =>
              void updateAgent(agent.id, {
                folders: agent.folders.filter((entry) => entry.path !== folder.path),
              })
            }
          />
        </div>
      ))}
      <div className="ag-detail-block ag-detail-start">
        <Menu
          side="bottom"
          align="start"
          onOpenChange={(open) => {
            if (open) load();
          }}
          trigger={
            <Button size={28} icon="folder-plus" data-action="add-folder">
              {s.folderAdd}
            </Button>
          }
        >
          {free.map((project) => (
            <MenuItem
              key={project.id}
              icon="folder"
              onSelect={() =>
                void updateAgent(agent.id, {
                  folders: [...agent.folders, { path: project.path, projectId: project.id }],
                })
              }
            >
              {project.name}
            </MenuItem>
          ))}
          {free.length > 0 && <MenuSeparator />}
          <MenuItem icon="folder-plus" onSelect={() => void choose()}>
            {s.folderChoose}
          </MenuItem>
        </Menu>
      </div>
    </SettingsCard>
  );
}

function ToolsSection({
  agent,
  status,
}: {
  readonly agent: Agent;
  readonly status: AgentStatus | undefined;
}) {
  const s = useStrings(agentsStrings);
  const apps = useApps();
  const granted = (appId: string): boolean =>
    apps.apps
      .find((app) => app.id === appId)
      ?.grants.some((grant) => grant.kind === 'agent' && grant.agentId === agent.id) ?? false;
  return (
    <>
      <SettingsCard label={s.tools}>
        {TOOL_ORDER.map((tool) => {
          const [name, line] = TOOL_WORDS[tool];
          const ability = status?.abilities.find((entry) => entry.id === tool);
          const missing =
            agent.tools[tool] && ability !== undefined && !ability.available
              ? s.abilityMissing(ability.reason ?? '')
              : null;
          return (
            <SettingsRow
              key={tool}
              className="ag-row-inline"
              label={s[name]}
              helper={
                <>
                  {s[line]}
                  {missing !== null && <span className="ag-missing">{missing}</span>}
                </>
              }
            >
              {(labelId) => (
                <Switch
                  labelledBy={labelId}
                  checked={agent.tools[tool]}
                  onCheckedChange={(on) => void updateAgent(agent.id, { tools: { [tool]: on } })}
                />
              )}
            </SettingsRow>
          );
        })}
      </SettingsCard>
      {agent.tools.apps && (
        <SettingsCard label={s.apps}>
          {apps.phase === 'error' && <p className="ag-detail-note">{apps.error}</p>}
          {apps.apps.map((app) => (
            <SettingsRow key={app.id} className="ag-row-inline" label={app.name}>
              {(labelId) => (
                <Switch
                  labelledBy={labelId}
                  checked={granted(app.id)}
                  onCheckedChange={(on) =>
                    void host
                      .call('agents.grantApp', {
                        id: app.id,
                        grant: { kind: 'agent', agentId: agent.id },
                        granted: on,
                      })
                      .catch(fail)
                  }
                />
              )}
            </SettingsRow>
          ))}
          {apps.phase === 'ready' && (
            <div className="ag-detail-block ag-detail-start">
              <Button size={28} icon="settings" onClick={() => openSettings('apps')}>
                {apps.apps.length === 0 ? s.appsConnect : s.appsManage}
              </Button>
            </div>
          )}
        </SettingsCard>
      )}
      <Folders agent={agent} />
    </>
  );
}

function DangerSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  return (
    // One line says what the button does to the agent; the button names the act once.
    <SettingsCard label={s.danger}>
      <div className="ag-danger">
        <span className="ag-danger-line">{agent.paused ? s.dangerPaused : s.dangerPause}</span>
        <Button
          size={28}
          variant="outline"
          icon={agent.paused ? 'play' : 'pause'}
          data-action={agent.paused ? 'resume' : 'pause'}
          onClick={() => void setPaused(agent, !agent.paused)}
        >
          {agent.paused ? s.resume : s.pause}
        </Button>
      </div>
      <div className="ag-danger">
        <span className="ag-danger-line">{s.dangerDelete}</span>
        <Button
          size={28}
          variant="danger"
          icon="trash"
          data-action="delete-agent"
          onClick={() => openAgentDialog('delete', agent)}
        >
          {s.deleteAgent}
        </Button>
      </div>
    </SettingsCard>
  );
}

function Section({ id, children }: { readonly id: DetailsSection; readonly children: ReactNode }) {
  return (
    <div className="ag-section" data-section={id}>
      {children}
    </div>
  );
}

export function DetailsTab({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const { statuses, conversations, detailsFocus } = useAgents();
  const status = statuses[agent.id];
  const view = useRef<HTMLDivElement>(null);
  const busy = (conversations[agent.id] ?? []).some(
    (entry) => entry.thread.state === 'running' || entry.thread.state === 'waiting',
  );

  // A notice asked for one section (a routine, the memory): bring it into view once.
  useEffect(() => {
    if (detailsFocus === null) return;
    const target = view.current?.querySelector(`[data-section="${detailsFocus.section}"]`);
    target?.scrollIntoView({ block: 'start' });
    clearDetailsFocus();
  }, [detailsFocus]);

  return (
    <ScrollArea className="ag-details" viewportRef={view} label={s.details}>
      <div className="ag-details-body">
        {detailSections(agent).map((id) => (
          <Section key={id} id={id}>
            {id === 'about' && <AboutSection agent={agent} />}
            {id === 'model' && <ModelSection agent={agent} busy={busy} />}
            {id === 'memory' && <MemorySection agent={agent} />}
            {id === 'routines' && <RoutinesSection agent={agent} />}
            {id === 'computer' && <ComputerSection agent={agent} />}
            {id === 'tools' && <ToolsSection agent={agent} status={status} />}
            {id === 'danger' && <DangerSection agent={agent} />}
          </Section>
        ))}
      </div>
    </ScrollArea>
  );
}
