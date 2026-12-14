import type { ScheduleView, Weekday } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { Tooltip } from '../../../ui/Tooltip';
import { WorkingIndicator } from '../../motif/indicator/WorkingIndicator';
import { shell } from '../../shell';
import { clock, weekdayName } from '../format';
import { dayStartOf } from './model';
import { openSchedule, useSchedule, useScheduleOpen } from './store';
import { scheduleStrings } from './strings';
import './entry.css';

/** The soonest time due across every agent, from now. */
export function soonestOf(view: ScheduleView | null, now: number): number | null {
  if (view === null) return null;
  for (const day of view.days) {
    let best: number | null = null;
    for (const slot of day.slots) {
      const at = slot.times.find((time) => time >= now);
      if (at !== undefined && (best === null || at < best)) best = at;
    }
    if (best !== null) return best;
  }
  return null;
}

/** "2:45 pm" today; "Tuesday 9:00 am" on another day of the week, the day whole ("mar" reads as the sea). */
export function dueWords(at: number, now: number, language: Language): string {
  if (dayStartOf(at) === dayStartOf(now)) return clock(at, language);
  const day = weekdayName(new Date(at).getDay() as Weekday, language, 'long');
  return `${day} ${clock(at, language)}`;
}

/**
 * The Schedule's one entry in the Agents sidebar, at its foot above Settings: the roster above
 * it keeps its place. Its second ink always says what is due next (with the working mark while
 * something runs); its shortcut is in its tooltip, not on the row.
 */
export function ScheduleEntry() {
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const { view } = useSchedule();
  const open = useScheduleOpen();
  const now = Date.now();
  const running = (view?.running.length ?? 0) > 0;
  const next = soonestOf(view, now);
  return (
    <div className="ag-schedule-entry">
      <div
        className="ui-row"
        data-size="28"
        data-interactive=""
        data-selected={open ? '' : undefined}
      >
        <Tooltip label={w.openSchedule} shortcut="agents.schedule" side="right">
          <button
            type="button"
            className="ui-row-hit"
            data-action="open-schedule"
            aria-current={open ? 'page' : undefined}
            onClick={() => {
              openSchedule();
              shell.closeSidebarSheet();
            }}
          >
            <span className="ui-row-lead">
              <Icon name="calendar-clock" />
            </span>
            <span className="ui-row-title">{w.schedule}</span>
          </button>
        </Tooltip>
        <span className="ui-row-trail" data-entry-state={running ? 'running' : 'next'}>
          {running && <WorkingIndicator size={12} label={w.entryRunning} />}
          {next !== null && (
            <span className="ag-schedule-entry-next">{dueWords(next, now, language)}</span>
          )}
        </span>
      </div>
    </div>
  );
}
