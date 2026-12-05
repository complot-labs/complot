/**
 * When the backdrop may move. It is decoration: anything that makes it
 * invisible, distracting or costly stops it, and it then shows one still
 * frame. Pure logic, so it can be tested without a window.
 */
export interface Conditions {
  /** The window is on screen (not in the tray, not minimized). */
  readonly windowVisible: boolean;
  /** The window has the keyboard focus. */
  readonly windowFocused: boolean;
  /** The backdrop itself is on screen. */
  readonly onScreen: boolean;
  /** A dialog, a menu or anything else lies over its center. */
  readonly covered: boolean;
  /** The person asked the system for less motion. */
  readonly reducedMotion: boolean;
  /** The computer runs on its battery. */
  readonly onBattery: boolean;
  /** The host of the backdrop asked it to hold still. */
  readonly paused: boolean;
  /** It has finished fading in. */
  readonly settled: boolean;
}

export const STOP_REASONS = [
  'hidden',
  'unfocused',
  'off-screen',
  'covered',
  'reduced-motion',
  'battery',
  'paused',
  'settling',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/** Every reason the backdrop has to hold still right now; none means it runs. */
export function stopReasons(conditions: Conditions): StopReason[] {
  const reasons: StopReason[] = [];
  if (!conditions.windowVisible) reasons.push('hidden');
  if (!conditions.windowFocused) reasons.push('unfocused');
  if (!conditions.onScreen) reasons.push('off-screen');
  if (conditions.covered) reasons.push('covered');
  if (conditions.reducedMotion) reasons.push('reduced-motion');
  if (conditions.onBattery) reasons.push('battery');
  if (conditions.paused) reasons.push('paused');
  if (!conditions.settled) reasons.push('settling');
  return reasons;
}

export function shouldRun(conditions: Conditions): boolean {
  return stopReasons(conditions).length === 0;
}

/** The conditions under which the backdrop runs: change one to stop it. */
export const RUNNING: Conditions = {
  windowVisible: true,
  windowFocused: true,
  onScreen: true,
  covered: false,
  reducedMotion: false,
  onBattery: false,
  paused: false,
  settled: true,
};
