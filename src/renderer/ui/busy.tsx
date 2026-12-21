/**
 * A control that starts something slow answers the press at once and stays busy until it is
 * done: its glyph turns (a glyph that is a turning arrow) or gives way to the spinner, and
 * presses meanwhile are held. A press that ends at once still shows one whole turn, so it is
 * seen. The busy state comes from the control's owner (`busy`), from the promise its press
 * returned, or from both.
 */
import { useEffect, useRef, useState } from 'react';
import { stepWhileSeen } from '../lib/pacer';
import { MOTION } from '../styles/motion';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';

/** Glyphs that are a turning arrow: busy, they turn the way they point. */
const TURNING: Readonly<Partial<Record<IconName, 1 | -1>>> = {
  refresh: 1,
  'rotate-cw': 1,
  'rotate-ccw': -1,
};

/** Steps of one turn: a turn lasts `MOTION.busyMin`. */
const STEPS = 16;

/** `busy`, held until at least `MOTION.busyMin` has passed since it began. */
export function useHeldBusy(busy: boolean): boolean {
  const [held, setHeld] = useState(busy);
  const since = useRef<number | null>(busy ? Date.now() : null);
  useEffect(() => {
    if (busy) {
      since.current ??= Date.now();
      setHeld(true);
      return;
    }
    if (since.current === null) return;
    const release = (): void => {
      since.current = null;
      setHeld(false);
    };
    const left = since.current + MOTION.busyMin - Date.now();
    if (left <= 0) {
      release();
      return;
    }
    const timer = window.setTimeout(release, left);
    return () => window.clearTimeout(timer);
  }, [busy]);
  return busy || held;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * A press that may take time: the control is busy while `busy` is true or while the promise the
 * press returned is unsettled, and at least one turn. A press while busy does nothing.
 */
export function useBusyPress<E>(
  onPress: ((event: E) => unknown) | undefined,
  busy = false,
): { readonly busy: boolean; readonly press: ((event: E) => void) | undefined } {
  const [running, setRunning] = useState(false);
  // A second press in the same moment, before the busy state is drawn, is held too.
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const shown = useHeldBusy(busy || running);
  const press =
    onPress === undefined
      ? undefined
      : (event: E): void => {
          if (shown || pending.current) return;
          const result = onPress(event);
          if (!isThenable(result)) return;
          pending.current = true;
          setRunning(true);
          const done = (): void => {
            pending.current = false;
            if (alive.current) setRunning(false);
          };
          result.then(done, done);
        };
  return { busy: shown, press };
}

/** A glyph at rest, or busy: a turning arrow turns, any other gives way to the spinner. */
export function BusyGlyph({
  name,
  size,
  busy,
  filled = false,
}: {
  readonly name: IconName;
  readonly size: number;
  readonly busy: boolean;
  /** The filled form, for a toggle that is on. */
  readonly filled?: boolean;
}) {
  if (!busy) return <Icon name={name} size={size} filled={filled} />;
  const way = TURNING[name];
  return way === undefined ? (
    <Spinner size={size} />
  ) : (
    <Turning name={name} size={size} way={way} />
  );
}

/** A turning arrow, on the window's one pace: it holds still off screen and under reduced motion. */
function Turning({
  name,
  size,
  way,
}: {
  readonly name: IconName;
  readonly size: number;
  readonly way: 1 | -1;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    // The pace counts from its own start: the turn counts from the press, from where it rests.
    let first: number | null = null;
    return stepWhileSeen(element, MOTION.busyMin / STEPS, (frame) => {
      if (frame === 0) {
        element.style.rotate = '';
        return;
      }
      first ??= frame;
      element.style.rotate = `${way * ((frame - first) % STEPS) * (360 / STEPS)}deg`;
    });
  }, [way]);
  return (
    <span ref={ref} className="ui-turning" data-turning="">
      <Icon name={name} size={size} />
    </span>
  );
}
