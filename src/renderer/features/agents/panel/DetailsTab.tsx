/**
 * An agent's details, in the four questions a person has about it, in the order they come: what
 * it does, what it may use, what it asks first, and who it is.
 */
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
import { Tooltip } from '../../../ui/Tooltip';
import { addProjectAt } from '../../code/actions';
import { type ProviderPick, splitControls } from '../../composer';
import { Face } from '../../motif/face/Face';
import { fail, updateAgent } from '../actions';
import { NewAgentsSection } from '../chief/NewAgentsSection';
import { agentColor } from '../colors';
import { loadControls, useControls } from '../controls';
import { openAgentDialog } from '../dialogs';
import { FaceChooser } from '../FaceChooser';
import { CodeAccessSection } from '../goals/CodeAccessSection';
import { makeStrings } from '../make/strings';
import { type DetailsGroup, detailGroups, reasonOf, withProjectFolder } from '../model';
import { PresenceSection } from '../presence/Setting';
import { agentsStore, clearDetailsFocus, type DetailsSection, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { RiskNotes, ToolControls } from '../ToolControls';
import { AgentAppsCard } from './AgentApps';
import { ClearBrowsing, SiteRules } from './ComputerSection';
import { MemorySection } from './MemorySection';
import { OnItsOwnSection } from './OnItsOwnSection';
import { PermissionSection } from './PermissionSection';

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
      aria-label={label}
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
      rows={4}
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

/** Who it is: its look, its name and its job, as they were proposed when it was made. */
function AboutSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const m = useStrings(makeStrings);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <div className="ag-make-who">
        <Tooltip label={m.changeFace} side="top">
          <button
            type="button"
            className="ag-make-face"
            aria-label={m.changeFace}
            aria-expanded={picking}
            data-action="change-face"
            onClick={() => setPicking((open) => !open)}
          >
            <Face seed={agent.faceSeed} color={agentColor(agent.color)} size={56} />
          </button>
        </Tooltip>
        <div className="ag-make-names">
          <SavedInput
            label={s.fieldName}
            value={agent.name}
            maxLength={60}
            required
            onSave={(name) => void updateAgent(agent.id, { name })}
          />
          <SavedInput
            label={s.fieldRole}
            value={agent.role}
            maxLength={120}
            placeholder={s.rolePlaceholder}
            onSave={(role) => void updateAgent(agent.id, { role })}
          />
        </div>
      </div>
      {picking && (
        <FaceChooser
          preview={false}
          value={{ seed: agent.faceSeed, color: agent.color }}
          onChange={(face) =>
            void updateAgent(agent.id, { faceSeed: face.seed, color: face.color })
          }
        />
      )}
    </>
  );
}

function ModelSection({ agent, busy }: { readonly agent: Agent; readonly busy: boolean }) {
  const s = useStrings(agentsStrings);
  const { providers } = useAgents();
  const provider = providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.id ?? null, agent.controls, provider?.state === 'ready');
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
          <ToolControls {...shared} onHandOff={move} text="ui" />
        )}
      </SettingsRow>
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
      {provider.capabilities.includes('ownSetup') && (
        <SettingsRow label={s.personSetup(provider.name)}>
          <Switch
            label={s.personSetup(provider.name)}
            checked={agent.personSetup === true}
            onCheckedChange={(personSetup) => void updateAgent(agent.id, { personSetup })}
          />
        </SettingsRow>
      )}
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
    </SettingsCard>
  );
}

/** The tool's own modes, in its own words, beside the app's level: what is asked before it acts. */
function AccessRows({ agent, busy }: { readonly agent: Agent; readonly busy: boolean }) {
  const { providers } = useAgents();
  const provider = providers.find((entry) => entry.id === agent.providerId) ?? null;
  const reading = useControls(provider?.id ?? null, agent.controls, provider?.state === 'ready');
  if (provider === null) return null;
  const controls = reading.controls ?? [];
  return (
    <>
      {splitControls(controls).access.map((control) => (
        <SettingsRow
          key={control.id}
          className="ag-row-inline"
          label={control.label}
          detail={provider.name}
        >
          <ToolControls
            scopeKey={`agent:${agent.id}`}
            providers={providers}
            provider={provider}
            controls={controls}
            busy={busy}
            started={agent.mainThreadId !== null}
            show="access"
            only={control.id}
            onControlChange={(id, value) =>
              void updateAgent(agent.id, { controls: { [id]: value } })
            }
          />
        </SettingsRow>
      ))}
      <RiskNotes controls={controls} />
    </>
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
        {/* Its own folder, said as a person would; where it is on the disk, on hover. */}
        <span className="ag-folder-text" title={agent.workspace}>
          <span className="ag-folder-name">{s.workspace}</span>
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
  return (
    <>
      {agent.tools.apps && <AgentAppsCard agent={agent} />}
      <Folders agent={agent} />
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
              tip={s[line]}
              {...(missing === null
                ? {}
                : { helper: <span className="ag-missing">{missing}</span> })}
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
    </>
  );
}

/** What cannot be undone, last. A pause loses nothing: it is in the menu of the header and the row. */
function DangerSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  return (
    <SettingsCard>
      {agent.tools.browser && <ClearBrowsing agent={agent} />}
      <SettingsRow className="ag-row-inline" label={s.deleteNamed(agent.name)} tip={s.dangerDelete}>
        <Button
          size={28}
          variant="danger"
          data-action="delete-agent"
          onClick={() => openAgentDialog('delete', agent)}
        >
          {s.deleteShort}
        </Button>
      </SettingsRow>
    </SettingsCard>
  );
}

const GROUP_WORDS = {
  does: 'groupDoes',
  uses: 'groupUses',
  asks: 'groupAsks',
  about: 'groupAbout',
} as const satisfies Record<DetailsGroup, keyof AgentsStrings>;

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
        {detailGroups(agent).map(({ group, sections }) => (
          <section key={group} className="ag-detail-group" data-group={group}>
            <h2 className="ag-detail-title">{s[GROUP_WORDS[group]]}</h2>
            {sections.map((id) => (
              <Section key={id} id={id}>
                {id === 'instructions' && <Instructions key={agent.id} agent={agent} />}
                {/* At a time and when something happens: one card (its watches answer 'watches'). */}
                {id === 'routines' && <OnItsOwnSection agent={agent} />}
                {id === 'speaks' && <PresenceSection />}
                {id === 'memory' && <MemorySection agent={agent} />}
                {id === 'tools' && (
                  <>
                    <ToolsSection agent={agent} status={status} />
                    <CodeAccessSection agent={agent} />
                  </>
                )}
                {id === 'permission' && (
                  <PermissionSection
                    agent={agent}
                    modes={<AccessRows agent={agent} busy={busy} />}
                  />
                )}
                {id === 'computer' && <SiteRules agent={agent} />}
                {id === 'team' && <NewAgentsSection agent={agent} />}
                {id === 'about' && <AboutSection agent={agent} />}
                {id === 'model' && <ModelSection agent={agent} busy={busy} />}
                {id === 'danger' && <DangerSection agent={agent} />}
              </Section>
            ))}
          </section>
        ))}
      </div>
    </ScrollArea>
  );
}
