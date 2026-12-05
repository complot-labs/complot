/**
 * What an agent's computer shows at rest: a quiet landscape in the app's
 * dots, lighter in the morning and darker at night. It is a still picture,
 * drawn again only when its size, the quarter of the hour or the theme change.
 */
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { chiefStrings } from '../chief/strings';
import { quarterHour, skyAt, WALL_INKS, wallDots, wallPaths } from './sky';

/** The distance between two dots, in pixels. */
const PITCH = 10;
/** How often the clock is read again. The picture itself changes four times an hour at most. */
const LOOK_MS = 5 * 60_000;

const PART_WORDS = {
  morning: 'restMorning',
  day: 'restDay',
  evening: 'restEvening',
  night: 'restNight',
} as const;

export function Wallpaper({
  seed,
  color,
  hour,
}: {
  /** Whose computer it is: its hills and its stars are its own. */
  readonly seed: string;
  /** The agent's color, which tints the sky. */
  readonly color: string;
  /** A fixed hour (0 to 24) in place of the clock. */
  readonly hour?: number;
}) {
  const s = useStrings(chiefStrings);
  const box = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState<{ readonly cols: number; readonly rows: number } | null>(null);
  const [clock, setClock] = useState(() => quarterHour(new Date()));

  useEffect(() => {
    if (hour !== undefined) return;
    setClock(quarterHour(new Date()));
    const timer = setInterval(() => setClock(quarterHour(new Date())), LOOK_MS);
    return () => clearInterval(timer);
  }, [hour]);

  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const measure = (): void => {
      const cols = Math.ceil(element.clientWidth / PITCH);
      const rows = Math.ceil(element.clientHeight / PITCH);
      setGrid((before) =>
        before !== null && before.cols === cols && before.rows === rows ? before : { cols, rows },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const sky = useMemo(() => skyAt(hour ?? clock), [hour, clock]);
  const paths = useMemo(
    () => (grid === null ? null : wallPaths(wallDots(grid.cols, grid.rows, sky, seed))),
    [grid, sky, seed],
  );

  return (
    <div
      ref={box}
      className="ag-wall"
      role="img"
      aria-label={s[PART_WORDS[sky.part]]}
      data-part={sky.part}
      data-body={sky.body.kind}
      style={
        {
          '--ag-color': color,
          '--wall-day': sky.day.toFixed(3),
          '--wall-warm': sky.warm.toFixed(3),
        } as CSSProperties
      }
    >
      {grid !== null && paths !== null && (
        <svg
          width={grid.cols * PITCH}
          height={grid.rows * PITCH}
          viewBox={`0 0 ${grid.cols} ${grid.rows}`}
          aria-hidden="true"
        >
          {WALL_INKS.map((ink) => (
            <path key={ink} className={`ag-wall-${ink}`} d={paths[ink]} />
          ))}
        </svg>
      )}
    </div>
  );
}
