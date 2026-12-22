import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AGENT_COLORS, type Agent, type AgentColor } from '../../../shared/agents';
import type { PolicyMode } from '../../../shared/browser';
import { liftedBy } from '../../../shared/levels';
import type { SessionControl } from '../../../shared/sessions';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Checkbox';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { OpenSideProvider } from '../../ui/open-side';
import { Textarea } from '../../ui/Textarea';
import { Tooltip } from '../../ui/Tooltip';
import type { ProviderPick } from '../composer';
import { BODY_IDS, type BodyId } from '../motif/face/bodies';
import { Face } from '../motif/face/Face';
import { formatSeed, parseSeed } from '../motif/face/recipe';
import { fail, greetAgent, importAgent, messageOf, updateAgent } from './actions';
import { chiefStrings } from './chief/strings';
import { agentColor } from './colors';
import { chosenOption, useControls, useStartValues } from './controls';
import { type FaceChoice, FaceChooser, randomSeed } from './FaceChooser';
import { LevelChoice } from './LevelChoice';
import { kindOf, LOOKS } from './make/kinds';
import { instructionsFrom, nameFor, roleFrom } from './make/propose';
import { shows } from './make/proposed';
import { makeStrings } from './make/strings';
import { useProposed } from './make/useProposed';
import { forAgents, reasonOf } from './model';
import { startTool } from './new-agent-start';
import { type CreatePreset, closeCreate, selectAgent, useAgents } from './store';
import { type AgentsStrings, agentsStrings } from './strings';
import { RiskNotes, ToolControls } from './ToolControls';

/** The kind's own body while no agent has it, else the next one nobody has: told apart by shape. */
function freeBody(agents: readonly Agent[], own: BodyId): BodyId {
  const used = new Set(agents.map((agent) => parseSeed(agent.faceSeed).body));
  const at = BODY_IDS.indexOf(own);
  return (
    BODY_IDS.map((_, step) => BODY_IDS[(at + step) % BODY_IDS.length] as BodyId).find(
      (body) => !used.has(body),
    ) ?? own
  );
}

/** The kind's own color while no agent wears it, else one no agent wears, so a face is told apart. */
function freeColor(agents: readonly Agent[], own: AgentColor): AgentColor {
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
  if (!used.has(own)) return own;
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

/** How long the words have to rest before what they propose follows them: it never flickers. */
const SETTLE_MS = 320;

function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

const LEVEL_WORDS = {
  ask: 'modeAsk',
  guided: 'modeGuided',
  free: 'modeFree',
} as const satisfies Record<PolicyMode, keyof AgentsStrings>;

interface FormProps {
  readonly preset: CreatePreset;
}

/**
 * Making an agent is one question, "What should it do?": from the answer the app proposes who it
 * is and how it works, in plain code, and each proposal is a field the person can change. The
 * model and what it may do without asking are one line, in the tool's own words, that opens.
 */
function CreateForm({ preset }: FormProps) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const m = useStrings(makeStrings);
  const language = useLanguage();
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
  // What it should do: a preset brings its own instructions, which then go as they are.
  const given = preset.instructions !== '';
  const [say, setSay] = useState(preset.instructions);
  const settled = useSettled(say);
  const said = say.trim() !== '';
  const kind = useMemo(() => kindOf(settled), [settled]);
  // Each proposal follows the words until the person changes it by hand.
  const [ownFace, setOwnFace] = useState<FaceChoice | null>(preset.face);
  const [variation] = useState(() => parseSeed(randomSeed()).variation);
  const face = ownFace ?? {
    seed: formatSeed(freeBody(agents, LOOKS[kind].body), variation),
    color: freeColor(agents, LOOKS[kind].color),
  };
  // What each field would say for the words as they stand now: what it keeps when it is touched,
  // and what Create sends for the ones that were not.
  const nameNow = (): string => nameFor(kindOf(say), agents);
  const roleNow = (): string => roleFrom(say);
  const doNow = (): string => (given ? say.trim() : instructionsFrom(say, language));
  const name = useProposed(
    nameFor(kind, agents),
    nameNow,
    preset.name === '' ? null : uniqueName(preset.name, agents),
  );
  const role = useProposed(roleFrom(settled), roleNow, preset.role === '' ? null : preset.role);
  const instructions = useProposed(given ? say : instructionsFrom(settled, language), doNow);
  // One part of it open at a time: its look, its instructions, or its model and permissions.
  const [open, setOpen] = useState<'face' | 'do' | 'runs' | null>(null);
  const toggle = (part: 'face' | 'do' | 'runs') => () =>
    setOpen((now) => (now === part ? null : part));
  const [pickedId, setPickedId] = useState<string | null>(null);
  // What the person changed here; the rest starts from Settings › Agents.
  const [own, setOwn] = useState<Readonly<Record<string, string>>>({});
  const newProvider = useSetting('agents.newProvider');
  const newControls = useSetting('agents.newControls');
  const newLevel = useSetting('agents.newLevel');
  // How much it may do without asking: chosen here, the same control as in its details.
  const [level, setLevel] = useState<PolicyMode>(preset.browserMode ?? newLevel);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // Until the person chooses, the tool follows what is ready: the tools can
  // still be answering when the dialog opens.
  const provider =
    (pickedId === null ? undefined : providers.find((entry) => entry.id === pickedId)) ??
    startTool(providers, agents, newProvider);
  const start = useStartValues(
    provider?.id ?? null,
    provider === null ? undefined : newControls[provider.id],
    provider?.state === 'ready',
    // How much the chief may do is its own template's to say.
    !chief,
  );
  const values = { ...start, ...own };
  const change = (id: string, value: string): void => {
    if (provider !== null) setPickedId(provider.id);
    setOwn((before) => ({ ...before, [id]: value }));
  };
  const reading = useControls(provider?.id ?? null, values, provider?.state === 'ready');
  const controls: readonly SessionControl[] = reading.controls ?? [];
  const usable = provider !== null && provider.state === 'ready';

  const pickProvider = (pick: ProviderPick): void => {
    setPickedId(pick.providerId);
    // The model control's id is the new tool's to name: it is read with its controls.
    setOwn({});
    void host
      .call('sessions.controls', { providerId: pick.providerId, values: {} })
      .then((list) => {
        const model = list.find((control) => control.role === 'model');
        if (model === undefined) return;
        const kept = newControls[pick.providerId]?.[model.id] ?? model.value;
        if (kept !== pick.modelId) setOwn({ [model.id]: pick.modelId });
      })
      .catch(() => undefined);
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy || !usable || provider === null || (!chief && !said)) return;
    // Read from the words as they stand now, not as they last rested.
    const called = shows(name.field, nameNow()).trim();
    if (called === '') {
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
          name: called,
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
        name: called,
        role: shows(role.field, roleNow()).trim(),
        color: face.color,
        faceSeed: face.seed,
        instructions: shows(instructions.field, doNow()).trim(),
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

  // The line of what it runs on: the model, then each access of the tool in the tool's own words,
  // then the app's level. A mode that asks nothing is the level, so it is said once.
  const lifted = liftedBy(controls, values) !== null;
  const model = controls.find((control) => control.role === 'model');
  const runs = [
    ...(model === undefined ? [] : [chosenOption(model)?.label ?? '']),
    ...(chief
      ? []
      : [
          ...controls
            .filter((control) => control.role === 'access')
            .map((control) => chosenOption(control)?.label ?? ''),
          s[LEVEL_WORDS[lifted ? 'free' : level]],
        ]),
  ].filter((word) => word !== '');
  const risky =
    !chief &&
    (lifted ||
      level === 'free' ||
      controls.some((control) => (chosenOption(control)?.risk ?? 'none') !== 'none'));

  return (
    <form className="ag-form" data-form="create-agent" onSubmit={submit} noValidate>
      {/* The fields scroll inside the dialog; its foot, with Create, stays in sight. */}
      <div className="ag-form-fields">
        {!chief && (
          <label className="ag-make-ask" htmlFor={`${ids}say`}>
            <span>{m.whatDo}</span>
            <Textarea
              id={`${ids}say`}
              rows={3}
              maxHeight="12rem"
              value={say}
              autoFocus
              placeholder={m.whatPlaceholder}
              onChange={(event) => setSay(event.currentTarget.value)}
              onKeyDown={(event) => {
                // One question: Enter answers it, as in the message box.
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
            />
          </label>
        )}
        {/* Before a word is written, four things people hand over; then who the words call for, in
            the same room: nothing under it moves. */}
        {!chief && !said ? (
          <ul className="ag-make-examples" aria-label={m.examples}>
            {[m.example1, m.example2, m.example3, m.example4].map((example) => (
              <li key={example}>
                <button
                  type="button"
                  className="ag-make-example"
                  onClick={() => {
                    setSay(example);
                    document.getElementById(`${ids}say`)?.focus();
                  }}
                >
                  {example}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="ag-make-who">
            <Tooltip label={m.changeFace} side="top">
              <button
                type="button"
                className="ag-make-face"
                aria-label={m.changeFace}
                aria-expanded={open === 'face'}
                data-action="change-face"
                onClick={toggle('face')}
              >
                <Face seed={face.seed} color={agentColor(face.color)} size={56} />
              </button>
            </Tooltip>
            <div className="ag-make-names">
              <Input
                size={28}
                value={name.value}
                {...name.props}
                maxLength={60}
                autoFocus={chief}
                aria-label={s.fieldName}
                invalid={problem === s.nameMissing}
                {...(problem === s.nameMissing ? { 'aria-describedby': `${ids}name-problem` } : {})}
              />
              {!chief && (
                <Input
                  size={28}
                  value={role.value}
                  {...role.props}
                  maxLength={120}
                  aria-label={s.fieldRole}
                  placeholder={s.rolePlaceholder}
                />
              )}
            </div>
          </div>
        )}
        {problem === s.nameMissing && (
          <p className="ag-form-problem" role="alert" id={`${ids}name-problem`}>
            {problem}
          </p>
        )}
        {open === 'face' && (chief || said) && (
          <FaceChooser value={face} onChange={setOwnFace} preview={false} />
        )}
        <div className="ag-make-more">
          {provider === null ? (
            <p className="ag-form-reason" role="status">
              {phase === 'loading' ? s.toolsLoading : s.noTool}
            </p>
          ) : (
            <button
              type="button"
              className="ag-make-line"
              data-control="runs-on"
              data-risky={risky ? '' : undefined}
              aria-expanded={open === 'runs'}
              aria-label={`${m.runsOn}: ${runs.join(', ')}`}
              onClick={toggle('runs')}
            >
              {/* Open, the values are right under it: the line then says only what it is. */}
              {open !== 'runs' && <ProviderMark id={provider.id} size={14} />}
              <span className="ag-make-line-words">
                {open === 'runs' ? m.runsOn : runs.length === 0 ? provider.name : runs.join(' · ')}
              </span>
              <Icon name="chevron-down" size={12} />
            </button>
          )}
          {!chief && said && (
            <button
              type="button"
              className="ag-make-line"
              data-control="instructions"
              aria-expanded={open === 'do'}
              onClick={toggle('do')}
            >
              <span className="ag-make-line-words">{m.howItWorks}</span>
              <Icon name="chevron-down" size={12} />
            </button>
          )}
        </div>
        {open === 'do' && !chief && said && (
          <Textarea
            rows={5}
            maxHeight="14rem"
            value={instructions.value}
            {...instructions.props}
            aria-label={s.fieldInstructions}
          />
        )}
        {open === 'runs' && provider !== null && (
          <div className="ag-make-runs">
            {/* Its menus open downward: up, the picker covered the field above. */}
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
            {!chief && usable && (
              <div className="ag-field" data-field="permission">
                <span>{s.permission}</span>
                <LevelChoice
                  name={`${ids}level`}
                  tool={provider.name}
                  controls={controls}
                  values={values}
                  level={level}
                  onPick={setLevel}
                />
              </div>
            )}
          </div>
        )}
        {/* What a value takes the limits off, and why the tool cannot be used, are never folded away. */}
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
          <Button
            type="submit"
            variant="primary"
            size={36}
            loading={busy}
            disabled={!chief && !said}
            data-action="create"
          >
            {chief ? c.createChiefAction : s.createAction}
          </Button>
        )}
      </div>
    </form>
  );
}

/** A new agent from one sentence: what it should do. */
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
      size="md"
      className="ag-create"
    >
      {last !== null && <CreateForm key={last.round} preset={last.preset} />}
    </Dialog>
  );
}
