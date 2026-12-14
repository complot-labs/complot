/** The agent's routines: what it does on a schedule, when it runs next, how the last run went. */
import { type FormEvent, type ReactElement, useEffect, useId, useState } from 'react';
import type {
  Agent,
  Routine,
  RoutineRun,
  RoutineSchedule,
  RunOutcome,
  Weekday,
} from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { Segmented } from '../../../ui/Segmented';
import { Select } from '../../../ui/Select';
import { SettingsCard } from '../../../ui/Settings';
import { Stepper } from '../../../ui/Stepper';
import { Switch } from '../../../ui/Switch';
import { Textarea } from '../../../ui/Textarea';
import { Tooltip } from '../../../ui/Tooltip';
import { fail, messageOf } from '../actions';
import { chiefStrings } from '../chief/strings';
import { clock, scheduleWords, weekdayName, whenWords } from '../format';
import { useRoutines, useScheduler } from '../routines';
import { chooseThread, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';

type Preset = 'once' | 'hourly' | 'daily' | 'weekly' | 'custom' | 'keep';

interface Draft {
  readonly name: string;
  readonly instruction: string;
  readonly preset: Preset;
  /** `YYYY-MM-DD` and `HH:mm` of a one-time run. */
  readonly date: string;
  readonly time: string;
  readonly hours: number;
  readonly days: readonly Weekday[];
  readonly cron: string;
  readonly target: 'main' | 'own';
}

const pad = (value: number): string => String(value).padStart(2, '0');

function localDate(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** A new routine starts as "every day at nine": the commonest one. */
function blankDraft(): Draft {
  const soon = new Date(Date.now() + 60 * 60_000);
  return {
    name: '',
    instruction: '',
    preset: 'daily',
    date: localDate(soon),
    time: '09:00',
    hours: 1,
    days: [1, 2, 3, 4, 5],
    cron: '0 9 * * 1-5',
    target: 'main',
  };
}

/** The form of an existing routine; a schedule the presets cannot say is kept as it is. */
function draftOf(routine: Routine): Draft {
  const base: Draft = {
    ...blankDraft(),
    name: routine.name,
    instruction: routine.instruction,
    target: routine.target,
  };
  const { schedule } = routine;
  switch (schedule.kind) {
    case 'once': {
      const [date, time] = schedule.at.split('T');
      return { ...base, preset: 'once', date: date ?? base.date, time: time ?? base.time };
    }
    case 'daily':
      return { ...base, preset: 'daily', time: schedule.time };
    case 'weekly':
      return { ...base, preset: 'weekly', days: schedule.days, time: schedule.time };
    case 'cron':
      return { ...base, preset: 'custom', cron: schedule.expression };
    case 'interval':
      return schedule.unit === 'hours' &&
        schedule.from === null &&
        schedule.to === null &&
        schedule.days === null
        ? { ...base, preset: 'hourly', hours: schedule.every }
        : { ...base, preset: 'keep' };
    default:
      return { ...base, preset: 'keep' };
  }
}

/** The schedule a form describes; `null` keeps the routine's own. */
function scheduleOf(draft: Draft): RoutineSchedule | null {
  switch (draft.preset) {
    case 'once':
      return { kind: 'once', at: `${draft.date}T${draft.time}` };
    case 'hourly':
      return {
        kind: 'interval',
        every: draft.hours,
        unit: 'hours',
        from: null,
        to: null,
        days: null,
      };
    case 'daily':
      return { kind: 'daily', time: draft.time };
    case 'weekly':
      return { kind: 'weekly', days: draft.days, time: draft.time };
    case 'custom':
      return { kind: 'cron', expression: draft.cron.trim() };
    case 'keep':
      return null;
  }
}

const WEEK: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];
const PREVIEW_AFTER_MS = 250;

/** When the schedule would first run, or why it is not a schedule, in the engine's words. */
function usePreview(
  schedule: RoutineSchedule | null,
): { when: number | null; problem: string | null } | null {
  const [preview, setPreview] = useState<{ when: number | null; problem: string | null } | null>(
    null,
  );
  const key = schedule === null ? null : JSON.stringify(schedule);
  useEffect(() => {
    if (key === null) {
      setPreview(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      host
        .call('agents.previewSchedule', {
          schedule: JSON.parse(key) as RoutineSchedule,
          timeZone: null,
          count: 1,
        })
        .then(
          (result) => {
            if (live) setPreview({ when: result.times[0] ?? null, problem: null });
          },
          (error: unknown) => {
            if (live) setPreview({ when: null, problem: messageOf(error) });
          },
        );
    }, PREVIEW_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);
  return preview;
}

function RoutineForm({
  agent,
  routine,
  onDone,
}: {
  readonly agent: Agent;
  readonly routine: Routine | null;
  readonly onDone: () => void;
}) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const ids = useId();
  const [draft, setDraft] = useState<Draft>(() =>
    routine === null ? blankDraft() : draftOf(routine),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const schedule = scheduleOf(draft);
  const preview = usePreview(schedule);
  const change = (part: Partial<Draft>): void => {
    setDraft((before) => ({ ...before, ...part }));
    setProblem(null);
  };
  const kept = routine !== null && draftOf(routine).preset === 'keep';

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const name = draft.name.trim();
    const instruction = draft.instruction.trim();
    if (busy) return;
    if (name === '' || instruction === '') {
      // The button is always there; what is missing is said and given the focus.
      setProblem(s.routineMissing);
      document.getElementById(name === '' ? `${ids}name` : `${ids}do`)?.focus();
      return;
    }
    setBusy(true);
    const call =
      routine === null
        ? host.call('agents.createRoutine', {
            agentId: agent.id,
            name,
            instruction,
            schedule: schedule ?? { kind: 'daily', time: draft.time },
            timeZone: null,
            target: draft.target,
          })
        : host.call('agents.updateRoutine', {
            id: routine.id,
            patch: { name, instruction, schedule, timeZone: null, target: draft.target },
          });
    call.then(onDone, (error: unknown) => {
      setBusy(false);
      setProblem(messageOf(error));
    });
  };

  const presets: { value: Preset; label: string }[] = [
    { value: 'once', label: s.presetOnce },
    { value: 'hourly', label: s.presetHourly },
    { value: 'daily', label: s.presetDaily },
    { value: 'weekly', label: s.presetWeekly },
    { value: 'custom', label: s.presetCustom },
  ];
  if (kept && routine !== null) {
    presets.unshift({
      value: 'keep',
      label: s.presetKeep(scheduleWords(routine.schedule, language, s)),
    });
  }

  return (
    <form className="ag-routine-form" onSubmit={submit} data-form="routine">
      <label className="ag-field" htmlFor={`${ids}name`}>
        <span>{s.routineName}</span>
        <Input
          id={`${ids}name`}
          size={28}
          value={draft.name}
          maxLength={80}
          placeholder={s.routineNamePlaceholder}
          autoFocus
          onChange={(event) => change({ name: event.currentTarget.value })}
        />
      </label>
      <label className="ag-field" htmlFor={`${ids}do`}>
        <span>{s.routineInstruction}</span>
        <Textarea
          id={`${ids}do`}
          rows={3}
          maxHeight="9rem"
          value={draft.instruction}
          placeholder={s.routineInstructionPlaceholder}
          onChange={(event) => change({ instruction: event.currentTarget.value })}
        />
      </label>
      <div className="ag-field">
        <span id={`${ids}when`}>{s.routineWhen}</span>
        <div className="ag-routine-when">
          <Select
            size={28}
            labelledBy={`${ids}when`}
            value={draft.preset}
            onValueChange={(preset) => change({ preset })}
            options={presets}
          />
          {draft.preset === 'once' && (
            <>
              <Input
                size={28}
                type="date"
                value={draft.date}
                aria-label={s.routineDate}
                onChange={(event) => change({ date: event.currentTarget.value })}
              />
              <Input
                size={28}
                type="time"
                value={draft.time}
                aria-label={s.routineTime}
                onChange={(event) => change({ time: event.currentTarget.value })}
              />
            </>
          )}
          {draft.preset === 'hourly' && (
            <span className="ag-routine-every">
              {s.routineEvery}
              <Stepper
                value={draft.hours}
                min={1}
                max={24}
                label={s.routineEvery}
                onValueChange={(hours) => change({ hours })}
              />
              {s.routineHours(draft.hours)}
            </span>
          )}
          {(draft.preset === 'daily' || draft.preset === 'weekly') && (
            <Input
              size={28}
              type="time"
              value={draft.time}
              aria-label={s.routineTime}
              onChange={(event) => change({ time: event.currentTarget.value })}
            />
          )}
          {draft.preset === 'custom' && (
            <Input
              size={28}
              value={draft.cron}
              placeholder={s.routineCron}
              aria-label={s.routineCron}
              spellCheck={false}
              onChange={(event) => change({ cron: event.currentTarget.value })}
            />
          )}
        </div>
        {draft.preset === 'weekly' && (
          <fieldset className="ag-days" aria-label={s.routineDays}>
            {WEEK.map((day) => {
              const on = draft.days.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  className="ag-day"
                  aria-pressed={on}
                  aria-label={weekdayName(day, language, 'short')}
                  onClick={() => {
                    const days = on
                      ? draft.days.filter((entry) => entry !== day)
                      : [...draft.days, day];
                    // A week with no day is not a schedule: the last day stays.
                    if (days.length > 0) change({ days });
                  }}
                >
                  {weekdayName(day, language, 'narrow')}
                </button>
              );
            })}
          </fieldset>
        )}
        {draft.preset === 'custom' && <span className="ag-routine-hint">{s.routineCron}</span>}
      </div>
      <div className="ag-field">
        <span>{s.routineWhere}</span>
        <Segmented
          label={s.routineWhere}
          value={draft.target}
          onValueChange={(target) => change({ target })}
          block
          options={[
            { value: 'main', label: s.routineWhereMain },
            { value: 'own', label: s.routineWhereOwn },
          ]}
        />
      </div>
      <p
        className="ag-routine-preview"
        role="status"
        data-problem={(problem ?? preview?.problem) != null ? '' : undefined}
      >
        {problem ??
          (preview === null
            ? ' '
            : (preview.problem ??
              (preview.when === null
                ? s.routinePreviewNone
                : s.routinePreview(whenWords(preview.when, Date.now(), language, s)))))}
      </p>
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={28} onClick={onDone}>
          {s.cancel}
        </Button>
        <Button type="submit" size={28} variant="primary" loading={busy} data-action="save-routine">
          {routine === null ? s.routineCreate : s.routineSave}
        </Button>
      </div>
    </form>
  );
}

/** The compact form in a popover that opens from `trigger`. */
function RoutineEditor({
  agent,
  routine,
  trigger,
  open,
  onOpenChange,
}: {
  readonly agent: Agent;
  readonly routine: Routine | null;
  readonly trigger: ReactElement<Record<string, unknown>>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const s = useStrings(agentsStrings);
  return (
    <Popover
      trigger={trigger}
      title={routine === null ? s.routineNew : s.routineEdit}
      side="left"
      align="start"
      open={open}
      onOpenChange={onOpenChange}
      className="ag-routine-pop"
    >
      {open && <RoutineForm agent={agent} routine={routine} onDone={() => onOpenChange(false)} />}
    </Popover>
  );
}

const OUTCOME_WORDS = {
  completed: 'outcomeCompleted',
  failed: 'outcomeFailed',
  interrupted: 'outcomeInterrupted',
  cancelled: 'outcomeRunCancelled',
  missed: 'outcomeMissed',
  skipped: 'outcomeSkipped',
} as const satisfies Record<RunOutcome, keyof AgentsStrings>;

/** What the second line of a routine says: its schedule, and when it runs next or why it does not. */
function stateWords(
  routine: Routine,
  agent: Agent,
  now: number,
  language: Language,
  s: AgentsStrings,
): string {
  const schedule = scheduleWords(routine.schedule, language, s);
  let state: string;
  if (routine.running) state = s.routineRunning;
  else if (!routine.active) {
    state =
      routine.pausedReason === 'failures'
        ? s.routinePausedFailures
        : routine.pausedReason === 'agent'
          ? s.routinePausedAgent
          : routine.pausedReason === 'finished'
            ? s.routineFinished
            : s.routinePausedPerson;
  } else if (agent.paused) state = s.routineAgentPaused;
  else if (routine.nextRunAt === null) state = s.routineFinished;
  // A schedule that names its own hour already says when it runs next.
  else if (routine.schedule.kind !== 'interval' && routine.schedule.kind !== 'cron')
    return schedule;
  else state = s.routineNext(whenWords(routine.nextRunAt, now, language, s));
  return `${schedule} · ${state}`;
}

function RoutineRow({
  agent,
  routine,
  focused,
}: {
  readonly agent: Agent;
  readonly routine: Routine;
  readonly focused: boolean;
}) {
  const s = useStrings(agentsStrings);
  const c = useStrings(chiefStrings);
  const language = useLanguage();
  const { conversations } = useAgents();
  const [editing, setEditing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // "next in 12 min" is read again when the routine changes; nothing ticks.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed routine is the moment to read the clock again
  useEffect(() => setNow(Date.now()), [routine]);

  // A briefing's last run may have found nothing new: then it says so quietly, with nothing to open.
  const [lastRun, setLastRun] = useState<RoutineRun | null>(null);
  useEffect(() => {
    if (!routine.briefing || routine.lastRunAt === null) return;
    let live = true;
    host
      .call('agents.runs', { routineId: routine.id, limit: 1 })
      .then((runs) => {
        if (live) setLastRun(runs[0] ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [routine.briefing, routine.id, routine.lastRunAt]);
  const quiet = routine.briefing && lastRun?.nothingNew === true;

  const openRun = (): void => {
    host
      .call('agents.runs', { routineId: routine.id, limit: 5 })
      .then((runs) => {
        // A skipped fire has no conversation of its own: open the run that held it.
        const threadId = runs.find((run) => run.threadId !== null)?.threadId ?? routine.threadId;
        if (threadId == null) return;
        const entry = (conversations[agent.id] ?? []).find((c) => c.thread.id === threadId);
        chooseThread(agent.id, entry?.main === true ? null : threadId);
      })
      .catch(fail);
  };
  const remove = (): void => {
    void confirm({
      title: s.routineDeleteTitle(routine.name),
      body: s.routineDeleteBody,
      confirmLabel: s.routineDelete,
      danger: true,
    }).then((yes) => {
      if (yes) void host.call('agents.removeRoutine', { id: routine.id }).catch(fail);
    });
  };

  return (
    <li
      className="ag-routine"
      data-routine={routine.id}
      data-focused={focused ? '' : undefined}
      data-running={routine.running ? '' : undefined}
      data-briefing={routine.briefing ? '' : undefined}
    >
      <div className="ag-routine-text">
        <span className="ag-routine-name">
          {routine.name}
          {/* Its name says what it does; the mark after it says it is the chief's briefing,
              and every name keeps the same left edge. */}
          {routine.briefing && (
            <Tooltip label={c.briefing} side="top">
              <span
                className="ag-routine-mark"
                data-mark="briefing"
                role="img"
                aria-label={c.briefing}
              >
                <Icon name="calendar-clock" size={12} />
              </span>
            </Tooltip>
          )}
        </span>
        <span className="ag-routine-when-words">
          {stateWords(routine, agent, now, language, s)}
        </span>
        {quiet && routine.lastRunAt !== null && (
          <span className="ag-routine-last" data-outcome="nothingNew">
            {s.routineLast(s.outcomeNothingNew, whenWords(routine.lastRunAt, now, language, s))}
          </span>
        )}
        {!quiet && routine.lastRunAt !== null && routine.lastOutcome !== null && (
          <span className="ag-routine-last" data-outcome={routine.lastOutcome}>
            {routine.lastOutcome === 'skipped' && routine.lastHold != null ? (
              // A skip says why on its own line, the reason in the ink an explanation reads in.
              <>
                {s.skippedAt(whenWords(routine.lastRunAt, now, language, s))}
                {': '}
                <span className="ag-routine-why">
                  {(routine.lastHold.reason === 'waiting' ? s.heldWaiting : s.heldRunning)(
                    clock(routine.lastHold.since, language),
                  )}
                </span>
              </>
            ) : (
              s.routineLast(
                s[OUTCOME_WORDS[routine.lastOutcome]],
                whenWords(routine.lastRunAt, now, language, s),
              )
            )}
            {' · '}
            <button type="button" className="ag-link" onClick={openRun}>
              {s.routineOpenRun}
            </button>
          </span>
        )}
      </div>
      <Switch
        label={s.routineActive(routine.name)}
        checked={routine.active}
        onCheckedChange={(active) =>
          void host.call('agents.setRoutineActive', { id: routine.id, active }).catch(fail)
        }
      />
      <RoutineEditor
        agent={agent}
        routine={routine}
        open={editing}
        onOpenChange={setEditing}
        trigger={<IconButton label={s.routineEdit} icon="pencil" size={24} />}
      />
      <Menu
        side="bottom"
        align="end"
        trigger={<IconButton label={s.routineMore(routine.name)} icon="ellipsis" size={24} />}
      >
        {!routine.running && !agent.paused && (
          <MenuItem
            icon="play"
            onSelect={() => void host.call('agents.runRoutine', { id: routine.id }).catch(fail)}
          >
            {s.routineRunNow}
          </MenuItem>
        )}
        {!routine.running && !agent.paused && <MenuSeparator />}
        <MenuItem icon="trash" tone="danger" onSelect={remove}>
          {s.routineDelete}
        </MenuItem>
      </Menu>
    </li>
  );
}

/**
 * The chief of staff's daily briefing, turned on here once the chief exists:
 * the person picks the time. It is never on unless they do (a routine spends
 * their plan on a timer).
 */
function BriefingOffer() {
  const c = useStrings(chiefStrings);
  const [at, setAt] = useState('09:00');
  const [busy, setBusy] = useState(false);
  const turnOn = (): void => {
    setBusy(true);
    host
      .call('agents.briefingPreset', { time: at, timeZone: null })
      .catch(fail)
      .finally(() => setBusy(false));
  };
  return (
    <div className="ag-briefing-offer" data-offer="briefing">
      <div className="ch-brief-pick">
        <span className="ag-briefing-label">{c.briefDaily}</span>
        <Input
          size={28}
          type="time"
          value={at}
          aria-label={c.briefDaily}
          onChange={(event) => setAt(event.currentTarget.value || '09:00')}
        />
        <Button
          size={28}
          variant="outline"
          loading={busy}
          data-action="briefing-on"
          onClick={turnOn}
        >
          {c.briefTurnOn}
        </Button>
      </div>
    </div>
  );
}

export function RoutinesSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(agentsStrings);
  const routines = useRoutines(agent.id);
  const scheduler = useScheduler();
  const { detailsFocus } = useAgents();
  const [creating, setCreating] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  // A notice named one routine: it is marked until the person looks elsewhere.
  if (detailsFocus?.section === 'routines' && detailsFocus.subject !== focused) {
    setFocused(detailsFocus.subject);
  }
  return (
    <SettingsCard label={s.routines}>
      <div className="ag-detail-block">
        {routines.phase === 'error' && <p className="ag-detail-note">{routines.error}</p>}
        {routines.phase === 'ready' &&
          agent.primary &&
          !routines.list.some((routine) => routine.briefing) && <BriefingOffer />}
        {routines.phase === 'ready' && routines.list.length === 0 && !agent.primary && (
          <p className="ag-detail-note">{s.routineEmpty}</p>
        )}
        {routines.list.length > 0 && (
          <ul className="ag-routines">
            {routines.list.map((routine) => (
              <RoutineRow
                key={routine.id}
                agent={agent}
                routine={routine}
                focused={focused === routine.id}
              />
            ))}
          </ul>
        )}
        <div className="ag-detail-start">
          <RoutineEditor
            agent={agent}
            routine={null}
            open={creating}
            onOpenChange={setCreating}
            trigger={
              <Button size={28} icon="plus" data-action="new-routine">
                {s.routineNew}
              </Button>
            }
          />
        </div>
        <p className="ag-detail-quiet">
          {scheduler?.catchUp === true ? s.routineNoteCatchUp : s.routineNote}
        </p>
      </div>
    </SettingsCard>
  );
}
