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
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Agent, Routine, ScheduleView, Weekday } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { toast } from '../../../ui/Toast';
import { Tooltip } from '../../../ui/Tooltip';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { agentPaint } from '../colors';
import { clockOf, scheduleWords, weekdayName } from '../format';
import { useAgents } from '../store';
import { agentsStrings } from '../strings';
import { atTime, dayStartOf, dragOf, hhmm, minuteOfDay, weekOf } from './model';
import { type ScheduleStrings, scheduleStrings } from './strings';
import { localZone } from './words';

const DAY_MINUTES = 24 * 60;
/** Where a drag lands: a quarter of an hour. */
const SNAP = 15;
/** More times than this in a day draw as one band from the first to the last. */
const MARKS_MOST = 24;
const HOURS_LABELED = [0, 3, 6, 9, 12, 15, 18, 21];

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

/** Moves a routine to another time of day; the toast offers it back. */
export function moveRoutine(
  routine: Routine,
  minute: number,
  w: ScheduleStrings,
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
        text: w.moved(routine.name, clockOf(hhmm(minute), language)),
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

/** Seven days from today, each with how many times something runs on it. */
export function WeekStrip({ view, day, onDay }: WeekProps) {
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const days = weekOf(view.now);
  const counts = new Map(
    view.days.map((entry) => [
      dayStartOf(entry.start),
      entry.slots.reduce((sum, slot) => sum + slot.count, 0),
    ]),
  );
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
        const count = counts.get(start) ?? 0;
        return (
          <button
            key={start}
            type="button"
            className="sc-day"
            aria-pressed={start === day}
            tabIndex={start === day ? 0 : -1}
            data-day={index}
            onClick={() => onDay(start)}
          >
            <span className="sc-day-name">
              {index === 0 ? w.today : weekdayName(date.getDay() as Weekday, language, 'short')}
            </span>
            <span className="sc-day-date">{date.getDate()}</span>
            <span className="sc-day-count">{count > 0 ? count : ''}</span>
          </button>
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
  readonly marks: readonly {
    readonly routine: Routine;
    readonly minutes: readonly number[];
    readonly count: number;
  }[];
}

/** The picked day, one lane per agent with something scheduled. */
export function DayRuler({ view, day, now, onNew }: RulerProps) {
  const s = useStrings(agentsStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const state = useAgents();
  const [hover, setHover] = useState<{ lane: string; minute: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const zone = localZone();
  const tracks = useRef(new Map<string, HTMLElement>());

  const lanes = useMemo<Lane[]>(() => {
    const byId = new Map(view.routines.map((routine) => [routine.id, routine]));
    const slots = view.days.find((entry) => dayStartOf(entry.start) === day)?.slots ?? [];
    const scheduled = new Set(
      view.routines.filter((routine) => routine.ended == null).map((routine) => routine.agentId),
    );
    return state.agents
      .filter((agent) => scheduled.has(agent.id))
      .map((agent) => ({
        agent,
        marks: slots.flatMap((slot) => {
          const routine = byId.get(slot.routineId);
          if (routine === undefined || routine.agentId !== agent.id) return [];
          return [{ routine, minutes: slot.times.map(minuteOfDay), count: slot.count }];
        }),
      }));
  }, [view, day, state.agents]);

  if (lanes.length === 0) return null;
  const today = day === dayStartOf(now);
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
  const endDrag = (event: PointerEvent<HTMLButtonElement>, routine: Routine) => {
    if (drag === null || drag.pointer !== event.pointerId) return;
    setDrag(null);
    if (drag.to !== drag.from) moveRoutine(routine, drag.to, w, language);
  };
  const markKeys = (event: KeyboardEvent<HTMLButtonElement>, routine: Routine, minute: number) => {
    if (event.key === 'Escape' && drag !== null) {
      setDrag(null);
      return;
    }
    if (!event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    // Shift and an arrow move a mark by a quarter of an hour, as a drag would.
    event.preventDefault();
    if (whyNot(routine) !== null) return;
    const to = minute + (event.key === 'ArrowRight' ? SNAP : -SNAP);
    if (to < 0 || to >= DAY_MINUTES) return;
    moveRoutine(routine, to, w, language);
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

  return (
    <section className="sc-ruler" aria-label={w.dayOf(label)} data-dragging={drag ? '' : undefined}>
      <div className="sc-ruler-hours" aria-hidden="true">
        {HOURS_LABELED.map((hour) => (
          <span key={hour} className="sc-ruler-hour" style={at(hour * 60)}>
            {hourWords(hour, language)}
          </span>
        ))}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the marks, which are buttons */}
      <div className="sc-ruler-lanes" onKeyDown={laneKeys}>
        {lanes.map(({ agent, marks }) => (
          <div
            key={agent.id}
            className="sc-lane"
            data-lane={agent.id}
            style={agentPaint(agent.color)}
          >
            <AgentFace agent={agent} status={state.statuses[agent.id]} size={16} hint={false} />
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
              {today && <span className="sc-now" style={at(minuteOfDay(now))} aria-hidden="true" />}
              {hover?.lane === agent.id && drag === null && (
                <span className="sc-hover" style={at(hover.minute)} aria-hidden="true">
                  <span className="sc-hover-time">
                    {w.rulerAt(clockOf(hhmm(hover.minute), language))}
                  </span>
                </span>
              )}
              {marks.map(({ routine, minutes, count }) => {
                const why = whyNot(routine);
                const words = scheduleWords(routine.schedule, language, s);
                const first = minutes[0] ?? 0;
                const last = minutes[minutes.length - 1] ?? first;
                // A window or a dense cycle: one band from its first time to its last.
                const windowed =
                  routine.schedule.kind === 'interval' && routine.schedule.from !== null;
                if (windowed || count > MARKS_MOST) {
                  return (
                    <Tooltip
                      key={routine.id}
                      label={`${routine.name} · ${words} · ${w.times(count)}${why ? ` · ${why}` : ''}`}
                      side="top"
                    >
                      <span
                        className="sc-band"
                        data-routine={routine.id}
                        style={
                          {
                            '--at': first / DAY_MINUTES,
                            '--to': (last - first) / DAY_MINUTES,
                          } as CSSProperties
                        }
                        role="img"
                        aria-label={`${routine.name}: ${words}`}
                      />
                    </Tooltip>
                  );
                }
                return minutes.map((minute) => {
                  const moving = drag?.routineId === routine.id && drag.from === minute;
                  const shown = moving ? drag.to : minute;
                  const time = clockOf(hhmm(shown), language);
                  return (
                    <Tooltip
                      key={`${routine.id}-${minute}`}
                      label={
                        why === null
                          ? `${routine.name} · ${time} · ${w.rulerHint}`
                          : `${routine.name} · ${time} · ${why}`
                      }
                      side="top"
                      disabled={drag !== null}
                    >
                      <button
                        type="button"
                        className="sc-ruler-mark"
                        data-routine={routine.id}
                        data-drag={why === null ? 'yes' : 'no'}
                        data-moving={moving ? '' : undefined}
                        aria-label={`${routine.name}, ${time}${why === null ? '' : `, ${why}`}`}
                        style={at(shown)}
                        onPointerDown={(event) => startDrag(event, routine, minute)}
                        onPointerMove={(event) => moveDrag(event, agent.id)}
                        onPointerUp={(event) => endDrag(event, routine)}
                        onPointerCancel={() => setDrag(null)}
                        onKeyDown={(event) => markKeys(event, routine, minute)}
                      >
                        {moving && <span className="sc-mark-time">{time}</span>}
                      </button>
                    </Tooltip>
                  );
                });
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
