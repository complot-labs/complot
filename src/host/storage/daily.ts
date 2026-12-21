import type { Logger } from '../../node/log';
import type { Copies } from './copies';

/** The first look comes well after the start, so a launch never pays for a copy. */
const FIRST_LOOK_MS = 3 * 60_000;
const LOOK_EVERY_MS = 10 * 60_000;
/** With something at work all day there is no quiet moment: the copy is made anyway by then. */
const OVERDUE_MS = 6 * 60 * 60_000;

export interface DailyOptions {
  readonly copies: Pick<Copies, 'dayDue' | 'day'>;
  /** Nothing works now. */
  readonly quiet: () => boolean;
  readonly log: Logger;
}

/**
 * One copy of the database a day, when nothing is working (or, on a day with no such moment,
 * some hours late). One timer; the copy itself runs in a thread of its own. A copy that could
 * not be made (a full disk) is tried again the next day, not at every look.
 */
export class DailyCopy {
  readonly #o: DailyOptions;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #dueSince: number | null = null;
  #restUntil = 0;
  #stopped = false;

  constructor(options: DailyOptions) {
    this.#o = options;
  }

  start(): void {
    this.#arm(FIRST_LOOK_MS);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  #arm(ms: number): void {
    if (this.#stopped) return;
    this.#timer = setTimeout(() => {
      void this.look().finally(() => this.#arm(LOOK_EVERY_MS));
    }, ms);
    this.#timer.unref?.();
  }

  /** Makes the day's copy when it is due and the moment is quiet. */
  async look(now = Date.now()): Promise<void> {
    if (now < this.#restUntil || !this.#o.copies.dayDue()) {
      this.#dueSince = null;
      return;
    }
    this.#dueSince ??= now;
    if (!this.#o.quiet() && now - this.#dueSince < OVERDUE_MS) return;
    this.#dueSince = null;
    try {
      if (!(await this.#o.copies.day())) this.#restUntil = now + 24 * 60 * 60_000;
    } catch (error) {
      this.#o.log.warn('the daily copy failed', { error });
    }
  }
}
