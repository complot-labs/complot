import { type FormEvent, useId, useRef, useState } from 'react';
import { AGENT_COLORS, type Agent, type AgentColor } from '../../../shared/agents';
import type { PolicyMode } from '../../../shared/browser';
import type { ProviderStatus, SessionControl } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Checkbox';
import { Dialog } from '../../ui/Dialog';
import { Input } from '../../ui/Input';
import { OpenSideProvider } from '../../ui/open-side';
import { Textarea } from '../../ui/Textarea';
import type { ProviderPick } from '../composer';
import { fail, greetAgent, importAgent, messageOf, updateAgent } from './actions';
import { chiefStrings } from './chief/strings';
import { useControls } from './controls';
import { type FaceChoice, FaceChooser, randomSeed } from './FaceChooser';
import { LevelChoice } from './LevelChoice';
import { forAgents, reasonOf } from './model';
import { type CreatePreset, closeCreate, selectAgent, useAgents } from './store';
import { agentsStrings } from './strings';
import { RiskNotes, ToolControls } from './ToolControls';

/** A color no agent wears yet, so a new face is told apart at a glance. */
function freeColor(agents: readonly Agent[]): AgentColor {
  const order: readonly AgentColor[] = [
    'blue',
    'green',
    'violet',
    'amber',
    'pink',
    'teal',
    'orange',
    'indigo',
    'red',
    'slate',
  ];
  const used = new Set(agents.map((agent) => agent.color));
  return (
    order.find((color) => !used.has(color)) ??
    (AGENT_COLORS[agents.length % AGENT_COLORS.length] as AgentColor)
  );
}

function uniqueName(base: string, agents: readonly Agent[]): string {
  const taken = new Set(agents.map((agent) => agent.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** The tool a new agent starts on: the one the newest agent uses when it is ready, else the first ready one. */
function startProvider(
  providers: readonly ProviderStatus[],
  agents: readonly Agent[],
): ProviderStatus | null {
  const ready = providers.filter((provider) => provider.state === 'ready');
  const newest = [...agents].sort((a, b) => b.createdAt - a.createdAt)[0];
  return (
    ready.find((provider) => provider.id === newest?.providerId) ?? ready[0] ?? providers[0] ?? null
  );
}

interface FormProps {
  readonly preset: CreatePreset;
}

function CreateForm({ preset }: FormProps) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const { agents, providers: tools, phase } = useAgents();
  // A tool that cannot take an agent's instructions or the app's tools is not offered here.
  const providers = forAgents(tools);
  const ids = useId();
  // The model picker opens over the form, so it lines up with the field it belongs to.
  const controlsField = useRef<HTMLDivElement>(null);
  // The chief of staff comes from the app's own template: its role, its instructions and its tools are set there.
  const chief = preset.chief === true;
  const [brief, setBrief] = useState(false);
  const [briefAt, setBriefAt] = useState('09:00');
  const [face, setFace] = useState<FaceChoice>(
    () => preset.face ?? { seed: randomSeed(), color: freeColor(agents) },
  );
  const blank = preset.name === '' && preset.instructions === '';
  const [name, setName] = useState(() =>
    uniqueName(preset.name === '' ? s.defaultName : preset.name, agents),
  );
  const [role, setRole] = useState(blank ? s.defaultRole : preset.role);
  const [instructions, setInstructions] = useState(preset.instructions);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  // How much it may do without asking: chosen here, the same control as in its details.
  const [level, setLevel] = useState<PolicyMode>(preset.browserMode ?? 'guided');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // Until the person chooses, the tool follows what is ready: the tools can
  // still be answering when the dialog opens.
  const provider =
    (pickedId === null ? undefined : providers.find((entry) => entry.id === pickedId)) ??
    startProvider(providers, agents);
  const change = (id: string, value: string): void => {
    if (provider !== null) setPickedId(provider.id);
    setValues((before) => ({ ...before, [id]: value }));
  };
  const reading = useControls(provider?.id ?? null, values, provider?.state === 'ready');
  const controls: readonly SessionControl[] = reading.controls ?? [];
  const usable = provider !== null && provider.state === 'ready';

  const pickProvider = (pick: ProviderPick): void => {
    setPickedId(pick.providerId);
    // The model control's id is the new tool's to name: it is read with its controls.
    setValues({});
    void host
      .call('sessions.controls', { providerId: pick.providerId, values: {} })
      .then((list) => {
        const model = list.find((control) => control.role === 'model');
        if (model !== undefined && model.value !== pick.modelId) {
          setValues({ [model.id]: pick.modelId });
        }
      })
      .catch(() => undefined);
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy || !usable || provider === null) return;
    const given = name.trim();
    if (given === '') {
      setProblem(s.nameMissing);
      return;
    }
    setBusy(true);
    setProblem(null);
    if (chief) {
      host
        .call('agents.createPrimary', {
          providerId: provider.id,
          controls: values,
          name: given,
          briefing: brief ? { time: briefAt, timeZone: null } : null,
        })
        .then(
          async (agent) => {
            // The template has no face of its own: the one chosen here is given to it.
            await updateAgent(agent.id, { color: face.color, faceSeed: face.seed });
            selectAgent(agent.id);
            closeCreate();
            void greetAgent(agent.id).catch(fail);
          },
          (error: unknown) => {
            setBusy(false);
            setProblem(messageOf(error));
          },
        );
      return;
    }
    host
      .call('agents.create', {
        name: given,
        role: role.trim(),
        color: face.color,
        faceSeed: face.seed,
        instructions: instructions.trim(),
        providerId: provider.id,
        controls: values,
        browserMode: level,
        tools: preset.tools,
        folders: preset.folders,
      })
      .then(
        (agent) => {
          selectAgent(agent.id);
          closeCreate();
          // Its first turn: the agent says hello and asks what it needs to know.
          void greetAgent(agent.id).catch(fail);
        },
        (error: unknown) => {
          setBusy(false);
          setProblem(messageOf(error));
        },
      );
  };

  return (
    <form className="ag-form" data-form="create-agent" onSubmit={submit} noValidate>
      {/* The fields scroll inside the dialog; its foot, with Create, stays in sight. */}
      <div className="ag-form-fields">
        <FaceChooser value={face} onChange={setFace} />
        <div className="ag-form-pair">
          <div className="ag-field">
            <label htmlFor={`${ids}name`}>{s.fieldName}</label>
            <Input
              id={`${ids}name`}
              size={32}
              value={name}
              maxLength={60}
              autoFocus
              invalid={problem === s.nameMissing}
              {...(problem === s.nameMissing ? { 'aria-describedby': `${ids}name-problem` } : {})}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            {/* What is wrong with a field is said at the field: beside its label, not inside
              it (the field keeps its name), and the field is described by it. */}
            {problem === s.nameMissing && (
              <span className="ag-form-problem" role="alert" id={`${ids}name-problem`}>
                {problem}
              </span>
            )}
          </div>
          {!chief && (
            <label className="ag-field" htmlFor={`${ids}role`}>
              <span>{s.fieldRole}</span>
              <Input
                id={`${ids}role`}
                size={32}
                value={role}
                maxLength={120}
                placeholder={s.rolePlaceholder}
                onChange={(event) => setRole(event.currentTarget.value)}
              />
            </label>
          )}
        </div>
        {!chief && (
          <label className="ag-field" htmlFor={`${ids}do`}>
            <span>{s.fieldInstructions}</span>
            <Textarea
              id={`${ids}do`}
              rows={4}
              maxHeight="12rem"
              value={instructions}
              placeholder={s.instructionsPlaceholder}
              onChange={(event) => setInstructions(event.currentTarget.value)}
            />
          </label>
        )}
        <div className="ag-field">
          <span>{s.fieldModel}</span>
          {provider === null ? (
            <p className="ag-form-reason" role="status">
              {phase === 'loading' ? s.toolsLoading : s.noTool}
            </p>
          ) : (
            // Its menus open downward: up, the picker covered the field's own label.
            <div className="ag-form-controls" ref={controlsField}>
              <OpenSideProvider value="bottom">
                <ToolControls
                  scopeKey="agent:new"
                  providers={providers}
                  provider={provider}
                  controls={controls}
                  onControlChange={change}
                  onProviderChange={pickProvider}
                  field={controlsField}
                  text="ui"
                />
                {!chief && (
                  <ToolControls
                    scopeKey="agent:new"
                    providers={providers}
                    provider={provider}
                    controls={controls}
                    show="access"
                    onControlChange={change}
                  />
                )}
              </OpenSideProvider>
            </div>
          )}
          {provider !== null && !usable && (
            <p className="ag-form-reason" role="status">
              {reasonOf(provider) ?? reading.error ?? s.toolNotReady(provider.name)}
            </p>
          )}
          {usable && reading.error !== null && (
            <p className="ag-form-reason" role="status">
              {reading.error}
            </p>
          )}
          {!chief && <RiskNotes controls={controls} />}
        </div>
        {!chief && usable && (
          <div className="ag-field" data-field="permission">
            <span>{s.permission}</span>
            <LevelChoice
              name={`${ids}level`}
              tool={provider?.name ?? ''}
              controls={controls}
              values={values}
              level={level}
              onPick={setLevel}
            />
          </div>
        )}
        {chief && (
          <div className="ag-field ch-brief-field">
            <div className="ch-brief-pick">
              <Checkbox checked={brief} onCheckedChange={setBrief}>
                {c.briefDaily}
              </Checkbox>
              <Input
                size={28}
                type="time"
                value={briefAt}
                disabled={!brief}
                aria-label={c.briefDaily}
                onChange={(event) => setBriefAt(event.currentTarget.value || '09:00')}
              />
            </div>
            <p className="ag-form-reason">{c.briefDailyNote}</p>
          </div>
        )}
        {problem !== null && problem !== s.nameMissing && (
          <p className="ag-form-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
      <div className="ag-form-actions">
        {/* The quiet label stands on the left edge of the fields above it, as in the welcome. */}
        {!chief && (
          <Button size={36} className="-ml-20" onClick={importAgent}>
            {s.importAgent}
          </Button>
        )}
        <span className="ag-form-gap" />
        <Button size={36} onClick={closeCreate}>
          {s.cancel}
        </Button>
        {usable && (
          <Button type="submit" variant="primary" size={36} loading={busy} data-action="create">
            {chief ? c.createChiefAction : s.createAction}
          </Button>
        )}
      </div>
    </form>
  );
}

/** A new agent in one small form: its face, what it is for, and the model it runs on. */
export function CreateAgentDialog() {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const { creating } = useAgents();
  // The form of the last opening stays while the dialog fades out.
  const [last, setLast] = useState<{ preset: CreatePreset; round: number } | null>(null);
  if (creating !== null && creating !== last?.preset) {
    setLast({ preset: creating, round: (last?.round ?? 0) + 1 });
  }
  return (
    <Dialog
      open={creating !== null}
      onOpenChange={(open) => {
        if (!open) closeCreate();
      }}
      title={last?.preset.chief === true ? c.createChiefTitle : s.createTitle}
      description={last?.preset.chief === true ? c.createChiefLine : s.createLine}
      size="md"
      className="ag-create"
    >
      {last !== null && <CreateForm key={last.round} preset={last.preset} />}
    </Dialog>
  );
}
