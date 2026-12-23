import type { TerminalController } from './controller';

/**
 * Terminals whose drawing outlives the part that shows it: in the Terminals view one terminal
 * stands on its project's screen and on the screen of all of them, and changes place on both.
 * Its emulator is made once; where it is not on screen it is parked with everything it holds, and
 * the next place takes it as it is. A terminal that was closed is let go for good.
 */

/** Parked at most; past it, the one parked longest is let go (its session keeps running). */
const MOST = 18;

const parked = new Map<string, TerminalController>();
const forgotten = new Set<string>();

/** The parked emulator of a session, for the place that shows it now. */
export function takeParked(sessionId: string): TerminalController | null {
  const controller = parked.get(sessionId) ?? null;
  parked.delete(sessionId);
  return controller;
}

/** Parks an emulator its place no longer shows; one whose session is over for good is let go. */
export function park(sessionId: string, controller: TerminalController): void {
  if (forgotten.delete(sessionId)) {
    controller.dispose();
    return;
  }
  parked.set(sessionId, controller);
  for (const [id, oldest] of parked) {
    if (parked.size <= MOST) return;
    parked.delete(id);
    oldest.dispose();
  }
}

/** Nothing shows this session again: its emulator goes now, or as its place leaves the screen. */
export function forgetTerminal(sessionId: string): void {
  const controller = takeParked(sessionId);
  if (controller === null) forgotten.add(sessionId);
  else controller.dispose();
}
