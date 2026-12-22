/**
 * Controls made when they are asked for. In a list of many lines, the menus, their triggers and
 * the tips of every line cost more to make than all its words, and a person uses them on one line.
 * So a line draws plain buttons that look, stand and are named as they always do, and what works
 * behind them is made as the person comes to that line: the pointer rests on it, the keys reach
 * it, or it is pressed.
 *
 *   const asked = useAsked<HTMLDivElement>();
 *   <div {...asked.line}><IconButton tip={asked.made} data-later="undo" … /></div>
 *
 * Making them replaces a button by the same button with its machinery. Two things must survive it,
 * and both are looked after here: a press under way (nothing is made between the button going down
 * and its click), and the focus (it goes to the button that took the place, found by `data-later`).
 */
import {
  type FocusEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';

/** How long the pointer rests on a line first: lines it only passes over stay as they are. */
const REST_MS = 40;

export interface AskedPorts {
  /** Makes what waited. */
  readonly make: () => void;
  /** Runs `run` once the pointer has rested; returns what calls it off. */
  readonly rested: (run: () => void) => () => void;
  /** Runs `run` once the press under way is over, its click included; returns what calls it off. */
  readonly released: (run: () => void) => () => void;
}

/** When a line's controls are made. Pure, so it is tested on its own. */
export function createAsked(ports: AskedPorts) {
  let made = false;
  let pressing = false;
  let off: (() => void) | null = null;
  const callOff = (): void => {
    off?.();
    off = null;
  };
  const make = (): void => {
    if (made) return;
    made = true;
    callOff();
    ports.make();
  };
  return {
    enter(): void {
      if (made || pressing) return;
      callOff();
      off = ports.rested(make);
    },
    leave(): void {
      // A press that leaves the line ends somewhere, and is waited for.
      if (!pressing) callOff();
    },
    press(): void {
      if (made || pressing) return;
      pressing = true;
      callOff();
      off = ports.released(() => {
        pressing = false;
        make();
      });
    },
    /** The keys came to it. The focus a press brings waits with the press. */
    focus(): void {
      if (!pressing) make();
    },
    dispose(): void {
      callOff();
      pressing = false;
    },
  };
}

export interface Asked<T extends HTMLElement> {
  readonly made: boolean;
  /** Goes on the line's own element. */
  readonly line: {
    readonly ref: RefObject<T | null>;
    readonly onPointerEnter: () => void;
    readonly onPointerLeave: () => void;
    readonly onPointerDownCapture: () => void;
    readonly onFocusCapture: (event: FocusEvent<T>) => void;
  };
}

export function useAsked<T extends HTMLElement>(): Asked<T> {
  const [made, setMade] = useState(false);
  const ref = useRef<T>(null);
  /** The button that has the focus as it is replaced, by its `data-later`. */
  const held = useRef<string | null>(null);
  const [asked] = useState(() =>
    createAsked({
      make: () => {
        const active = document.activeElement;
        held.current =
          active !== null && ref.current?.contains(active) === true
            ? (active.closest<HTMLElement>('[data-later]')?.dataset.later ?? null)
            : null;
        setMade(true);
      },
      // At once and whole: a press that comes next meets the old button or the new one, never both.
      rested: (run) => {
        const timer = setTimeout(() => flushSync(run), REST_MS);
        return () => clearTimeout(timer);
      },
      released: (run) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        // The click follows the release within the same task.
        const up = (): void => {
          timer = setTimeout(() => flushSync(run));
        };
        window.addEventListener('pointerup', up, { capture: true, once: true });
        window.addEventListener('pointercancel', up, { capture: true, once: true });
        return () => {
          clearTimeout(timer);
          window.removeEventListener('pointerup', up, true);
          window.removeEventListener('pointercancel', up, true);
        };
      },
    }),
  );
  useEffect(() => () => asked.dispose(), [asked]);
  useLayoutEffect(() => {
    const name = held.current;
    held.current = null;
    if (!made || name === null) return;
    ref.current
      ?.querySelector<HTMLElement>(`[data-later="${name}"]`)
      ?.focus({ preventScroll: true });
  }, [made]);
  const [line] = useState(() => ({
    ref,
    onPointerEnter: asked.enter,
    onPointerLeave: asked.leave,
    onPointerDownCapture: asked.press,
    onFocusCapture: asked.focus,
  }));
  return { made, line };
}
