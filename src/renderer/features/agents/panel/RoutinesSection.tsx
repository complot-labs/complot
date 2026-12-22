/** The agent's routines: what it does on a schedule, when it runs next, how the last run went. */
import {
  cloneElement,
  type FormEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useState,
} from 'react';
import type {
  Agent,
  Routine,
  RoutineRun,
  RoutineSchedule,
  RoutineTarget,
  Weekday,
} from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { type Life, REASON_LIMIT, untilParts } from '../../../../shared/routine-life';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { DateField } from '../../../ui/DateField';
import { Dialog } from '../../../ui/Dialog';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { Segmented } from '../../../ui/Segmented';
import { Select } from '../../../ui/Select';
import { Stepper } from '../../../ui/Stepper';
import { Switch } from '../../../ui/Switch';
import { Textarea } from '../../../ui/Textarea';
import { TimeField } from '../../../ui/TimeField';
import { Tooltip } from '../../../ui/Tooltip';
import { fail, messageOf } from '../actions';
import { chiefStrings } from '../chief/strings';
import { scheduleWords, weekdayName, whenWords } from '../format';
import { readingStrings } from '../reading/strings';
import { useRoutines } from '../routines';
import { StartAgain } from '../schedule/StartAgain';
import { type ScheduleStrings, scheduleStrings } from '../schedule/strings';
import { fromCapital, heldWords, pastWords, routineLine } from '../schedule/words';
import { chooseThread, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';

type Preset = 'once' | 'hourly' | 'daily' | 'weekly' | 'custom' | 'keep';
/** How long it runs; `undecided`: a routine from before lives, which its agent sets on its next run. */
type Lasts = 'always' | 'until' | 'when' | 'undecided';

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
  readonly target: RoutineTarget;
  /** Why it exists, in the person's words. */
  readonly reason: string;
  readonly lasts: Lasts;
  /** `YYYY-MM-DD` and `HH:mm` of its end (`lasts: 'until'`). */
  readonly endDate: string;
  readonly endTime: string;
  /** What ends it (`lasts: 'when'`). */
  readonly condition: string;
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
    reason: '',
    lasts: 'always',
    endDate: localDate(new Date(Date.now() + 7 * 24 * 60 * 60_000)),
    endTime: '23:59',
    condition: '',
  };
}

/** The form's life fields of a routine's life. */
function lastsOf(life: Life | null | undefined): Partial<Draft> {
  if (life == null) return { lasts: 'undecided' };
  if (life.kind === 'always') return { lasts: 'always' };
  if (life.kind === 'when') return { lasts: 'when', condition: life.condition };
  const { date } = untilParts(life.at);
  return { lasts: 'until', endDate: date, endTime: life.at.split('T')[1] ?? '23:59' };
}

/** The life a form says; `undefined` leaves it as it is (not decided, or a one-time routine). */
function lifeOf(draft: Draft): Life | undefined {
  if (draft.preset === 'once') return undefined;
  switch (draft.lasts) {
    case 'always':
      return { kind: 'always' };
    case 'until':
      return { kind: 'until', at: `${draft.endDate}T${draft.endTime}` };
    case 'when':
      return { kind: 'when', condition: draft.condition.trim() };
    case 'undecided':
      return undefined;
  }
}

/** The form of an existing routine; a schedule the presets cannot say is kept as it is. */
function draftOf(routine: Routine): Draft {
  const base: Draft = {
    ...blankDraft(),
    name: routine.name,
    instruction: routine.instruction,
    target: routine.target,
    reason: routine.reason ?? '',
    ...lastsOf(routine.life),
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

/** How many runs ahead the form shows before it is saved: what it will really do. */
const PREVIEW_COUNT = 3;

interface Preview {
  readonly when: number | null;
  /** The runs after the first, up to two. */
  readonly after: readonly number[];
  readonly problem: string | null;
}

/** When the schedule would run next, or why it is not a schedule, in the engine's words. */
function usePreview(schedule: RoutineSchedule | null, routine: Routine | null): Preview | null {
  const [preview, setPreview] = useState<Preview | null>(null);
  const key = schedule === null ? null : JSON.stringify(schedule);
  // Its own clock, and its own times while they are not changed.
  const routineId = routine?.id ?? null;
  const timeZone = routine?.timeZone ?? null;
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
          timeZone,
          count: PREVIEW_COUNT,
          routineId,
        })
        .then(
          (result) => {
            if (live) {
              setPreview({
                when: result.times[0] ?? null,
                after: result.times.slice(1),
                problem: null,
              });
            }
          },
          (error: unknown) => {
            if (live) setPreview({ when: null, after: [], problem: messageOf(error) });
          },
        );
    }, PREVIEW_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, routineId, timeZone]);
  return preview;
}

/** Where a new routine starts: a day and a time picked on the schedule's ruler. */
export interface RoutineStart {
  readonly date: string;
  readonly time: string;
}

function RoutineForm({
  agent: given,
  routine,
  onDone,
  start,
  agents,
  dialog = false,
}: {
  readonly agent: Agent;
  readonly routine: Routine | null;
  readonly onDone: () => void;
  readonly start?: RoutineStart;
  /** The agents a new routine can be for (the schedule's form); left out, it is `agent`'s. */
  readonly agents?: readonly Agent[];
  /** In a dialog (the panel's): the dialog's side padding, and its 36 px actions. */
  readonly dialog?: boolean;
}) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const ids = useId();
  const [draft, setDraft] = useState<Draft>(() =>
    routine === null
      ? { ...blankDraft(), ...(start === undefined ? {} : { preset: 'daily', ...start }) }
      : draftOf(routine),
  );
  const [agentId, setAgentId] = useState(given.id);
  const agent = agents?.find((entry) => entry.id === agentId) ?? given;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const schedule = scheduleOf(draft);
  const preview = usePreview(schedule, routine);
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
    const life = lifeOf(draft);
    if (life?.kind === 'until' && draft.endDate === '') {
      setProblem(w.missingEnd);
      return;
    }
    if (life?.kind === 'when' && life.condition === '') {
      setProblem(w.missingCondition);
      document.getElementById(`${ids}until`)?.focus();
      return;
    }
    const reason = draft.reason.trim();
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
            // Made by hand: its reason is what the person says, else what it does.
            reason: reason === '' ? instruction.slice(0, REASON_LIMIT) : reason,
            ...(life === undefined ? {} : { life }),
          })
        : host.call('agents.updateRoutine', {
            id: routine.id,
            patch: {
              name,
              instruction,
              schedule,
              timeZone: null,
              target: draft.target,
              reason: reason === '' ? null : reason,
              // A life sent again as it was would count as a new start ("keep it?" asked anew).
              ...(life === undefined || JSON.stringify(life) === JSON.stringify(routine.life)
                ? {}
                : { life }),
            },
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
    <form
      className="ag-routine-form"
      onSubmit={submit}
      data-form="routine"
      data-dialog={dialog ? '' : undefined}
    >
      <div className="ag-routine-fields">
        {agents !== undefined && routine === null && (
          <div className="ag-field">
            <span id={`${ids}for`}>{w.addFor}</span>
            <Select
              size={28}
              labelledBy={`${ids}for`}
              value={agentId}
              onValueChange={setAgentId}
              options={agents.map((entry) => ({ value: entry.id, label: entry.name }))}
            />
          </div>
        )}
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
        <label className="ag-field" htmlFor={`${ids}why`}>
          <span>{w.reason}</span>
          <Input
            id={`${ids}why`}
            size={28}
            value={draft.reason}
            maxLength={REASON_LIMIT}
            placeholder={w.reasonPlaceholder}
            data-field="reason"
            onChange={(event) => change({ reason: event.currentTarget.value })}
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
                <DateField
                  value={draft.date}
                  language={language}
                  label={s.routineDate}
                  min={localDate(new Date())}
                  field="date"
                  onValueChange={(date) => change({ date })}
                />
                <TimeField
                  value={draft.time}
                  language={language}
                  label={s.routineTime}
                  onValueChange={(time) => change({ time })}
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
              <TimeField
                value={draft.time}
                language={language}
                label={s.routineTime}
                onValueChange={(time) => change({ time })}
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
        {draft.preset !== 'once' && (
          <div className="ag-field">
            <span id={`${ids}lasts`}>{w.lasts}</span>
            <div className="ag-routine-when">
              <Select
                size={28}
                labelledBy={`${ids}lasts`}
                value={draft.lasts === 'undecided' ? null : draft.lasts}
                placeholder={w.undecidedShort}
                onValueChange={(lasts) => change({ lasts })}
                options={[
                  { value: 'always', label: w.lastsAlways },
                  { value: 'until', label: w.lastsUntil },
                  { value: 'when', label: w.lastsWhen },
                ]}
              />
              {draft.lasts === 'until' && (
                <DateField
                  value={draft.endDate}
                  language={language}
                  label={w.endDate}
                  min={localDate(new Date())}
                  field="end-date"
                  onValueChange={(endDate) => change({ endDate })}
                />
              )}
            </div>
            {draft.lasts === 'when' && (
              <Input
                id={`${ids}until`}
                size={28}
                value={draft.condition}
                maxLength={200}
                aria-label={w.lastsCondition}
                placeholder={w.lastsConditionPlaceholder}
                data-field="condition"
                onChange={(event) => change({ condition: event.currentTarget.value })}
              />
            )}
          </div>
        )}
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
              { value: 'each', label: s.routineWhereEach },
            ]}
          />
        </div>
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
                : // 'First run' only for a routine that never ran; one that ran says its next.
                  // The two after it say what it will really do over time.
                  [
                    (routine?.lastRunAt == null ? s.routinePreview : s.routinePreviewNext)(
                      whenWords(preview.when, Date.now(), language, s),
                    ),
                    ...(preview.after.length === 0
                      ? []
                      : [
                          s.routinePreviewThen(
                            preview.after
                              .map((at) => whenWords(at, Date.now(), language, s))
                              .join(', '),
                          ),
                        ]),
                  ].join(' · '))))}
      </p>
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button size={dialog ? 36 : 28} onClick={onDone}>
          {s.cancel}
        </Button>
        <Button
          type="submit"
          size={dialog ? 36 : 28}
          variant="primary"
          loading={busy}
          data-action="save-routine"
        >
          {routine === null ? s.routineCreate : s.routineSave}
        </Button>
      </div>
    </form>
  );
}

/**
 * The panel's routine form: a dialog of the kit's, as the watch form is, so a short window gives
 * it the room it has (clear of the title bar), its fields scroll and Save stays in sight.
 */
export function RoutineDialog({
  agent,
  routine,
  trigger,
  open,
  onOpenChange,
}: {
  readonly agent: Agent;
  readonly routine: Routine | null;
  /** Left out: something else opens it (the card's one Add). */
  readonly trigger?: ReactElement<Record<string, unknown>>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const s = useStrings(agentsStrings);
  return (
    <>
      {trigger !== undefined && cloneElement(trigger, { onClick: () => onOpenChange(true) })}
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={routine === null ? s.addAtTime : s.routineEdit}
        size="md"
        className="ag-routine-dialog"
      >
        {open && (
          <RoutineForm agent={agent} routine={routine} onDone={() => onOpenChange(false)} dialog />
        )}
      </Dialog>
    </>
  );
}

/** The compact form in a popover that opens from `trigger`. */
export function RoutineEditor({
  agent,
  routine,
  trigger,
  open,
  onOpenChange,
  start,
  agents,
  side = 'left',
  anchor,
  within,
}: {
  readonly agent: Agent;
  readonly routine: Routine | null;
  readonly trigger: ReactElement<Record<string, unknown>>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly start?: RoutineStart;
  readonly agents?: readonly Agent[];
  readonly side?: 'left' | 'right' | 'top' | 'bottom';
  /** What it opens under (the row), when not its trigger. */
  readonly anchor?: RefObject<Element | null>;
  /** The surface it stays inside: in the side panel, the panel. */
  readonly within?: Element | null;
}) {
  const s = useStrings(agentsStrings);
  return (
    <Popover
      trigger={trigger}
      title={routine === null ? s.routineNew : s.routineEdit}
      side={side}
      align="start"
      {...(anchor === undefined ? {} : { anchor })}
      {...(within == null ? {} : { boundary: within })}
      open={open}
      onOpenChange={onOpenChange}
      className="ag-routine-pop"
    >
      {open && (
        <RoutineForm
          agent={agent}
          routine={routine}
          onDone={() => onOpenChange(false)}
          {...(start === undefined ? {} : { start })}
          {...(agents === undefined ? {} : { agents })}
        />
      )}
    </Popover>
  );
}

/**
 * The one grey line of a routine in the card: how often and how long ("Weekdays at 9:00 am ·
 * until December 20"), and, for one that runs on a cycle, when next (the card has no time
 * column). An ended routine says why it ended, and when.
 */
export function secondLine(
  routine: Routine,
  agent: Agent,
  now: number,
  language: Language,
  s: AgentsStrings,
  w: ScheduleStrings,
): string {
  const ended = routine.ended ?? null;
  // A one-time routine that ran is done, not ended: when it ran.
  if (ended?.by === 'ran') return w.markRan(pastWords(ended.at, now, language, s));
  if (ended !== null) {
    return [fromCapital(ended.reason), whenWords(ended.at, now, language, s)]
      .filter((part) => part !== '')
      .join(' · ');
  }
  const line = routineLine(routine, agent.paused, now, language, s, w, false);
  if (routine.running) return `${line} · ${s.routineRunning}`;
  const cycle = routine.schedule.kind === 'interval' || routine.schedule.kind === 'cron';
  if (!cycle || !routine.active || agent.paused || routine.nextRunAt === null) return line;
  // A run that waits is the next one, and the line said until when.
  if (routine.waits != null) return line;
  return `${line} · ${s.routineNext(whenWords(routine.nextRunAt, now, language, s))}`;
}

/** A line and its action: the action keeps the line's last word with it, never alone. */
function Tail({ text, children }: { readonly text: string; readonly children: ReactNode }) {
  const cut = text.lastIndexOf(' ');
  return (
    <>
      {cut < 0 ? '' : text.slice(0, cut + 1)}
      <span className="ag-nowrap">
        {cut < 0 ? text : text.slice(cut + 1)}
        {' · '}
        {children}
      </span>
    </>
  );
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
  const w = useStrings(scheduleStrings);
  const r = useStrings(readingStrings);
  const c = useStrings(chiefStrings);
  const language = useLanguage();
  const { conversations } = useAgents();
  const [editing, setEditing] = useState(false);
  // The form opens under the row and stays inside the panel.
  // A one-time routine that ran is done: no Ended, no Start again (its time has passed).
  const ranOnce = routine.ended?.by === 'ran';
  const ended = routine.ended != null && !ranOnce;
  // One that was missed can only be run by hand: its time will not come again.
  const missedOnce = !routine.active && routine.pausedReason === 'finished' && !ranOnce;
  const [now, setNow] = useState(() => Date.now());
  // "next in 12 min" is read again when the routine changes; nothing ticks.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed routine is the moment to read the clock again
  useEffect(() => setNow(Date.now()), [routine]);

  // The last run, when it has something to say: a briefing's may have found nothing new; a
  // failed one says why; a skipped one says which run held it.
  const [lastRun, setLastRun] = useState<RoutineRun | null>(null);
  const telling =
    routine.briefing || routine.lastOutcome === 'failed' || routine.lastOutcome === 'skipped';
  useEffect(() => {
    if (!telling || routine.lastRunAt === null) return;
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
  }, [telling, routine.id, routine.lastRunAt]);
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
      body: routine.target === 'each' ? s.routineDeleteBodyEach : s.routineDeleteBody,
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
      data-ended={ended ? '' : undefined}
    >
      <div className="ag-routine-text">
        <span className="ag-routine-name">
          {/* Why it exists shows on hover; the form shows it to edit. */}
          {routine.reason != null && routine.reason !== '' ? (
            <Tooltip label={routine.reason} side="top">
              <span className="ag-routine-title" data-reason="">
                {ended ? r.ended(routine.name) : routine.name}
              </span>
            </Tooltip>
          ) : ended ? (
            r.ended(routine.name)
          ) : (
            routine.name
          )}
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
          {secondLine(routine, agent, now, language, s, w)}
        </span>
        {quiet && routine.lastRunAt !== null && (
          <span className="ag-routine-last" data-outcome="nothingNew">
            {s.routineLast(s.outcomeNothingNew, whenWords(routine.lastRunAt, now, language, s))}
          </span>
        )}
        {/* One grey line above; a second only when the last run needs the person: a failure
            says why and runs again, a skip says which run held it. The action keeps the last
            word with it, never alone on a line. */}
        {!ended &&
          !routine.running &&
          routine.lastRunAt !== null &&
          routine.lastOutcome === 'failed' && (
            <span className="ag-routine-last" data-outcome="failed">
              <Tail
                text={(() => {
                  const said = w.markFailed(whenWords(routine.lastRunAt, now, language, s));
                  const why = lastRun?.outcome === 'failed' ? (lastRun.error ?? '') : '';
                  return why === '' ? said : w.markWhy(said, why);
                })()}
              >
                <button
                  type="button"
                  className="ag-link"
                  data-action="run-again"
                  disabled={agent.paused}
                  onClick={() =>
                    void host.call('agents.runRoutine', { id: routine.id }).catch(fail)
                  }
                >
                  {w.runAgain}
                </button>
              </Tail>
            </span>
          )}
        {/* Its time passed with the app closed or the computer asleep: it is not run late by
            itself, and one press runs it. */}
        {!ended &&
          !routine.running &&
          routine.waits == null &&
          routine.lastOutcome === 'missed' &&
          routine.missedAt != null && (
            <span className="ag-routine-last" data-outcome="missed">
              <Tail text={w.markMissed(pastWords(routine.missedAt, now, language, s))}>
                <button
                  type="button"
                  className="ag-link"
                  data-action="run-now"
                  disabled={agent.paused}
                  onClick={() =>
                    void host.call('agents.runRoutine', { id: routine.id }).catch(fail)
                  }
                >
                  {s.routineRunNow}
                </button>
              </Tail>
            </span>
          )}
        {!ended &&
          !routine.running &&
          routine.lastRunAt !== null &&
          routine.lastOutcome === 'skipped' &&
          routine.lastHold != null && (
            <span className="ag-routine-last" data-outcome="skipped">
              <Tail
                text={heldWords(routine.lastRunAt, routine.lastHold, routine.name, language, w)}
              >
                <button type="button" className="ag-link" onClick={openRun}>
                  {s.routineOpenRun}
                </button>
              </Tail>
            </span>
          )}
      </div>
      {ranOnce || missedOnce ? null : ended ? (
        <StartAgain kind="routine" id={routine.id} name={routine.name} variant="outline" />
      ) : (
        <Switch
          label={s.routineActive(routine.name)}
          checked={routine.active}
          onCheckedChange={(active) =>
            void host.call('agents.setRoutineActive', { id: routine.id, active }).catch(fail)
          }
        />
      )}
      <RoutineDialog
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
        {!routine.running && !agent.paused && !ended && !ranOnce && (
          <MenuItem
            icon="play"
            onSelect={() => void host.call('agents.runRoutine', { id: routine.id }).catch(fail)}
          >
            {s.routineRunNow}
          </MenuItem>
        )}
        {!routine.running && !agent.paused && !ended && !ranOnce && <MenuSeparator />}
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
  const language = useLanguage();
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
        <TimeField value={at} language={language} label={c.briefDaily} onValueChange={setAt} />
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

/**
 * The agent's routines (what it does at a time), as rows of the "On its own" card, which holds
 * the one Add, the note and the way to the schedule.
 */
export function RoutineRows({
  agent,
  which = 'alive',
}: {
  readonly agent: Agent;
  /** The ones that run, or the ended ones kept a while (the card's closed "Ended" line). */
  readonly which?: 'alive' | 'ended';
}) {
  const routines = useRoutines(agent.id);
  const listed = routines.list.filter((routine) => (routine.ended != null) === (which === 'ended'));
  const { detailsFocus } = useAgents();
  const [focused, setFocused] = useState<string | null>(null);
  // A notice named one routine: it is marked until the person looks elsewhere.
  if (detailsFocus?.section === 'routines' && detailsFocus.subject !== focused) {
    setFocused(detailsFocus.subject);
  }
  return (
    <>
      {which === 'alive' && routines.phase === 'error' && (
        <p className="ag-detail-note">{routines.error}</p>
      )}
      {which === 'alive' &&
        routines.phase === 'ready' &&
        agent.primary &&
        !routines.list.some((routine) => routine.briefing) && <BriefingOffer />}
      {listed.length > 0 && (
        <ul className="ag-routines" data-list="routines" data-which={which}>
          {listed.map((routine) => (
            <RoutineRow
              key={routine.id}
              agent={agent}
              routine={routine}
              focused={focused === routine.id}
            />
          ))}
        </ul>
      )}
    </>
  );
}
