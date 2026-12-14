/**
 * The Schedule: everything set to happen across every agent, in the main area in place of the
 * room. Now (what runs, the watches that look), Next (by day; the nearest counts down while it
 * is on screen), Before (the last runs as marks), and what ended, kept a while. One field on top
 * adds a routine in the person's own words.
 */
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  Agent,
  AgentStatus,
  Routine,
  RoutineRun,
  ScheduleReading,
} from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { ENDED_KEPT_DAYS } from '../../../../shared/routine-life';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { watchOnScreen } from '../../../lib/on-screen';
import { thePace } from '../../../lib/pacer';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { GroupLabel } from '../../../ui/GroupLabel';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Menu, MenuItem, MenuSeparator } from '../../../ui/Menu';
import { ScrollArea } from '../../../ui/ScrollArea';
import { Select } from '../../../ui/Select';
import { Switch } from '../../../ui/Switch';
import { toast } from '../../../ui/Toast';
import { Tooltip } from '../../../ui/Tooltip';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { activityWords } from '../activity';
import { agentPaint } from '../colors';
import { clock, dateOf, scheduleWords, whenWords } from '../format';
import { RoutineEditor, type RoutineStart } from '../panel/RoutinesSection';
import { agentOf, chooseThread, selectAgent, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { openAt } from '../team';
import { useWatches } from '../watches';
import { DayRuler, WeekStrip } from './DayRuler';
import {
  dayStartOf,
  hhmm,
  leftOf,
  MARK_SIZE,
  marksThatFit,
  type NextGroup,
  type NextRow,
  partsOf,
} from './model';
import { StartAgain } from './StartAgain';
import { closeSchedule, useSchedule } from './store';
import { type ScheduleStrings, scheduleStrings } from './strings';
import { fromCapital, hasHour, lifeWords, markWords, nextDayWords, routineLine } from './words';
import './schedule.css';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The nearest time counts down once it is this close. */
const COUNTDOWN_WITHIN = 24 * HOUR;
const READ_AFTER_MS = 250;

/** `now`, read again every minute while `element` is on screen and the window shows. */
function useMinute(element: { readonly current: Element | null }): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const target = element.current;
    if (target === null) return;
    const loop = thePace().every(MINUTE, () => setNow(Date.now()), { motion: false, live: false });
    const unwatch = watchOnScreen(target, (seen) => {
      loop.setLive(seen);
      if (seen) setNow(Date.now());
    });
    return () => {
      unwatch();
      loop.stop();
    };
  }, [element]);
  return now;
}

/**
 * "In 14 min": what is left to the nearest time, once a minute, only while it is on screen.
 * Whole minutes: a second hand redrew the screen every second and cost a tenth of a core at rest.
 */
function Countdown({ at }: { readonly at: number }) {
  const w = useStrings(scheduleStrings);
  const ref = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const target = ref.current;
    if (target === null) return;
    const loop = thePace().every(MINUTE, () => setNow(Date.now()), { motion: false, live: false });
    const unwatch = watchOnScreen(target, (seen) => {
      loop.setLive(seen);
      if (seen) setNow(Date.now());
    });
    return () => {
      unwatch();
      loop.stop();
    };
  }, []);
  return (
    <span ref={ref} className="sc-countdown" data-countdown="">
      {w.countdown(leftOf(at - now))}
    </span>
  );
}

/** A face for a row that is not running: whatever else its agent does, this waits. */
const restingOf = (status: AgentStatus | undefined): AgentStatus | undefined =>
  status?.state === 'working' ? undefined : status;

function openRoutine(routine: Routine): void {
  closeSchedule();
  if (routine.threadId !== null) openAt(routine.agentId, routine.threadId, null);
  else {
    selectAgent(routine.agentId);
    chooseThread(routine.agentId, null);
  }
}

function openRun(run: RoutineRun): void {
  closeSchedule();
  if (run.threadId === null) selectAgent(run.agentId);
  else openAt(run.agentId, run.threadId, null, run.turnId);
}

function removeRoutine(routine: Routine, w: ScheduleStrings): void {
  void confirm({
    title: w.deleteTitle(routine.name),
    body: w.deleteBody,
    confirmLabel: w.delete,
    danger: true,
  }).then((yes) => {
    if (yes) void host.call('agents.removeRoutine', { id: routine.id }).catch(fail);
  });
}

/** The last runs of a routine as marks, oldest first: ran, had news, failed, skipped. */
/**
 * How many marks the room of `ref` holds, measured again whenever that room changes; `null`
 * when not asked (`on` false) or not measured yet.
 */
function useMarksThatFit(ref: RefObject<HTMLElement | null>, on: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!on || element === null) return;
    const measure = (): void => {
      const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0;
      setCount(marksThatFit(element.clientWidth, MARK_SIZE, gap));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, on]);
  return on ? count : null;
}

function Marks({
  routine,
  runs,
  now,
  fit = false,
}: {
  readonly routine: Routine;
  readonly runs: readonly RoutineRun[];
  readonly now: number;
  /**
   * In a Before row the sentence keeps its one line: the marks take the room left beside it,
   * the newest kept, the oldest given up first.
   */
  readonly fit?: boolean;
}) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const room = useRef<HTMLFieldSetElement>(null);
  const fits = useMarksThatFit(room, fit);
  const onKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const marks = [...event.currentTarget.querySelectorAll<HTMLElement>('.sc-mark')];
    const index = marks.indexOf(document.activeElement as HTMLElement);
    const next = marks[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (index < 0 || next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  };
  const marked = [...runs].reverse().flatMap((run) => {
    const words = markWords(run, routine.name, now, language, s, w);
    return words === null ? [] : [{ run, words }];
  });
  const shown = fits === null ? marked : marked.slice(Math.max(0, marked.length - fits));
  return (
    <fieldset
      ref={room}
      className="sc-marks"
      aria-label={w.marksOf(routine.name)}
      onKeyDown={onKeyDown}
      data-fit={fit ? '' : undefined}
      data-hidden={fits !== null && fits < marked.length ? marked.length - fits : undefined}
    >
      {shown.map(({ run, words }) => {
        return (
          <Tooltip key={run.id} label={words.line} side="top">
            <button
              type="button"
              className="sc-mark"
              data-mark={words.mark}
              data-run={run.id}
              aria-label={words.line}
              onClick={() => openRun(run)}
            />
          </Tooltip>
        );
      })}
    </fieldset>
  );
}

interface RowProps {
  readonly routine: Routine;
  readonly agent: Agent;
  readonly row: NextRow | null;
  /** Beyond tomorrow a row leads with its day. */
  readonly group: NextGroup | null;
  readonly soonest: boolean;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly now: number;
  readonly runs: readonly RoutineRun[];
}

/** A routine in Next (or paused): its agent, its name and life, its next time and its switch. */
function ScheduleRow({ routine, agent, row, group, soonest, open, onOpen, now, runs }: RowProps) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const state = useAgents();
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState(routine.reason ?? '');
  useEffect(() => setReason(routine.reason ?? ''), [routine.reason]);
  // Its one grey line: how often and how long; the time column says when.
  const line = routineLine(routine, agent.paused, now, language, s, w, row !== null);
  const day =
    row === null || (group !== 'thisWeek' && group !== 'later')
      ? null
      : group === 'thisWeek'
        ? new Intl.DateTimeFormat(language, { weekday: 'long' }).format(row.at)
        : dateOf(row.at, language);
  const setActive = (active: boolean): void => {
    void host.call('agents.setRoutineActive', { id: routine.id, active }).catch(fail);
  };
  const saveReason = (): void => {
    const text = reason.trim();
    if (text === (routine.reason ?? '') || text === '') return;
    void host
      .call('agents.updateRoutine', {
        id: routine.id,
        patch: {
          name: null,
          instruction: null,
          schedule: null,
          timeZone: null,
          target: null,
          reason: text,
        },
      })
      .catch(fail);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    // Space switches it; Enter opens the row (the button's own click).
    if (event.key !== ' ') return;
    event.preventDefault();
    setActive(!routine.active);
  };
  return (
    <li
      className="sc-row"
      data-routine={routine.id}
      data-open={open ? '' : undefined}
      data-active={routine.active ? '' : undefined}
      style={agentPaint(agent.color)}
    >
      <div className="sc-row-line">
        <button
          type="button"
          className="sc-row-hit"
          aria-expanded={open}
          onClick={() => onOpen(!open)}
          onKeyDown={onKeyDown}
        >
          {/* Only what runs wears the working face: this routine waits. */}
          <AgentFace
            agent={agent}
            still
            status={restingOf(state.statuses[agent.id])}
            size={20}
            hint={false}
          />
          <span className="sc-row-text">
            <span className="sc-row-name">{routine.name}</span>
            <span className="sc-row-life">{line}</span>
          </span>
          {row !== null && (
            <span className="sc-row-when">
              {soonest && row.at - now < COUNTDOWN_WITHIN && <Countdown at={row.at} />}
              <span className="sc-row-time">
                {day !== null && <span className="sc-row-day">{day}</span>}
                {clock(row.at, language)}
              </span>
            </span>
          )}
        </button>
        <Switch
          label={w.active(routine.name)}
          checked={routine.active}
          onCheckedChange={setActive}
        />
      </div>
      {open && (
        <div className="sc-row-more">
          <div className="sc-reason">
            <span aria-hidden="true">{w.reason}</span>
            <Input
              size={28}
              value={reason}
              maxLength={300}
              placeholder={w.reasonPlaceholder}
              aria-label={w.reason}
              data-field="reason"
              onChange={(event) => setReason(event.currentTarget.value)}
              onBlur={saveReason}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveReason();
              }}
            />
          </div>
          {runs.length > 0 && <Marks routine={routine} runs={runs} now={now} />}
          <div className="sc-row-actions">
            <Button
              size={28}
              icon="play"
              data-action="run-now"
              disabled={routine.running || agent.paused}
              onClick={() => void host.call('agents.runRoutine', { id: routine.id }).catch(fail)}
            >
              {w.runNow}
            </Button>
            <RoutineEditor
              agent={agent}
              routine={routine}
              open={editing}
              onOpenChange={setEditing}
              side="bottom"
              trigger={
                <Button size={28} icon="pencil" data-action="edit">
                  {w.edit}
                </Button>
              }
            />
            <Button
              size={28}
              icon="arrow-up-right"
              data-action="open"
              onClick={() => openRoutine(routine)}
            >
              {w.open}
            </Button>
            <span className="sc-gap" />
            <Button
              size={28}
              variant="danger"
              icon="trash"
              data-action="delete"
              onClick={() => removeRoutine(routine, w)}
            >
              {w.delete}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/** A run going on now: its routine, since when, and the way to it. */
function NowRun({
  run,
  routine,
  agent,
}: {
  readonly run: RoutineRun;
  readonly routine: Routine | undefined;
  readonly agent: Agent;
}) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const state = useAgents();
  const status = state.statuses[agent.id];
  // What the agent is doing, in the roster's words ("Writing"), and since when.
  const doing = status?.state === 'working' ? activityWords(status, s) : w.entryRunning;
  return (
    <li className="sc-row" data-run={run.id} data-now="" style={agentPaint(agent.color)}>
      <div className="sc-row-line">
        <button type="button" className="sc-row-hit" onClick={() => openRun(run)}>
          <AgentFace agent={agent} status={state.statuses[agent.id]} size={20} hint={false} />
          <span className="sc-row-text">
            <span className="sc-row-name">{routine?.name ?? agent.name}</span>
            <span className="sc-row-life">
              {w.doingSince(doing, clock(run.startedAt ?? run.scheduledFor, language))}
            </span>
          </span>
        </button>
      </div>
    </li>
  );
}

/** One agent's watches that are looking, for Now. */
function AgentWatches({ agent }: { readonly agent: Agent }) {
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const state = useAgents();
  const { list } = useWatches(agent.id);
  return (
    <>
      {list
        .filter((watch) => watch.active)
        .map((watch) => (
          <li
            key={watch.id}
            className="sc-row"
            data-watch={watch.id}
            style={agentPaint(agent.color)}
          >
            <div className="sc-row-line">
              <span className="sc-row-hit" data-still="">
                <AgentFace
                  agent={agent}
                  still
                  status={restingOf(state.statuses[agent.id])}
                  size={20}
                  hint={false}
                />
                <span className="sc-row-text">
                  <span className="sc-row-name">{watch.instruction}</span>
                  <span className="sc-row-life">
                    {watch.lastLookAt === null
                      ? w.looking(watch.everyMinutes)
                      : w.lookedAt(watch.everyMinutes, clock(watch.lastLookAt, language))}
                  </span>
                </span>
              </span>
            </div>
          </li>
        ))}
    </>
  );
}

/** A routine that ran: its marks, newest last, and the way to its last run. */
function BeforeRow({
  routine,
  agent,
  runs,
  now,
}: {
  readonly routine: Routine;
  readonly agent: Agent;
  readonly runs: readonly RoutineRun[];
  readonly now: number;
}) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const state = useAgents();
  const last = runs[0];
  const words = last === undefined ? null : markWords(last, routine.name, now, language, s, w);
  const failed = words?.mark === 'failed' && !routine.running && routine.ended == null;
  return (
    <li
      className="sc-row"
      data-routine={routine.id}
      data-before=""
      data-failed={failed ? '' : undefined}
      style={agentPaint(agent.color)}
    >
      <div className="sc-row-line">
        <span className="sc-row-hit" data-still="">
          <AgentFace
            agent={agent}
            still
            status={restingOf(state.statuses[agent.id])}
            size={20}
            hint={false}
          />
          <span className="sc-row-text">
            <span className="sc-row-name">{routine.name}</span>
            {words !== null && <span className="sc-row-life">{words.line}</span>}
          </span>
        </span>
        {failed && (
          <>
            <span className="sc-wide">
              <Button
                size={24}
                icon="rotate-ccw"
                data-action="run-again"
                disabled={agent.paused}
                onClick={() => void host.call('agents.runRoutine', { id: routine.id }).catch(fail)}
              >
                {w.runAgain}
              </Button>
            </span>
            <span className="sc-narrow">
              <IconButton
                label={w.runAgain}
                icon="rotate-ccw"
                size={24}
                data-action="run-again"
                disabled={agent.paused}
                onClick={() => void host.call('agents.runRoutine', { id: routine.id }).catch(fail)}
              />
            </span>
          </>
        )}
        <Marks routine={routine} runs={runs} now={now} fit />
      </div>
    </li>
  );
}

/**
 * A routine that ended, kept a while: under the Ended heading its name alone, then why (from
 * a capital) and when, each once, and Start again, which asks for a new end in place when its
 * date has passed.
 */
function EndedRow({
  routine,
  agent,
  now,
}: {
  readonly routine: Routine;
  readonly agent: Agent;
  readonly now: number;
}) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const ended = routine.ended ?? null;
  const line =
    ended === null
      ? ''
      : [fromCapital(ended.reason), whenWords(ended.at, now, language, s)]
          .filter((part) => part !== '')
          .join(' · ');
  return (
    <li className="sc-row" data-routine={routine.id} data-ended="" style={agentPaint(agent.color)}>
      <div className="sc-row-line">
        <span className="sc-row-hit" data-still="">
          <AgentFace agent={agent} size={20} hint={false} still />
          <span className="sc-row-text">
            <span className="sc-row-name">{routine.name}</span>
            <span className="sc-row-life">{line}</span>
          </span>
        </span>
        <StartAgain kind="routine" id={routine.id} name={routine.name} variant="outline" />
        <Menu
          side="bottom"
          align="end"
          trigger={<IconButton label={w.more(routine.name)} icon="ellipsis" size={24} />}
        >
          <MenuItem icon="arrow-up-right" onSelect={() => openRoutine(routine)}>
            {w.open}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" tone="danger" onSelect={() => removeRoutine(routine, w)}>
            {w.delete}
          </MenuItem>
        </Menu>
      </div>
    </li>
  );
}

/** What the field read, in one line: what it understood, or what it could not read. */
function readingWords(
  reading: ScheduleReading,
  now: number,
  language: Language,
  s: AgentsStrings,
  w: ScheduleStrings,
): string {
  if (!reading.ok) {
    if (reading.invalid !== null) return w.invalid(reading.invalid);
    if (reading.unread !== null) return w.unread(reading.unread);
    return reading.missing === 'what' ? w.missingWhat : w.missingWhen;
  }
  const when = scheduleWords(reading.schedule, language, s);
  const first = reading.next[0];
  const life = reading.schedule.kind === 'once' ? null : lifeWords(reading.life, language, w);
  // Each moment once: a schedule that names its hour says only the day of the next run.
  const next =
    first === undefined
      ? s.routinePreviewNone
      : hasHour(reading.schedule)
        ? nextDayWords(first, now, language, w)
        : whenWords(first, now, language, s);
  return life === null ? w.understood(when, next) : w.understoodLife(when, life, next);
}

/** The one field: a routine in the person's own words, read back before it is saved. */
function AddField({
  agents,
  chosen,
}: {
  readonly agents: readonly Agent[];
  readonly chosen: Agent | null;
}) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const [text, setText] = useState('');
  const [agentId, setAgentId] = useState<string | null>(chosen?.id ?? null);
  const [reading, setReading] = useState<ScheduleReading | null>(null);
  const [busy, setBusy] = useState(false);
  const agent = agents.find((entry) => entry.id === agentId) ?? chosen ?? agents[0] ?? null;

  useEffect(() => {
    const said = text.trim();
    if (said === '') {
      setReading(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      host.call('agents.readSchedule', { text: said, language }).then(
        (read) => {
          if (live) setReading(read);
        },
        () => undefined,
      );
    }, READ_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text, language]);

  const add = (): void => {
    if (busy || agent === null || reading === null || !reading.ok || text.trim() === '') return;
    setBusy(true);
    const said = text.trim();
    host
      .call('agents.createRoutine', {
        agentId: agent.id,
        name: reading.name,
        instruction: reading.instruction,
        schedule: reading.schedule,
        timeZone: null,
        target: 'main',
        reason: said.slice(0, 300),
        ...(reading.schedule.kind === 'once' ? {} : { life: reading.life }),
      })
      .then(() => {
        toast({ text: w.added(reading.name, agent.name), tone: 'ok' });
        setText('');
        setReading(null);
      }, fail)
      .finally(() => setBusy(false));
  };

  const line = reading === null ? null : readingWords(reading, Date.now(), language, s, w);
  return (
    <form
      className="sc-add"
      data-form="schedule-add"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <div className="sc-add-line">
        <Input
          size={32}
          value={text}
          placeholder={w.addPlaceholder}
          aria-label={w.addLabel}
          data-field="say"
          invalid={reading !== null && !reading.ok}
          onChange={(event) => setText(event.currentTarget.value)}
        />
        {agents.length > 1 && agent !== null && (
          <Select
            size={32}
            label={w.addFor}
            value={agent.id}
            onValueChange={setAgentId}
            options={agents.map((entry) => ({ value: entry.id, label: entry.name }))}
          />
        )}
        <Button
          type="submit"
          size={32}
          variant="primary"
          loading={busy}
          disabled={reading === null || !reading.ok}
          data-action="add"
        >
          {w.addSave}
        </Button>
      </div>
      <p
        className="sc-add-reading"
        role="status"
        data-reading={reading === null ? undefined : reading.ok ? 'ok' : 'unread'}
      >
        {line ?? ' '}
      </p>
    </form>
  );
}

function Part({
  label,
  children,
  part,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly part: string;
}) {
  return (
    <section className="sc-part" aria-label={label} data-part={part}>
      <GroupLabel>{label}</GroupLabel>
      {children}
    </section>
  );
}

const GROUPS: readonly NextGroup[] = ['today', 'tomorrow', 'thisWeek', 'later'];

/** The Schedule screen. */
export default function ScheduleScreen() {
  const w = useStrings(scheduleStrings);
  const state = useAgents();
  const { view, phase, error } = useSchedule();
  const root = useRef<HTMLDivElement>(null);
  const now = useMinute(root);
  const [day, setDay] = useState(() => dayStartOf(Date.now()));
  const [opened, setOpened] = useState<string | null>(null);
  const [adding, setAdding] = useState<{
    agent: Agent;
    start: RoutineStart;
    x: number;
    y: number;
  } | null>(null);
  const parts = useMemo(() => (view === null ? null : partsOf(view, now)), [view, now]);
  // The rest is drawn from the store at once; what is heavier (the ruler's marks, Before,
  // Ended) comes the frame after, in room kept for it, so nothing drawn moves.
  const [full, setFull] = useState(false);
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setFull(true), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);
  const lanes = useMemo(() => {
    const scheduled = new Set(
      (view?.routines ?? []).filter((r) => r.ended == null).map((r) => r.agentId),
    );
    return state.agents.filter((agent) => scheduled.has(agent.id)).length;
  }, [view, state.agents]);
  const agentById = useMemo(
    () => new Map(state.agents.map((agent) => [agent.id, agent])),
    [state.agents],
  );
  const chosen = agentOf(state, state.selectedId);
  const routineById = useMemo(
    () => new Map((view?.routines ?? []).map((routine) => [routine.id, routine])),
    [view],
  );

  // Arrow keys move between the rows; Enter opens one, Space switches it.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('button.sc-row-hit') ?? [])];
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const next = rows[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  const nothing =
    parts !== null && view !== null && view.routines.length === 0 && view.running.length === 0;
  const date = (at: number): string => {
    const d = new Date(at);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const row = (routine: Routine, entry: NextRow | null, group: NextGroup | null) => {
    const agent = agentById.get(routine.agentId);
    if (agent === undefined) return null;
    return (
      <ScheduleRow
        key={routine.id}
        routine={routine}
        agent={agent}
        row={entry}
        group={group}
        soonest={entry !== null && parts?.soonest?.routine.id === routine.id}
        open={opened === routine.id}
        onOpen={(open) => setOpened(open ? routine.id : null)}
        now={now}
        runs={view?.runs[routine.id] ?? []}
      />
    );
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the rows, which are buttons
    <div
      ref={root}
      className="sc-screen"
      data-screen="schedule"
      data-ready={phase === 'ready' ? '' : undefined}
      onKeyDown={onKeyDown}
    >
      <ScrollArea className="sc-scroll" viewportClassName="sc-view" fade>
        <div className="sc-page">
          <header className="sc-head">
            <h1 className="sc-title">{w.schedule}</h1>
            <IconButton label={w.closeSchedule} icon="x" size={28} onClick={closeSchedule} />
          </header>
          <AddField agents={state.agents} chosen={chosen} />
          {phase === 'error' && view === null && <p className="sc-quiet">{error}</p>}
          {nothing && <p className="sc-empty">{w.empty}</p>}
          {view !== null && parts !== null && !nothing && (
            <>
              <WeekStrip view={view} day={day} onDay={setDay} />
              {!full && lanes > 0 && (
                <div
                  className="sc-ruler-wait"
                  style={{ '--lanes': lanes } as CSSProperties}
                  aria-hidden="true"
                />
              )}
              {full && (
                <DayRuler
                  view={view}
                  day={day}
                  now={now}
                  onNew={(agent, minute, anchor) => {
                    const box = anchor.getBoundingClientRect();
                    const share = minute / (24 * 60);
                    setAdding({
                      agent,
                      start: { date: date(day), time: hhmm(minute) },
                      x: box.left + share * box.width,
                      y: box.bottom,
                    });
                  }}
                />
              )}
              <Part label={w.now} part="now">
                <ul className="sc-list">
                  {view.running.map((run) => {
                    const agent = agentById.get(run.agentId);
                    return agent === undefined ? null : (
                      <NowRun
                        key={run.id}
                        run={run}
                        routine={routineById.get(run.routineId)}
                        agent={agent}
                      />
                    );
                  })}
                  {state.agents.map((agent) => (
                    <AgentWatches key={agent.id} agent={agent} />
                  ))}
                </ul>
                {view.running.length === 0 && (
                  <p className="sc-quiet sc-now-quiet">{w.nothingNow}</p>
                )}
              </Part>
              <Part label={w.next} part="next">
                {GROUPS.map((group) =>
                  parts.next[group].length === 0 ? null : (
                    <div key={group} className="sc-group" data-group={group}>
                      <h3 className="sc-group-label">{w[group]}</h3>
                      <ul className="sc-list">
                        {parts.next[group].map((entry) => row(entry.routine, entry, group))}
                      </ul>
                    </div>
                  ),
                )}
                {GROUPS.every((group) => parts.next[group].length === 0) && (
                  <p className="sc-quiet">{w.nothingNext}</p>
                )}
                {parts.paused.length > 0 && (
                  <div className="sc-group" data-group="paused">
                    <h3 className="sc-group-label">{w.paused}</h3>
                    <ul className="sc-list">
                      {parts.paused.map((routine) => row(routine, null, null))}
                    </ul>
                  </div>
                )}
              </Part>
              {full && (
                <Part label={w.before} part="before">
                  {parts.before.length === 0 ? (
                    <p className="sc-quiet">{w.nothingBefore}</p>
                  ) : (
                    <ul className="sc-list">
                      {parts.before.map((routine) => {
                        const agent = agentById.get(routine.agentId);
                        return agent === undefined ? null : (
                          <BeforeRow
                            key={routine.id}
                            routine={routine}
                            agent={agent}
                            runs={view.runs[routine.id] ?? []}
                            now={now}
                          />
                        );
                      })}
                    </ul>
                  )}
                </Part>
              )}
              {full && parts.ended.length > 0 && (
                <Part label={w.ended} part="ended">
                  <ul className="sc-list">
                    {parts.ended.map((routine) => {
                      const agent = agentById.get(routine.agentId);
                      return agent === undefined ? null : (
                        <EndedRow key={routine.id} routine={routine} agent={agent} now={now} />
                      );
                    })}
                  </ul>
                  <p className="sc-quiet">{w.keptFor(ENDED_KEPT_DAYS)}</p>
                </Part>
              )}
            </>
          )}
        </div>
      </ScrollArea>
      {adding !== null && (
        <RoutineEditor
          agent={adding.agent}
          routine={null}
          start={adding.start}
          agents={state.agents}
          open
          side="bottom"
          onOpenChange={(open) => {
            if (!open) setAdding(null);
          }}
          trigger={
            <span
              className="sc-new-anchor"
              style={{ '--x': `${adding.x}px`, '--y': `${adding.y}px` } as CSSProperties}
            />
          }
        />
      )}
    </div>
  );
}
