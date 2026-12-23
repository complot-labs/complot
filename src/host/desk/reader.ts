import type { ProgramStatus } from '../terminal/reports';
import { cleanName, cursorScreen, type DeskToolSpec } from './tools';

/**
 * What a program in a terminal is doing, from what it says itself: its status reports (OSC 7501)
 * when it makes them, else its window title, else, for a tool that says nothing else, its screen.
 * A program that says none of it is `idle`: nobody is called for a guess.
 *
 * Nothing polls: everything here answers to something the program just wrote. The few waits keep a
 * state that lasts an instant (an approval the tool answers itself, a title between two others)
 * from being said at all.
 */

export type ReadState = 'starting' | 'working' | 'needs' | 'idle';

export interface Reading {
  readonly state: ReadState;
  /** What the tool calls its conversation; null: nothing yet. */
  readonly name: string | null;
  /** While it needs the person: what it asks, in its own words, when it said it. */
  readonly asks: string | null;
}

export interface ReaderEvents {
  changed(reading: Reading): void;
  /** A turn began: the person's words went out, or the tool went on by itself. */
  began(): void;
  /** A turn ended by itself, not stopped by the person; null words when it said none. */
  ended(how: 'done' | 'failed', words: string | null): void;
  /** It needs the person, and has for a moment. */
  asks(words: string | null): void;
  /** The conversation it named is gone from its title and nothing took its place. */
  nameless(): void;
  /** Out of a turn, it is suddenly in one with another name. */
  renamed(name: string): void;
  /** A part of it that has an id (a session of its own) is at work. */
  part(id: string, title: string | null): void;
}

/** A question is said once it has stood this long: one answered by a rule never shows. */
export const NEEDS_HOLD_MS = 500;
/** A sign of work in a title is work once it has turned this long: some flash it while they load. */
export const WORK_HOLD_MS = 150;
/** A shell is at work once its command has run this long: most are over before. */
export const COMMAND_HOLD_MS = 300;
/** A title without its sign of work this long is a turn that ended. */
export const IDLE_HOLD_MS = 700;
/** A name gone this long is a conversation left (a program that is leaving clears it too). */
export const NAMELESS_HOLD_MS = 1500;
/** After its start a tool may show a name, drop it and show it again while it loads. */
export const SETTLE_MS = 10_000;
/** A tool names its conversation by itself around its turns: a new name then is no new one. */
export const NAMING_MS = 20_000;
/** Work shorter than this is an answer the person was watching. */
export const MIN_WORK_MS = 1200;
/** A program that has written something and says nothing of itself is up after this. */
export const STARTED_MS = 4000;
/** One that writes nothing at all is taken for up after this: it can be typed into. */
export const SILENT_MS = 30_000;

export class Reader {
  readonly #tool: DeskToolSpec | null;
  readonly #folder: string;
  readonly #on: ReaderEvents;
  readonly #startedAt = Date.now();
  #state: ReadState = 'starting';
  #name: string | null;
  /** The program itself named its conversation in this run. */
  #called = false;
  #asks: string | null = null;
  /** It makes status reports: they say its state, and its title no longer does. */
  #reports = false;
  #last: ProgramStatus['state'] | null = null;
  #workingSince: number | null = null;
  #turnOver = 0;
  /** The person sent something since the program started: before, nothing of it is a turn. */
  #entered = false;
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #stopped = false;

  constructor(tool: DeskToolSpec | null, folder: string, name: string | null, on: ReaderEvents) {
    this.#tool = tool;
    this.#folder = folder;
    this.#name = name;
    this.#on = on;
    if (tool === null) this.#state = 'idle';
    else this.#after('started', SILENT_MS, () => this.#become('idle'));
  }

  get reading(): Reading {
    return { state: this.#state, name: this.#name, asks: this.#asks };
  }

  /** Whether the state is read from the screen: neither reports nor a title said one so far. */
  get readsScreen(): boolean {
    return this.#tool?.id === 'cursor' && !this.#reports;
  }

  stop(): void {
    this.#stopped = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
  }

  /** It wrote its first words. */
  up(): void {
    if (this.#stopped || this.#state !== 'starting') return;
    this.#after('started', STARTED_MS, () => this.#become('idle'));
  }

  /** The person pressed Enter in it. */
  entered(): void {
    this.#entered = true;
  }

  /** The window title the program set. */
  title(raw: string): void {
    if (this.#stopped || this.#tool === null) return;
    const read = this.#tool.title(raw, this.#folder);
    // Cleared on the way out, or not one of its own yet: it says nothing of the conversation.
    if (raw.trim() !== '' && this.#tool.namedByStatus !== true) this.#named(read.name);
    if (this.#reports || read.state === null) return;
    // Getting ready turns the same sign as a turn does (Codex and the servers it starts).
    const early = !this.#entered && Date.now() - this.#startedAt < SETTLE_MS;
    if (read.state === 'working') {
      if (early || this.#state === 'working') {
        this.#cancel('idle');
        return;
      }
      if (!this.#timers.has('work')) {
        this.#after('work', WORK_HOLD_MS, () => this.#become('working'));
      }
      return;
    }
    this.#cancel('work');
    if (read.state === 'idle' && this.#state === 'working') {
      this.#after('idle', IDLE_HOLD_MS, () => this.#become('idle'));
      return;
    }
    if (read.state === 'idle' && this.#state === 'starting') this.#become('idle');
    else if (read.state !== 'idle' || this.#state !== 'idle') this.#become(read.state);
  }

  status(report: ProgramStatus): void {
    if (this.#stopped) return;
    if (report.id !== null) {
      if (report.state === 'working' || report.state === 'blocked') {
        this.#on.part(report.id, report.title);
      }
      return;
    }
    if (report.state === 'clear') {
      // It is leaving, or a program inside a shell has left: what it said no longer holds.
      this.#reports = false;
      if (this.#tool === null) this.#become('idle');
      return;
    }
    this.#reports = true;
    if (this.#tool?.namedByStatus === true) {
      this.#named(report.title === null ? null : cleanName(report.title, [this.#tool.name]));
    }
    const before = this.#last;
    this.#last = report.state;
    switch (report.state) {
      case 'working':
        this.#become('working');
        return;
      case 'blocked':
        this.#asks = report.message;
        this.#become('needs');
        return;
      case 'done':
      case 'error': {
        const turned = before === 'working' || before === 'blocked';
        this.#become('idle', false);
        if (turned && this.#entered) {
          this.#on.ended(report.state === 'done' ? 'done' : 'failed', report.message);
        }
        return;
      }
      case 'idle':
        // A tool that reports the ends of its turns says this one when the person stopped it.
        this.#become('idle', this.#tool?.saysDone !== true);
        return;
    }
  }

  /** The program's screen, for a tool read from it. */
  screen(rows: readonly string[]): void {
    if (this.#stopped || !this.readsScreen) return;
    const state = cursorScreen(rows);
    if (state === null) return;
    if (state === 'idle' && this.#state === 'working') {
      if (!this.#timers.has('idle')) {
        this.#after('idle', IDLE_HOLD_MS, () => this.#become('idle'));
      }
      return;
    }
    this.#become(state);
  }

  /** A command of a shell began or ended. */
  command(running: boolean): void {
    if (this.#stopped || this.#tool !== null) return;
    if (!running) {
      this.#reports = false;
      this.#become('idle', false);
    } else if (!this.#reports && this.#state !== 'working' && !this.#timers.has('work')) {
      this.#after('work', COMMAND_HOLD_MS, () => this.#become('working'));
    }
  }

  #become(state: 'working' | 'needs' | 'idle', endsTurn = true): void {
    for (const waiting of ['started', 'idle', 'work']) this.#cancel(waiting);
    if (state !== 'needs') this.#cancel('needs');
    if (state === this.#state) return;
    if (state === 'needs') {
      if (this.#timers.has('needs')) return;
      this.#after('needs', NEEDS_HOLD_MS, () => {
        this.#set('needs');
        if (this.#entered) this.#on.asks(this.#asks);
      });
      return;
    }
    const before = this.#state;
    const now = Date.now();
    if (state === 'working') {
      this.#set('working');
      if (before !== 'needs') {
        this.#workingSince = now;
        if (this.#entered) this.#on.began();
      }
      return;
    }
    const worked = this.#workingSince === null ? 0 : now - this.#workingSince;
    this.#workingSince = null;
    if (before === 'working' || before === 'needs') this.#turnOver = now;
    this.#set('idle');
    if (endsTurn && before === 'working' && this.#entered && worked >= MIN_WORK_MS) {
      this.#on.ended('done', null);
    }
  }

  #set(state: ReadState): void {
    this.#state = state;
    if (state !== 'needs') this.#asks = null;
    this.#on.changed(this.reading);
  }

  #named(name: string | null): void {
    if (name === this.#name) {
      if (name !== null) this.#called = true;
      this.#cancel('nameless');
      return;
    }
    const now = Date.now();
    if (name === null) {
      // One it never named here (a name kept from before) is not left when its title has none.
      if (!this.#called || this.#timers.has('nameless')) return;
      if (now - this.#startedAt < SETTLE_MS) return;
      this.#after('nameless', NAMELESS_HOLD_MS, () => {
        if (this.#state === 'working' || this.#state === 'needs') return;
        this.#name = null;
        this.#called = false;
        this.#on.nameless();
        this.#on.changed(this.reading);
      });
      return;
    }
    this.#cancel('nameless');
    const before = this.#called ? this.#name : null;
    this.#called = true;
    this.#name = name;
    const resting = this.#state === 'idle' && now - this.#turnOver > NAMING_MS;
    if (before !== null && resting && now - this.#startedAt > SETTLE_MS) this.#on.renamed(name);
    this.#on.changed(this.reading);
  }

  #after(name: string, ms: number, run: () => void): void {
    this.#cancel(name);
    this.#timers.set(
      name,
      setTimeout(() => {
        this.#timers.delete(name);
        if (!this.#stopped) run();
      }, ms),
    );
  }

  #cancel(name: string): void {
    clearTimeout(this.#timers.get(name));
    this.#timers.delete(name);
  }
}
