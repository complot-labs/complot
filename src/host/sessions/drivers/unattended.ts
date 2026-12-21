/**
 * The end of a turn nobody watches (`TurnInput.unattended`) whose tool fell silent for good, for
 * the drivers that speak to Claude Code and to Codex. The agent-protocol tools have theirs in
 * `acp/silence.ts`, with a quiet line first; here the turn only ends, as failed, so the agent's
 * queue moves and whoever waits for the turn hears of it. The person's own turns never do.
 *
 * A sign of life is anything the tool sends. With nothing open, silence ends the turn after
 * `endMs`: long, so a slow answer and the tool's own word that it tries again come first. While
 * something is open (a command, a call, a sub-agent, a rest of its own) silence is work, up to
 * `openMs`. A question to the person is never silence. Time the computer slept does not count.
 */

export const UNATTENDED_END_MS = 15 * 60_000;
export const UNATTENDED_OPEN_MS = 2 * 60 * 60_000;
/** A timer this late means the computer slept. */
const SLEPT_MS = 30_000;

export interface UnattendedTimes {
  readonly endMs: number;
  readonly openMs: number;
}

export const unattendedTimes: UnattendedTimes = {
  endMs: UNATTENDED_END_MS,
  openMs: UNATTENDED_OPEN_MS,
};

export interface UnattendedOptions {
  readonly times?: UnattendedTimes | undefined;
  /** What the turn holds open now: a question to the person, some work, or nothing. */
  readonly open: () => 'person' | 'work' | null;
  /** The turn was silent for `ms`: end it. Called once, and never after `stop`. */
  readonly end: (ms: number) => void;
  readonly now?: () => number;
}

export class UnattendedTurn {
  readonly #o: UnattendedOptions;
  readonly #times: UnattendedTimes;
  readonly #now: () => number;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #due = 0;
  #last = 0;

  constructor(options: UnattendedOptions) {
    this.#o = options;
    this.#times = options.times ?? unattendedTimes;
    this.#now = options.now ?? Date.now;
  }

  /** A turn nobody watches began. */
  start(): void {
    this.stop();
    this.#last = this.#now();
    this.#arm();
  }

  /** The tool sent something. */
  sign(): void {
    this.#last = this.#now();
  }

  /** The turn ended, or its session closed. */
  stop(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #arm(): void {
    // Looked at once per `endMs` at the latest: what is open can close without a word.
    const wait = Math.max(1, this.#last + this.#times.endMs - this.#now());
    this.#due = this.#now() + wait;
    this.#timer = setTimeout(() => this.#look(), wait);
    this.#timer.unref?.();
  }

  #look(): void {
    this.#timer = null;
    const now = this.#now();
    const open = this.#o.open();
    if (now - this.#due > SLEPT_MS || open === 'person') this.#last = now;
    const quiet = now - this.#last;
    if (quiet >= (open === 'work' ? this.#times.openMs : this.#times.endMs)) {
      this.#o.end(quiet);
      return;
    }
    if (quiet < this.#times.endMs) {
      this.#arm();
      return;
    }
    // Work is open past the short end: the next look is one more stretch from now.
    const wait = Math.min(this.#times.endMs, this.#times.openMs - quiet);
    this.#due = now + wait;
    this.#timer = setTimeout(() => this.#look(), wait);
    this.#timer.unref?.();
  }
}

/** A silence in whole minutes, for the driver's words about it (`silent` in its strings). */
export function silentMinutes(ms: number): number {
  return Math.max(1, Math.round(ms / 60_000));
}
