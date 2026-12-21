import type { Logger } from '../node/log';

/**
 * What a launch spent its time on: each milestone once, in milliseconds since the process
 * began, written as one line of the log once the window has shown. A launch that feels slow is
 * then read from its own log instead of being tried again.
 */
export type LaunchStep =
  /** Electron is ready. */
  | 'electron'
  /** The window exists (hidden) and starts reading its page. */
  | 'window'
  /** The page asked for its document. */
  | 'page'
  /** The page's own code runs: it asked for the host. */
  | 'script'
  /** The host answered that it is ready. */
  | 'host'
  /** The page drew its first picture. */
  | 'picture'
  /** The window is on screen. */
  | 'shown';

export class LaunchTimes {
  readonly #log: Logger;
  readonly #now: () => number;
  readonly #at: Partial<Record<LaunchStep, number>> = {};
  #page: Readonly<Record<string, number>> = {};
  #written = false;

  constructor(log: Logger, now: () => number = () => performance.now()) {
    this.#log = log;
    this.#now = now;
  }

  /** Only the first time counts: a reload or a host that restarted is no launch. */
  mark(step: LaunchStep): void {
    if (this.#written || this.#at[step] !== undefined) return;
    this.#at[step] = Math.round(this.#now());
    if (step !== 'shown') return;
    this.#written = true;
    this.#log.info('launch', { ...this.#at, page: { at: this.#at.page ?? null, ...this.#page } });
  }

  /** The page's own milestones, in milliseconds since it was opened. */
  page(marks: Readonly<Record<string, number>>): void {
    if (!this.#written) this.#page = marks;
  }
}

/** The marks a page sent, or none: names and whole milliseconds only. */
export function parseMarks(value: unknown): Record<string, number> {
  const marks: Record<string, number> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return marks;
  for (const [name, ms] of Object.entries(value).slice(0, 20)) {
    if (!/^[a-z]{1,20}$/i.test(name) || typeof ms !== 'number' || !Number.isFinite(ms)) continue;
    marks[name] = Math.max(0, Math.round(ms));
  }
  return marks;
}
