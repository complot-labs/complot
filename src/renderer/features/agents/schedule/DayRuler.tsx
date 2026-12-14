/**
 * The week strip and the day ruler: seven days to pick from, and the picked day as one lane per
 * agent with a mark at each time something runs. Hovering says the time; a click on an empty
 * time starts a routine there; a routine that runs at one time of day is dragged to another,
 * with Undo in the toast. A cycle or a custom schedule does not drag, and says why.
 */
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Agent, Routine, RoutineRun, ScheduleView, Weekday } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { toast } from '../../../ui/Toast';
import { Tooltip } from '../../../ui/Tooltip';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { clockOf, scheduleWords, weekdayName } from '../format';
import { selectAgent, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { openAt } from '../team';
import {
  atTime,
  clusterMarks,
  dayStartOf,
  dragOf,
  hhmm,
  hoursLabeled,
  minuteOfDay,
  type RulerItem,
  type RulerMark,
  rulerItems,
  weekOf,
} from './model';
import { closeSchedule } from './store';
import { type ScheduleStrings, scheduleStrings } from './strings';
import { fromCapital, localZone, markWords } from './words';

const DAY_MINUTES = 24 * 60;
/** Where a drag lands: a quarter of an hour. */
const SNAP = 15;
/** More times than this in a day draw as one band from the first to the last. */
const MARKS_MOST = 24;

const at = (minute: number): CSSProperties => ({ '--at': minute / DAY_MINUTES }) as CSSProperties;

/** "3 am", "15": an hour on the ruler, as the app writes times. */
function hourWords(hour: number, language: Language): string {
  return clockOf(hhmm(hour * 60), language).replace(':00', '');
}

/** The minute of the day under the pointer on a track, snapped to a quarter of an hour. */
function minuteAt(track: HTMLElement, clientX: number): number {
  const box = track.getBoundingClientRect();
  const share = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
  return Math.min(DAY_MINUTES - SNAP, Math.round((share * DAY_MINUTES) / SNAP) * SNAP);
}

/** Opens the conversation at a run that already happened. */
function openRunOf(run: RoutineRun): void {
  closeSchedule();
  if (run.threadId === null) selectAgent(run.agentId);
  else openAt(run.agentId, run.threadId, null, run.turnId);
}

/** A schedule after a name and a dot: "Budget check · every day at 4:30 pm". */
const afterDot = (text: string): string => text.charAt(0).toLocaleLowerCase() + text.slice(1);

/**
 * Moves a routine to another time of day; the toast names it and says its new schedule in
 * words (a mark dragged on one day moves every day it runs), with Undo beside it.
 */
export function moveRoutine(
  routine: Routine,
  minute: number,
  w: ScheduleStrings,
  s: AgentsStrings,
  language: Language,
): void {
  const before = routine.schedule;
  const after = atTime(before, hhmm(minute));
  const patch = (schedule: typeof before) =>
    host.call('agents.updateRoutine', {
      id: routine.id,
      patch: { name: null, instruction: null, schedule, timeZone: null, target: null },
    });
  patch(after).then(
    () =>
      toast({
        id: `moved-${routine.id}`,
        text: w.moved(routine.name, afterDot(scheduleWords(after, language, s))),
        action: { label: w.undo, run: () => void patch(before).catch(fail) },
      }),
    fail,
  );
}

interface WeekProps {
  readonly view: ScheduleView;
  readonly day: number;
  readonly onDay: (day: number) => void;
}

/**
 * Seven days from today. A day with nothing is dimmed; a day that holds what other days do not
 * (a one-time item, a routine's last day) carries one small mark, and its hover names it.
 */
export function WeekStrip({ view, day, onDay }: WeekProps) {
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const days = weekOf(view.now);
  const byId = new Map(view.routines.map((routine) => [routine.id, routine]));
  const busy = new Set<number>();
  const special = new Map<number, string[]>();
  for (const entry of view.days) {
    const start = dayStartOf(entry.start);
    if (entry.slots.length > 0) busy.add(start);
    for (const slot of entry.slots) {
      const routine = byId.get(slot.routineId);
      if (routine === undefined) continue;
      const life = routine.life ?? null;
      const said =
        routine.schedule.kind === 'once'
          ? w.dayOnce(routine.name)
          : life?.kind === 'until' && dayStartOf(endOfLife(life.at)) === start
            ? w.dayLast(routine.name)
            : null;
      if (said !== null) special.set(start, [...(special.get(start) ?? []), said]);
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const index = days.indexOf(day);
    const next = days[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (next === undefined) return;
    event.preventDefault();
    onDay(next);
    const buttons = event.currentTarget.querySelectorAll<HTMLElement>('.sc-day');
    buttons[days.indexOf(next)]?.focus();
  };
  return (
    <fieldset className="sc-week" aria-label={w.week} onKeyDown={onKeyDown}>
      {days.map((start, index) => {
        const date = new Date(start);
        const marked = special.get(start) ?? null;
        const button = (
          <button
            key={start}
            type="button"
            className="sc-day"
            aria-pressed={start === day}
            aria-description={marked === null ? undefined : marked.join(', ')}
            tabIndex={start === day ? 0 : -1}
            data-day={index}
            data-empty={busy.has(start) ? undefined : ''}
            onClick={() => onDay(start)}
          >
            <span className="sc-day-name">
              {/* A label starts with a capital in both languages ("Martes", "Tuesday"). */}
              {index === 0
                ? w.stripToday
                : fromCapital(weekdayName(date.getDay() as Weekday, language, 'long'))}
            </span>
            <span className="sc-day-date">{date.getDate()}</span>
            <span className="sc-day-mark" data-marked={marked === null ? undefined : ''} />
          </button>
        );
        return marked === null ? (
          button
        ) : (
          <Tooltip key={start} label={marked.join(' · ')} side="bottom">
            {button}
          </Tooltip>
        );
      })}
    </fieldset>
  );
}

interface Drag {
  readonly routineId: string;
  readonly from: number;
  readonly to: number;
  readonly pointer: number;
}

interface RulerProps {
  readonly view: ScheduleView;
  readonly day: number;
  readonly now: number;
  /** A click on an empty time of an agent's lane. */
  readonly onNew: (agent: Agent, minute: number, anchor: HTMLElement) => void;
}

interface Lane {
  readonly agent: Agent;
  /** Single times and clusters, from the day's first moment to its last. */
  readonly marks: readonly RulerMark[];
  /** A window or a dense cycle: one band from its true start to its true end. */
  readonly bands: readonly {
    readonly routine: Routine;
    readonly from: number;
    readonly to: number;
    readonly count: number;
  }[];
}

/** Where a band starts and ends: a window's own hours, or a dense cycle's first and last time. */
function bandOf(routine: Routine, minutes: readonly number[], count: number, zone: string) {
  const schedule = routine.schedule;
  if (
    schedule.kind === 'interval' &&
    schedule.from !== null &&
    schedule.to !== null &&
    routine.timeZone === zone
  ) {
    const [fh = 0, fm = 0] = schedule.from.split(':').map(Number);
    const [th = 0, tm = 0] = schedule.to.split(':').map(Number);
    return { from: fh * 60 + fm, to: th * 60 + tm };
  }
  const first = minutes[0] ?? 0;
  // Capped: it runs on past the last time listed, to the day's end.
  const last = count > minutes.length ? DAY_MINUTES : (minutes[minutes.length - 1] ?? first);
  return { from: first, to: last };
}

/** The local instant an `until` life ends: its day's end, or its own time. */
function endOfLife(at: string): number {
  const [date = '', time] = at.split('T');
  const [year = 1970, month = 1, dayOf = 1] = date.split('-').map(Number);
  const [hours = 23, minutes = 59] = (time ?? '23:59').split(':').map(Number);
  return new Date(year, month - 1, dayOf, hours, minutes).getTime();
}

/** A mark's own width on the ruler: closer than this, two marks become one. */
const MARK_PX = 24;

/** The picked day, one lane per agent with something scheduled. */
export function DayRuler({ view, day, now, onNew }: RulerProps) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const state = useAgents();
  const [hover, setHover] = useState<{ lane: string; minute: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [width, setWidth] = useState(0);
  const zone = localZone();
  const tracks = useRef(new Map<string, HTMLElement>());
  const hoursRow = useRef<HTMLDivElement>(null);

  // The ruler's width decides how close two marks may sit and how many hours are labeled.
  // Read before the first paint, so the marks are laid out once.
  useLayoutEffect(() => {
    const element = hoursRow.current;
    if (element === null) return;
    setWidth(Math.round(element.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? 0);
      setWidth((current) => (current === next ? current : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const gap = width === 0 ? 0 : (MARK_PX / width) * DAY_MINUTES;

  const lanes = useMemo<Lane[]>(() => {
    const byId = new Map(view.routines.map((routine) => [routine.id, routine]));
    const slots = view.days.find((entry) => dayStartOf(entry.start) === day)?.slots ?? [];
    const scheduled = new Set(
      view.routines.filter((routine) => routine.ended == null).map((routine) => routine.agentId),
    );
    return state.agents
      .filter((agent) => scheduled.has(agent.id))
      .map((agent) => {
        const items: RulerItem[] = [];
        const bands: Lane['bands'][number][] = [];
        for (const slot of slots) {
          const routine = byId.get(slot.routineId);
          if (routine === undefined || routine.agentId !== agent.id) continue;
          const windowed = routine.schedule.kind === 'interval' && routine.schedule.from !== null;
          if (windowed || slot.count > MARKS_MOST) {
            const minutes = slot.times.map(minuteOfDay);
            bands.push({
              routine,
              ...bandOf(routine, minutes, slot.count, zone),
              count: slot.count,
            });
            continue;
          }
          items.push(...rulerItems(routine, slot.times, view.runs[routine.id] ?? [], now));
        }
        return { agent, marks: clusterMarks(items, gap), bands };
      });
  }, [view, day, now, gap, zone, state.agents]);

  if (lanes.length === 0) return null;
  const today = day === dayStartOf(now);
  const nowMinute = minuteOfDay(now);
  const label = new Intl.DateTimeFormat(language, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(day);

  const whyNot = (routine: Routine): string | null => {
    const why = dragOf(routine.schedule, routine.timeZone, zone);
    if (why === null) return null;
    return why === 'interval'
      ? w.cantDragInterval
      : why === 'cron'
        ? w.cantDragCron
        : w.cantDragZone;
  };

  const startDrag = (event: PointerEvent<HTMLButtonElement>, routine: Routine, minute: number) => {
    if (event.button !== 0 || whyNot(routine) !== null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ routineId: routine.id, from: minute, to: minute, pointer: event.pointerId });
  };
  const moveDrag = (event: PointerEvent<HTMLButtonElement>, laneId: string) => {
    if (drag === null || drag.pointer !== event.pointerId) return;
    const track = tracks.current.get(laneId);
    if (track === undefined) return;
    const to = minuteAt(track, event.clientX);
    if (to !== drag.to) setDrag({ ...drag, to });
  };
  const endDrag = (event: PointerEvent<HTMLButtonElement>, item: RulerItem) => {
    if (drag === null || drag.pointer !== event.pointerId) return;
    setDrag(null);
    if (drag.to !== drag.from) moveRoutine(item.routine, drag.to, w, s, language);
    else if (item.run !== null) openRunOf(item.run);
  };
  const markKeys = (event: KeyboardEvent<HTMLButtonElement>, item: RulerItem) => {
    if (event.key === 'Escape' && drag !== null) {
      setDrag(null);
      return;
    }
    if (event.key === 'Enter' && item.run !== null) {
      openRunOf(item.run);
      return;
    }
    if (!event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    // Shift and an arrow move a mark by a quarter of an hour, as a drag would.
    event.preventDefault();
    if (item.past || whyNot(item.routine) !== null) return;
    const to = item.minute + (event.key === 'ArrowRight' ? SNAP : -SNAP);
    if (to < 0 || to >= DAY_MINUTES) return;
    moveRoutine(item.routine, to, w, s, language);
  };
  const laneKeys = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    const marks = [...event.currentTarget.querySelectorAll<HTMLElement>('.sc-ruler-mark')];
    const index = marks.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const next = marks[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  /** What one time says on hover: its routine, its time, and what it did or how it moves. */
  const itemWords = (item: RulerItem, minute: number): string => {
    const time = clockOf(hhmm(minute), language);
    if (item.past) {
      const said =
        item.run === null ? null : markWords(item.run, item.routine.name, now, language, s, w);
      return `${item.routine.name} · ${said?.line ?? time}`;
    }
    const why = whyNot(item.routine);
    return `${item.routine.name} · ${time} · ${why ?? w.rulerHint}`;
  };

  return (
    <section className="sc-ruler" aria-label={w.dayOf(label)} data-dragging={drag ? '' : undefined}>
      <div ref={hoursRow} className="sc-ruler-hours" aria-hidden="true">
        {hoursLabeled(width).map((hour) => (
          <span key={hour} className="sc-ruler-hour" style={at(hour * 60)}>
            {hourWords(hour, language)}
          </span>
        ))}
        {/* The time under the pointer, above every lane: it covers none of them. */}
        {hover !== null && drag === null && (
          <span className="sc-hover-time" style={at(hover.minute)}>
            {w.rulerAt(clockOf(hhmm(hover.minute), language))}
          </span>
        )}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the marks, which are buttons */}
      <div className="sc-ruler-lanes" onKeyDown={laneKeys}>
        {lanes.map(({ agent, marks, bands }) => (
          <div key={agent.id} className="sc-lane" data-lane={agent.id}>
            <AgentFace agent={agent} size={16} hint={false} still />
            {/* biome-ignore lint/a11y/noStaticElementInteractions: a click on an empty time is a shortcut to the form, which "New routine" also opens */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: the form opens from the keyboard through "New routine" */}
            <div
              className="sc-track"
              ref={(element) => {
                if (element === null) tracks.current.delete(agent.id);
                else tracks.current.set(agent.id, element);
              }}
              onPointerMove={(event) => {
                if (drag !== null) return;
                const minute = minuteAt(event.currentTarget, event.clientX);
                if (hover?.lane !== agent.id || hover.minute !== minute)
                  setHover({ lane: agent.id, minute });
              }}
              onPointerLeave={() => setHover(null)}
              onClick={(event) => {
                if (event.target !== event.currentTarget) return;
                onNew(agent, minuteAt(event.currentTarget, event.clientX), event.currentTarget);
              }}
              data-track=""
            >
              {today && <span className="sc-now" style={at(nowMinute)} aria-hidden="true" />}
              {hover?.lane === agent.id && drag === null && (
                <span className="sc-hover" style={at(hover.minute)} aria-hidden="true" />
              )}
              {bands.map(({ routine, from, to }) => {
                const words = scheduleWords(routine.schedule, language, s);
                const why = whyNot(routine);
                const past = today
                  ? Math.min(1, Math.max(0, (nowMinute - from) / Math.max(1, to - from)))
                  : day < dayStartOf(now)
                    ? 1
                    : 0;
                return (
                  <Tooltip
                    key={routine.id}
                    label={`${routine.name} · ${words}${why ? ` · ${why}` : ''}`}
                    side="top"
                  >
                    <span
                      className="sc-band"
                      data-routine={routine.id}
                      style={
                        {
                          '--at': from / DAY_MINUTES,
                          '--to': (to - from) / DAY_MINUTES,
                          '--past': past,
                        } as CSSProperties
                      }
                      role="img"
                      aria-label={`${routine.name}: ${words}`}
                    />
                  </Tooltip>
                );
              })}
              {marks.map((mark) => {
                if (mark.items.length > 1) {
                  const list = mark.items
                    .map((item) => `${item.routine.name} ${clockOf(hhmm(item.minute), language)}`)
                    .join(' · ');
                  const past = mark.items.every((item) => item.past);
                  return (
                    <Tooltip key={mark.key} label={list} side="top">
                      <button
                        type="button"
                        className="sc-ruler-mark"
                        data-cluster=""
                        data-past={past ? '' : undefined}
                        aria-label={w.clusterOf(mark.items.length, list)}
                        style={at(mark.minute)}
                      >
                        <span className="sc-cluster-count">{mark.items.length}</span>
                      </button>
                    </Tooltip>
                  );
                }
                const item = mark.items[0] as RulerItem;
                const moving = drag?.routineId === item.routine.id && drag.from === item.minute;
                const shown = moving ? drag.to : item.minute;
                const draggable = !item.past && whyNot(item.routine) === null;
                const words = itemWords(item, shown);
                return (
                  <Tooltip key={mark.key} label={words} side="top" disabled={drag !== null}>
                    <button
                      type="button"
                      className="sc-ruler-mark"
                      data-routine={item.routine.id}
                      data-drag={draggable ? 'yes' : 'no'}
                      data-past={item.past ? '' : undefined}
                      data-mark={item.mark ?? undefined}
                      data-moving={moving ? '' : undefined}
                      aria-label={words}
                      style={at(shown)}
                      onPointerDown={(event) => {
                        if (draggable) startDrag(event, item.routine, item.minute);
                      }}
                      onPointerMove={(event) => moveDrag(event, agent.id)}
                      onPointerUp={(event) => endDrag(event, item)}
                      onPointerCancel={() => setDrag(null)}
                      onClick={() => {
                        if (!draggable && item.run !== null) openRunOf(item.run);
                      }}
                      onKeyDown={(event) => markKeys(event, item)}
                    >
                      {moving && (
                        <span className="sc-mark-time">{clockOf(hhmm(shown), language)}</span>
                      )}
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
