/**
 * The git action of the thread on screen, reachable without its button: the
 * shortcut and the palette command press it through here. The mounted action
 * registers itself; with none mounted there is nothing to run.
 */

interface Primary {
  /** Presses the button. */
  readonly run: () => void;
  /** Whether a press would do something now. */
  readonly ready: () => boolean;
  /** The button's label now: the palette lists the step by its name. */
  readonly label: () => string | null;
}

let current: Primary | null = null;

export function setPrimary(next: Primary): () => void {
  current = next;
  return () => {
    if (current === next) current = null;
  };
}

/** True when the next step of the thread on screen could be run. */
export function hasPrimary(): boolean {
  return current?.ready() ?? false;
}

export function runPrimary(): void {
  if (current?.ready()) current.run();
}

/** The name of the step a press would run; null when there is none. */
export function primaryLabel(): string | null {
  return current?.ready() ? current.label() : null;
}
