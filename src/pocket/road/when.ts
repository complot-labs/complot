import { clockTime, type Language } from '../../shared/i18n';
import type { PocketStrings } from '../strings';

const DAY = 86_400_000;
const dayOf = (at: number): number => new Date(at).setHours(0, 0, 0, 0);

/** "Today at 2:02 pm", "Tuesday at 9:15 am", "December 3 at 9:15 am". */
export function whenSeen(at: number, now: number, language: Language, s: PocketStrings): string {
  const clock = clockTime(at, language);
  const days = Math.round((dayOf(now) - dayOf(at)) / DAY);
  if (days <= 0) return s.todayAt(clock);
  if (days === 1) return s.yesterdayAt(clock);
  const day = new Intl.DateTimeFormat(
    language,
    days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'long' },
  ).format(at);
  return s.dayAt(day, clock);
}
