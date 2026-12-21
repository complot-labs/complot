/**
 * A routine knows why it exists and when it ends. This is the part of the
 * agents engine that holds it:
 *
 * - a routine whose `until` date passed does not run again: it ends on the
 *   scheduler's one timer, the person is told once in one line, and no model
 *   turn is spent;
 * - each run tells the agent why the routine exists, when it ends and today's
 *   date, so it can check the need and end the routine itself (`end_routine`);
 * - a routine made before lives existed asks its agent, inside its next run, to
 *   record a reason and a life;
 * - a routine with a condition and no date that keeps finding nothing is asked
 *   about once ("keep it?"), after `STALE_RUNS` runs and `STALE_DAYS` days;
 * - ended is kept, not deleted, for `ENDED_KEPT_DAYS` days.
 */

import type { Routine, RoutineRun } from '../../shared/agents';
import { dayOfYear } from '../../shared/format';
import { clockTime, type Language } from '../../shared/i18n';
import {
  cleanReason,
  ENDED_KEPT_DAYS,
  type EndedBy,
  type Life,
  STALE_DAYS,
  STALE_RUNS,
  untilParts,
} from '../../shared/routine-life';
import type { Notice } from '../../shared/sessions';
import { todayForModel } from './model-date';
import type { RoutineRecord, RoutineStore } from './routines';
import { endInstant } from './schedule';
import { type LifeWords, lifeStrings } from './strings';

const DAY = 24 * 60 * 60_000;

export interface LivesHost {
  readonly store: RoutineStore;
  now(): number;
  language(): Language;
  /** The runs going on now. */
  running(): readonly RoutineRun[];
  /** Where a routine's lines go: its own conversation, else its agent's main one. */
  threadOf(record: RoutineRecord): string | null;
  note(threadId: string, notice: Notice, replace?: string | null): string | null;
  notify(agentId: string, threadId: string | null, text: string): void;
  /** A routine was saved: tell the interface. */
  changed(record: RoutineRecord): void;
  /** A routine was deleted (its keep ended): tell the interface. */
  /** `conversations`: the ones made for its runs alone, deleted with them. */
  removed(record: RoutineRecord, conversations: readonly string[]): void;
  /** What is due changed: the scheduler looks again. */
  refresh(): void;
}

/**
 * A date (and a time, when it is not the day's end) of an `until` life, as the person reads it;
 * the month and its day never part at a line's end.
 */
export function untilWords(at: string, timeZone: string, language: Language): string {
  const instant = endInstant(at, timeZone);
  const date = dayOfYear(instant, language, timeZone);
  const { time } = untilParts(at);
  return time === null ? date : `${date}, ${clockTime(instant, language, timeZone)}`;
}

/**
 * Why a dated routine ended, said when it ends. Ended on its own day at a set time, the line
 * already carries the moment it ended, so the reason says the time alone ("until 2:56 pm");
 * ended on a later day (the app was closed), it says the date too.
 */
export function endedByDateWords(
  at: string,
  timeZone: string,
  language: Language,
  now: number,
): string {
  const w = lifeStrings[language];
  const instant = endInstant(at, timeZone);
  const { time } = untilParts(at);
  const day = (moment: number): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(moment);
  if (time !== null && day(instant) === day(now)) {
    return w.endedByTime(clockTime(instant, language, timeZone));
  }
  return w.endedByDate(untilWords(at, timeZone, language));
}

/** A routine's life in one line of the person's language, for an approval card. */
export function lifeLine(life: Life, timeZone: string, language: Language): string {
  const w = lifeStrings[language];
  switch (life.kind) {
    case 'always':
      return w.lifeAlways;
    case 'until':
      return w.lifeUntil(untilWords(life.at, timeZone, language));
    case 'when':
      return w.lifeWhen(life.condition);
  }
}

/**
 * The contract's shape of a stored routine. A one-time routine that ran reads as ended; one whose
 * only time passed with the app closed did not run, and never reads as if it had.
 */
export function publicRoutine(
  record: RoutineRecord,
  running: boolean,
  agentPaused: boolean,
): Routine {
  const { anchor: _anchor, quiet: _quiet, asked: _asked, waits, ...rest } = record;
  const ran =
    record.ended === null &&
    !record.active &&
    record.pausedReason === 'finished' &&
    record.lastOutcome !== 'missed'
      ? { at: record.lastRunAt ?? record.updatedAt, by: 'ran' as const, reason: '' }
      : null;
  return {
    ...rest,
    // A run that waits for its tool is the next one, when that is known: its other times only pass.
    nextRunAt: agentPaused || record.ended !== null ? null : (waits?.until ?? record.nextRunAt),
    // A paused agent's runs do not wait for its tool: they are not wanted.
    waits: agentPaused || waits == null ? null : { for: waits.for, until: waits.until },
    running,
    ended: record.ended ?? ran,
  };
}

function lifeForModel(life: Life, timeZone: string): string {
  switch (life.kind) {
    case 'always':
      return 'It has no end: it runs until the person stops it.';
    case 'until':
      // The no-break spaces are for a line on screen; a model reads plain words.
      return `It ends after ${untilWords(life.at, timeZone, 'en').replaceAll(' ', ' ')} (the app ends it then).`;
    case 'when':
      return `It runs until ${life.condition}.`;
  }
}

/**
 * What the agent gets at each run: the person's instruction, then a short
 * note about the routine's reason and life, today's date, and what to do when
 * the need is gone. A routine made before lives asks for both to be recorded.
 */
export function runText(record: RoutineRecord, now: number): string {
  // A run in a conversation of its own is told so: nothing the ones before it said is there.
  const anew =
    record.target === 'each'
      ? ' This conversation is new: earlier runs are not here. Remember what the next one needs.'
      : '';
  const today = `Today is ${todayForModel(now, record.timeZone)} (${record.timeZone}).${anew}`;
  if (record.life === null) {
    return [
      record.instruction,
      '',
      `(About the routine "${record.name}": it was made before routines had a reason and an end. ${today} From its text and what you remember, work out why it exists and how long it should run, and record both with set_routine_life (no approval needed): lasts is its last day (YYYY-MM-DD) when it is about something that ends on a known day, what must be true for it to end when the day is not known, always only for work with no end in sight. If the need is already gone, tell the person once, briefly, and end it with end_routine, its reason a fact ("The match is over"). Otherwise do the work as usual.)`,
    ].join('\n');
  }
  const why =
    record.reason === null || record.reason === '' ? '' : ` It exists because: ${record.reason}.`;
  if (record.life.kind === 'always') {
    return [
      record.instruction,
      '',
      `(About the routine "${record.name}":${why} ${lifeForModel(record.life, record.timeZone)} ${today})`,
    ].join('\n');
  }
  return [
    record.instruction,
    '',
    `(About the routine "${record.name}":${why} ${lifeForModel(record.life, record.timeZone)} ${today} First check that the need is still real. If it is gone (the thing finished, was cancelled, or no longer makes sense), give the person the final word once, in one or two sentences, then end the routine with end_routine, its reason a fact ("The package arrived"). Otherwise do the work as usual.)`,
  ].join('\n');
}

export class RoutineLives {
  readonly #host: LivesHost;

  constructor(host: LivesHost) {
    this.#host = host;
  }

  #words(): LifeWords {
    return lifeStrings[this.#host.language()];
  }

  /** At start: ends stored before their instant was, and the keep of ended routines. */
  start(): void {
    this.#host.store.fillEnds();
    this.purge();
  }

  /** The earliest end the engine must act on; `null` when none. */
  nextEnd(): number | null {
    return this.#host.store.nextEnd();
  }

  /** Ends every routine whose `until` date has passed. */
  endDue(now: number): void {
    const due = this.#host.store.endsDue(now);
    for (const record of due) {
      if (record.life?.kind !== 'until') continue;
      const why = endedByDateWords(record.life.at, record.timeZone, this.#host.language(), now);
      this.end(record, 'date', why, null);
    }
    if (due.length > 0) this.purge();
  }

  /**
   * Ends a routine: kept, inactive, out of what is due. Its date and the agent leave a line in
   * its conversation (`threadId`: where the agent ended it); its date tells the person once.
   */
  end(record: RoutineRecord, by: EndedBy, reason: string, threadId: string | null): RoutineRecord {
    if (record.ended !== null) return record;
    const now = this.#host.now();
    // An end by its date says the app's own words, one line already: cleaning them would undo the
    // no-break spaces that keep a month with its day at a line's end.
    const why = by === 'date' ? reason : cleanReason(reason);
    const ended: RoutineRecord = {
      ...record,
      active: false,
      nextRunAt: null,
      waits: null,
      ended: { at: now, by, reason: why },
      updatedAt: now,
    };
    this.#host.store.save(ended);
    if (by === 'date' || by === 'agent') {
      const thread = threadId ?? this.#host.threadOf(record);
      const text = this.#words().ended(record.name, why);
      if (thread !== null) {
        this.#host.note(thread, {
          level: 'info',
          code: 'ended',
          text,
          resetsAt: null,
          subject: { kind: 'routine', id: record.id },
          life: { kind: 'routine', name: record.name, reason: why },
        });
      }
      // The agent gives its own final word; a date has nobody else to say it.
      if (by === 'date') this.#host.notify(record.agentId, thread, text);
    }
    this.#host.changed(ended);
    this.#host.refresh();
    return ended;
  }

  /** The agent told or asked the person something: the run going on in that conversation had news. */
  news(threadId: string | null): void {
    if (threadId === null) return;
    for (const run of this.#host.running()) {
      if (run.threadId === threadId) this.#host.store.markNews(run.id);
    }
  }

  /**
   * A run ended: it counts toward "nothing new" or resets it, and a temporary routine with a
   * condition that keeps finding nothing is asked about, once.
   */
  afterRun(run: RoutineRun): void {
    if (run.outcome === 'running') return;
    const store = this.#host.store;
    const record = store.get(run.routineId);
    if (record === null || record.ended !== null) return;
    const now = this.#host.now();
    const news = store.run(run.id)?.news === true;
    let quiet = record.quiet;
    if (news) quiet = { since: now, runs: 0 };
    else if (run.outcome === 'completed') quiet = { since: quiet.since, runs: quiet.runs + 1 };
    else return;
    let next: RoutineRecord = { ...record, quiet };
    if (
      record.life?.kind === 'when' &&
      record.asked === null &&
      quiet.runs >= STALE_RUNS &&
      now - quiet.since >= STALE_DAYS * DAY
    ) {
      const thread = run.threadId ?? this.#host.threadOf(record);
      const words = this.#words();
      const days = Math.floor((now - quiet.since) / DAY);
      const reason = words.staleReason(record.life.condition, days);
      const text = words.stillWanted(record.name);
      const noticeId =
        thread === null
          ? null
          : this.#host.note(thread, {
              level: 'info',
              code: 'stillWanted',
              text,
              resetsAt: null,
              subject: { kind: 'routine', id: record.id },
              life: { kind: 'routine', name: record.name, reason, answer: null },
            });
      this.#host.notify(record.agentId, thread, `${text} ${reason}`);
      next = {
        ...next,
        asked: {
          at: now,
          notice: thread === null || noticeId === null ? null : `${thread}:${noticeId}`,
        },
      };
    }
    store.save(next);
  }

  /** The person answered "keep it?". Keep: never asked again. End: it ends, by the person. */
  answer(record: RoutineRecord, noticeId: string, answer: 'keep' | 'end'): RoutineRecord {
    const asked = record.asked;
    const [thread, item] = asked?.notice?.split(':') ?? [];
    if (asked === null || thread === undefined || item !== noticeId) {
      throw new LifeAnswerError('This question is not open');
    }
    const now = this.#host.now();
    const reason = this.#words().staleReason(
      record.life?.kind === 'when' ? record.life.condition : '',
      Math.max(0, Math.floor((asked.at - record.quiet.since) / DAY)),
    );
    this.#host.note(
      thread,
      {
        level: 'info',
        code: 'stillWanted',
        text: this.#words().stillWanted(record.name),
        resetsAt: null,
        subject: { kind: 'routine', id: record.id },
        life: { kind: 'routine', name: record.name, reason, answer },
      },
      item,
    );
    if (answer === 'end') return this.end(record, 'person', this.#words().endedByYou, null);
    const kept: RoutineRecord = { ...record, quiet: { since: now, runs: 0 }, updatedAt: now };
    this.#host.store.save(kept);
    this.#host.changed(kept);
    return kept;
  }

  /** Deletes ended routines (and one-time routines that ran) whose keep is over. */
  purge(): void {
    const before = this.#host.now() - ENDED_KEPT_DAYS * DAY;
    for (const record of this.#host.store.expired(before)) {
      this.#host.removed(record, this.#host.store.remove(record.id));
    }
  }
}

export class LifeAnswerError extends Error {
  override readonly name = 'LifeAnswerError';
}
