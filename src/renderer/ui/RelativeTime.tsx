import { useSyncExternalStore } from 'react';
import { clockTime, type Language } from '../../shared/i18n';
import { useLanguage, useStrings } from '../lib/i18n';
import { onWindowVisibility } from '../lib/visibility';
import { cx } from './cx';
import { type RelativeParts, relativeParts } from './relative-time';
import { uiStrings } from './strings';
import { Tooltip } from './Tooltip';

/**
 * One clock for every relative time on screen. It ticks once a minute, only
 * while something listens and the window is visible, and catches up at once
 * when the window comes back.
 */
const TICK = 60_000;
const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
let stopVisibility: (() => void) | undefined;

function tick(): void {
  now = Date.now();
  for (const listener of [...listeners]) listener();
}

function run(visible: boolean): void {
  if (visible && timer === undefined) {
    tick();
    timer = setInterval(tick, TICK);
  } else if (!visible && timer !== undefined) {
    clearInterval(timer);
    timer = undefined;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    run(document.documentElement.dataset.window !== 'hidden');
    stopVisibility = onWindowVisibility((visibility) => run(visibility === 'visible'));
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      run(false);
      stopVisibility?.();
      stopVisibility = undefined;
    }
  };
}

const formats = new Map<Language, Intl.DateTimeFormat>();

/** The whole moment: the day, then the clock as it is written everywhere ("Dec 6, 2026, 3:45 pm"). */
function exact(date: Date, language: Language): string {
  let format = formats.get(language);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
    formats.set(language, format);
  }
  return `${format.format(date)}, ${clockTime(date, language)}`;
}

export interface RelativeTimeProps {
  /** The moment: a Date, or milliseconds since the epoch. */
  readonly date: Date | number;
  readonly className?: string;
  /** False: its tip is not made yet (a line of many nobody came to, `asked.ts`). */
  readonly tip?: boolean;
}

/** "2m", "3h", "4d": live, tabular, with the exact time in the tooltip. */
export function RelativeTime({ date, className, tip = true }: RelativeTimeProps) {
  const s = useStrings(uiStrings);
  const language = useLanguage();
  const current = useSyncExternalStore(subscribe, () => now);
  const then = typeof date === 'number' ? date : date.getTime();
  const parts: RelativeParts = relativeParts(then, Math.max(current, then));
  const text =
    parts.unit === 'now'
      ? s.timeNow
      : parts.unit === 'minutes'
        ? s.timeMinutes(parts.n)
        : parts.unit === 'hours'
          ? s.timeHours(parts.n)
          : parts.unit === 'days'
            ? s.timeDays(parts.n)
            : parts.unit === 'weeks'
              ? s.timeWeeks(parts.n)
              : parts.unit === 'months'
                ? s.timeMonths(parts.n)
                : s.timeYears(parts.n);
  const time = (
    <time dateTime={new Date(then).toISOString()} className={cx('ui-time', className)}>
      {text}
    </time>
  );
  return tip ? <Tooltip label={exact(new Date(then), language)}>{time}</Tooltip> : time;
}
