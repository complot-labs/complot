/**
 * Watches: an agent following something without spending a turn on it. The
 * host looks on its own, every `everySeconds`; only a change (or a test the
 * app runs itself turning true) wakes the agent, under the watch's
 * instruction, never in quiet hours, and at most `perHour` times an hour when
 * the person set a limit (none by default). Bursts are one wake. A
 * computer that slept looks once when it wakes, not once per missed look: a
 * look always covers everything since the one before.
 *
 * What a watch follows (`../../shared/watch-kinds`):
 * - a connected app: with no tool, what arrives (a mail account, by calling
 *   one of its own listing tools; a site signed in to on the agent's computer
 *   is read in that agent's own browser, `sites.ts`), told item by item; with
 *   a tool, that read-only tool with fixed arguments, its answers compared;
 * - one part of a page in the agent's own browser (`browser/watch-pages.ts`);
 * - an address read without a browser (`watch-sources.ts`).
 *
 * Every watch knows why it exists and when it ends (`watch-life.ts`). One that
 * keeps failing stops on its own after `STOP_AFTER_TRIES` looks and says so
 * once; a network that is down only makes it wait longer between looks.
 *
 * What it saw is told when the turn it started completed, not when the message
 * was sent. Until then it is kept (`Untold`, on the watch, so a restart keeps it
 * too) and told again: when the agent's tool can take a turn, after its plan's
 * limit or a sign-out; at a next look, after a turn that failed, which stops the
 * watch after `STOP_AFTER_TRIES` in a row.
 */
import type {
  ConnectedApp,
  RunHold,
  ToolWait,
  Watch,
  WatchDraft,
  WatchFailure,
  WatchLook,
  WatchOutcome,
  WatchPatch,
} from '../../shared/agents';
import { cleanReason, ENDED_KEPT_DAYS, type Ending, REASON_LIMIT } from '../../shared/routine-life';
import {
  paceOf,
  READING_LIMIT,
  STOP_AFTER_TRIES,
  WAKE_WINDOW_SECONDS,
  WATCH_FLOOR,
  WATCH_LONGEST,
  type WatchKind,
  type WatchLife,
  type WatchStop,
  type WatchStopReason,
  type WatchTarget,
  type WatchTest,
} from '../../shared/watch-kinds';
import type { Database } from '../kernel/database';
import type { RemoteTool } from '../tools/remote';
import { heldBy } from './holds';
import type { CallResult } from './remote-client';
import type { SchedulerClock } from './scheduler';
import { datePassed } from './watch-life';
import {
  changeLine,
  holds,
  isLevel,
  judge,
  parseReading,
  type Reading,
  storedReading,
} from './watch-read';

export interface WatchRecord extends Watch {
  /** Ids already told (newest last); `null` before the first look (a mail watch). */
  readonly seen: readonly string[] | null;
  /** What the agent was last told, or what the first look learned; `null` before it. */
  readonly baseline: Reading | null;
  /** What the last look read. */
  readonly last: Reading | null;
  /** A level test may fire (it was false since it last fired). */
  readonly armed: boolean;
  /** A level test fired while a wake was held back: the next wake tells it. */
  readonly pending: boolean;
  /** Failed looks in a row (an unreachable network not counted). */
  readonly failures: number;
  /** When hitting the ceiling was said, this time it was hit. */
  readonly saidAt: number | null;
  /**
   * "Keep it?" was asked (a watch until something happens that saw no change for days): when,
   * and the notice that asked (`<thread>:<item>`). Asked once: kept, it is never asked again.
   */
  readonly asked: WatchAsked | null;
  /** What it saw and its agent has not been told; `null`: nothing. */
  readonly untold: Untold | null;
}

/** What a watch saw, as kept until its agent is told: `WatchNews` without the app. */
export type KeptNews =
  | { readonly kind: 'arrived'; readonly found: readonly Found[] }
  | Extract<WatchNews, { kind: 'changed' }>;

export interface Untold {
  readonly news: KeptNews;
  /** Turns in a row that failed with it. */
  readonly tries: number;
  /** What its agent's tool waited for when it was last tried: told as soon as that is over. */
  readonly wait: ToolWait['for'] | null;
}

export interface WatchAsked {
  readonly at: number;
  readonly notice: string | null;
}

interface Row {
  id: string;
  agent_id: string;
  app_id: string;
  kind: string;
  name: string | null;
  target: string | null;
  test: string | null;
  instruction: string;
  every_minutes: number;
  every_seconds: number;
  quiet_from: string | null;
  quiet_to: string | null;
  per_hour: number;
  acts_freely: number;
  active: number;
  seen: string | null;
  last_look_at: number | null;
  changed_at: number | null;
  reading: string | null;
  baseline: string | null;
  armed: number;
  pending: number;
  failures: number;
  said_at: number | null;
  asked: string | null;
  untold?: string | null;
  reason: string | null;
  life: string | null;
  ended: string | null;
  stopped: string | null;
  created_at: number;
  updated_at: number;
}

interface LookRow {
  id: number;
  watch_id: string;
  at: number;
  until: number;
  looks: number;
  found: number;
  outcome: string;
  reason: string | null;
  detail: string | null;
  thread_id: string | null;
  held: string | null;
}

/** `perHour: null`: no limit unless the person or the agent sets one. */
export const WATCH_DEFAULTS = { everyMinutes: 1, perHour: null } as const;
/** How often a watch looks when nothing says, by what it follows (seconds). */
export const EVERY_DEFAULT = { live: 30, reload: 300, address: 300, app: 60 } as const;
const INSTRUCTION_LIMIT = 2000;
const NAME_LIMIT = 80;
const SEEN_LIMIT = 500;
const LOOKS_KEPT = 100;
const DAY = 24 * 60 * 60_000;
/** The most new items kept with what they say while they wait to be told (the newest). */
const UNTOLD_ITEMS = 100;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export class WatchError extends Error {
  override readonly name = 'WatchError';
}

function json<T>(raw: string | null): T | null {
  if (raw === null || raw === '') return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function toWatch(row: Row): WatchRecord {
  const last = parseReading(row.reading);
  const kind = (row.kind as WatchKind | null) ?? 'app';
  return {
    id: row.id,
    agentId: row.agent_id,
    kind,
    name: row.name ?? '',
    appId: row.app_id === '' ? null : row.app_id,
    target: json<WatchTarget>(row.target),
    test: json<WatchTest>(row.test) ?? { kind: 'changes' },
    instruction: row.instruction,
    everySeconds: row.every_seconds,
    everyMinutes: Math.max(1, Math.ceil(row.every_seconds / 60)),
    quiet:
      row.quiet_from === null || row.quiet_to === null
        ? null
        : { from: row.quiet_from, to: row.quiet_to },
    // 0 is stored for no limit (the column has always held a number).
    perHour: row.per_hour > 0 ? row.per_hour : null,
    actsFreely: row.acts_freely === 1,
    active: row.active === 1,
    lastLookAt: row.last_look_at,
    changedAt: row.changed_at,
    reading: last === null ? null : last.text.slice(0, READING_LIMIT),
    reason: row.reason,
    life: json<WatchLife>(row.life),
    ended: json<Ending>(row.ended),
    stopped: json<WatchStop>(row.stopped),
    seen: row.seen === null ? null : (JSON.parse(row.seen) as string[]),
    baseline: parseReading(row.baseline),
    last,
    armed: row.armed === 1,
    pending: row.pending === 1,
    failures: row.failures,
    saidAt: row.said_at,
    asked: json<WatchAsked>(row.asked),
    untold: json<Untold>(row.untold ?? null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toLook(row: LookRow): WatchLook {
  return {
    id: row.id,
    watchId: row.watch_id,
    at: row.at,
    until: row.until,
    looks: row.looks,
    found: row.found,
    outcome: row.outcome as WatchOutcome,
    reason: row.reason as WatchFailure | null,
    detail: row.detail,
    threadId: row.thread_id,
    held: row.held as WatchLook['held'],
  };
}

/** What the interface gets: the record without what was seen and told. */
export function publicWatch(record: WatchRecord): Watch {
  const {
    seen: _seen,
    baseline: _baseline,
    last: _last,
    armed: _armed,
    pending: _pending,
    failures: _failures,
    saidAt: _saidAt,
    asked: _asked,
    untold: _untold,
    ...watch
  } = record;
  return watch;
}

/** The shortest and longest time between two looks of a watch on this target, in seconds. */
export function paceBounds(target: WatchTarget | null): { min: number; max: number } {
  return { min: WATCH_FLOOR[paceOf(target)], max: WATCH_LONGEST };
}

function everyOf(input: {
  everySeconds?: number | undefined;
  everyMinutes?: number | undefined;
}): number | undefined {
  if (input.everySeconds !== undefined) return input.everySeconds;
  if (input.everyMinutes !== undefined) return input.everyMinutes * 60;
  return undefined;
}

function checkEvery(every: number, target: WatchTarget | null): number {
  const { min, max } = paceBounds(target);
  if (!Number.isInteger(every) || every < min || every > max) {
    throw new WatchError('A watch looks every 1 second to 24 hours (in whole seconds)');
  }
  return every;
}

function checked(patch: WatchPatch): WatchPatch {
  if (patch.instruction !== undefined) {
    const text = patch.instruction.trim();
    if (text === '') throw new WatchError('Say what the agent should do when it changes');
    if (text.length > INSTRUCTION_LIMIT) {
      throw new WatchError(`The instruction is longer than ${INSTRUCTION_LIMIT} characters`);
    }
  }
  if (patch.name !== undefined) {
    const name = patch.name.replace(/\s+/g, ' ').trim();
    if (name === '' || name.length > NAME_LIMIT) {
      throw new WatchError(`A name of 1 to ${NAME_LIMIT} characters`);
    }
  }
  if (patch.reason !== undefined && patch.reason !== null) {
    if (patch.reason.trim() === '') throw new WatchError('Say why the watch exists');
    if (patch.reason.length > REASON_LIMIT * 2) {
      throw new WatchError(`The reason is longer than ${REASON_LIMIT} characters`);
    }
  }
  const perHour = patch.perHour;
  if (perHour != null && (!Number.isInteger(perHour) || perHour < 1)) {
    throw new WatchError('A limit is a whole number of times an hour, 1 or more; or none');
  }
  const quiet = patch.quiet;
  if (
    quiet !== undefined &&
    quiet !== null &&
    (!TIME.test(quiet.from) || !TIME.test(quiet.to) || quiet.from === quiet.to)
  ) {
    throw new WatchError('Quiet hours are two different times of day, like 22:00 and 07:00');
  }
  return patch;
}

/** A watch's name when none was given: the app's, the page's site, the address's site. */
export function defaultName(target: WatchTarget | null, app: ConnectedApp | null): string {
  if (target === null || target.kind === 'app') {
    const base = app?.name ?? 'App';
    return target?.tool == null ? base : `${base} · ${target.tool.replace(/_/g, ' ')}`;
  }
  try {
    return new URL(target.url).hostname.replace(/^www\./, '');
  } catch {
    return target.url.slice(0, NAME_LIMIT);
  }
}

/** What a look learned, saved on the watch (only what is given changes). */
export interface LookedFields {
  readonly at: number;
  readonly seen?: readonly string[];
  readonly last?: Reading;
  readonly baseline?: Reading;
  readonly armed?: boolean;
  readonly pending?: boolean;
  readonly changedAt?: number;
  readonly failures?: number;
  readonly saidAt?: number | null;
  readonly untold?: Untold | null;
}

/** News as kept: readings without the items' contents twice, and a bounded number of items. */
function kept(news: KeptNews): KeptNews {
  const items = (list: readonly Found[]): Found[] =>
    list
      .slice(0, UNTOLD_ITEMS)
      .map(({ id, data }) => ({ id, data: data.slice(0, ITEM_LIMIT + 1) }));
  if (news.kind === 'arrived') return { kind: 'arrived', found: items(news.found) };
  const bare = ({ text, ids }: Reading): Reading => ({ text, ids });
  return { ...news, before: bare(news.before), after: bare(news.after), added: items(news.added) };
}

export class WatchStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(agentId: string | null): WatchRecord[] {
    const rows = (agentId === null
      ? this.#db.prepare('SELECT * FROM agents_watches ORDER BY created_at').all()
      : this.#db
          .prepare('SELECT * FROM agents_watches WHERE agent_id = ? ORDER BY created_at')
          .all(agentId)) as unknown as Row[];
    return rows.map(toWatch);
  }

  get(id: string): WatchRecord | null {
    const row = this.#db.prepare('SELECT * FROM agents_watches WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toWatch(row);
  }

  create(draft: WatchDraft & { readonly name: string }, now: number): WatchRecord {
    checked({
      instruction: draft.instruction,
      name: draft.name,
      ...(draft.reason == null ? {} : { reason: draft.reason }),
      ...(draft.perHour === undefined ? {} : { perHour: draft.perHour }),
      ...(draft.quiet === undefined ? {} : { quiet: draft.quiet }),
    });
    const kind = draft.kind ?? 'app';
    const target = draft.target ?? null;
    if (kind !== 'app' && target?.kind !== kind) throw new WatchError('Say what the watch follows');
    if (kind === 'app' && (draft.appId ?? null) === null) throw new WatchError('Choose an app');
    const every = checkEvery(everyOf(draft) ?? EVERY_DEFAULT[paceOf(target)], target);
    const id = crypto.randomUUID();
    const quiet = draft.quiet ?? null;
    const reason = draft.reason == null ? null : cleanReason(draft.reason);
    this.#db
      .prepare(
        `INSERT INTO agents_watches (id, agent_id, app_id, kind, name, target, test, instruction,
           every_minutes, every_seconds, quiet_from, quiet_to, per_hour, acts_freely, active, seen,
           last_look_at, reason, life, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, ?, ?, ?, ?)`,
      )
      .run(
        id,
        draft.agentId,
        draft.appId ?? '',
        kind,
        draft.name.replace(/\s+/g, ' ').trim(),
        target === null ? null : JSON.stringify(target),
        JSON.stringify(draft.test ?? { kind: 'changes', byDefault: true }),
        draft.instruction.trim(),
        Math.ceil(every / 60),
        every,
        quiet?.from ?? null,
        quiet?.to ?? null,
        // No limit unless one was given (0 is stored for none).
        draft.perHour ?? 0,
        draft.actsFreely === true ? 1 : 0,
        reason,
        draft.life == null ? null : JSON.stringify(draft.life),
        now,
        now,
      );
    return this.get(id) as WatchRecord;
  }

  update(id: string, patch: WatchPatch, now: number): WatchRecord {
    const current = this.#require(id);
    checked(patch);
    const quiet = patch.quiet === undefined ? current.quiet : patch.quiet;
    let target = current.target;
    if (patch.url !== undefined) {
      if (target === null || target.kind === 'app') {
        throw new WatchError('Only a page or an address has an address');
      }
      target = { ...target, url: patch.url };
    }
    const every = checkEvery(everyOf(patch) ?? current.everySeconds, target);
    const test = patch.test ?? current.test;
    const testChanged = JSON.stringify(test) !== JSON.stringify(current.test);
    const reason =
      patch.reason === undefined
        ? current.reason
        : patch.reason === null
          ? null
          : cleanReason(patch.reason);
    const life = patch.life === undefined ? current.life : patch.life;
    this.#db
      .prepare(
        `UPDATE agents_watches SET name = ?, target = ?, test = ?, instruction = ?, every_minutes = ?,
           every_seconds = ?, quiet_from = ?, quiet_to = ?, per_hour = ?, acts_freely = ?,
           reason = ?, life = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        patch.name?.replace(/\s+/g, ' ').trim() ?? current.name,
        target === null ? null : JSON.stringify(target),
        JSON.stringify(test),
        patch.instruction?.trim() ?? current.instruction,
        Math.ceil(every / 60),
        every,
        quiet?.from ?? null,
        quiet?.to ?? null,
        (patch.perHour === undefined ? current.perHour : patch.perHour) ?? 0,
        (patch.actsFreely ?? current.actsFreely) ? 1 : 0,
        reason,
        life === null ? null : JSON.stringify(life),
        now,
        id,
      );
    // A new test or a new address starts from what is there now.
    if (testChanged || patch.url !== undefined) {
      this.#db
        .prepare(
          'UPDATE agents_watches SET baseline = NULL, reading = NULL, armed = 1, pending = 0, untold = NULL WHERE id = ?',
        )
        .run(id);
    }
    return this.get(id) as WatchRecord;
  }

  /**
   * Switches a watch on or off. On again clears a stop (it tries anew) and an
   * end (Start again); the caller checks an end that is still ahead.
   */
  setActive(id: string, active: boolean, now: number): WatchRecord {
    const { untold } = this.#require(id);
    if (active) {
      // What it saw before it stopped is told now, with its tries counted anew.
      const again = untold === null ? null : JSON.stringify({ ...untold, tries: 0, wait: null });
      this.#db
        .prepare(
          `UPDATE agents_watches SET active = 1, stopped = NULL, ended = NULL, failures = 0,
             said_at = NULL, untold = ?, updated_at = ? WHERE id = ?`,
        )
        .run(again, now, id);
    } else {
      // Off by hand: what it saw is not wanted. On again, it compares with what was last told.
      this.#db
        .prepare('UPDATE agents_watches SET active = 0, untold = NULL, updated_at = ? WHERE id = ?')
        .run(now, id);
    }
    return this.get(id) as WatchRecord;
  }

  /** Ends a watch: kept, not looking, with how and why. */
  end(id: string, ending: Ending): WatchRecord {
    this.#require(id);
    this.#db
      .prepare(
        'UPDATE agents_watches SET active = 0, ended = ?, untold = NULL, updated_at = ? WHERE id = ?',
      )
      .run(JSON.stringify(ending), ending.at, id);
    return this.get(id) as WatchRecord;
  }

  /** "Keep it?" was asked about it. */
  setAsked(id: string, asked: WatchAsked): void {
    this.#db
      .prepare('UPDATE agents_watches SET asked = ? WHERE id = ?')
      .run(JSON.stringify(asked), id);
  }

  /** What it follows is a list and nobody chose a test: a new item wakes the agent, nothing else. */
  watchForNewItems(id: string): void {
    this.#db
      .prepare('UPDATE agents_watches SET test = ? WHERE id = ?')
      .run(JSON.stringify({ kind: 'gains' } satisfies WatchTest), id);
  }

  /** A watch stops looking on its own, after failed looks. */
  stop(id: string, stop: WatchStop): WatchRecord {
    this.#db
      .prepare('UPDATE agents_watches SET active = 0, stopped = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(stop), stop.at, id);
    return this.get(id) as WatchRecord;
  }

  /** What a look learned. */
  looked(id: string, fields: LookedFields): void {
    const sets = ['last_look_at = ?'];
    const values: (string | number | null)[] = [fields.at];
    const put = (column: string, value: string | number | null): void => {
      sets.push(`${column} = ?`);
      values.push(value);
    };
    if (fields.seen !== undefined) put('seen', JSON.stringify(fields.seen.slice(-SEEN_LIMIT)));
    if (fields.last !== undefined) put('reading', storedReading(fields.last));
    if (fields.baseline !== undefined) put('baseline', storedReading(fields.baseline));
    if (fields.armed !== undefined) put('armed', fields.armed ? 1 : 0);
    if (fields.pending !== undefined) put('pending', fields.pending ? 1 : 0);
    if (fields.changedAt !== undefined) put('changed_at', fields.changedAt);
    if (fields.failures !== undefined) put('failures', fields.failures);
    if (fields.saidAt !== undefined) put('said_at', fields.saidAt);
    if (fields.untold !== undefined) {
      const { untold } = fields;
      put(
        'untold',
        untold === null ? null : JSON.stringify({ ...untold, news: kept(untold.news) }),
      );
    }
    values.push(id);
    this.#db.prepare(`UPDATE agents_watches SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  }

  remove(id: string): void {
    this.#db.prepare('DELETE FROM agents_watch_looks WHERE watch_id = ?').run(id);
    this.#db.prepare('DELETE FROM agents_watches WHERE id = ?').run(id);
  }

  /** Every watch of an agent, or on an app, goes (the agent or the app was removed). */
  removeWhere(column: 'agent_id' | 'app_id', value: string): WatchRecord[] {
    const gone = this.list(null).filter((w) =>
      column === 'agent_id' ? w.agentId === value : w.appId === value,
    );
    for (const watch of gone) this.remove(watch.id);
    return gone;
  }

  /** Ended watches kept past their days go. */
  sweep(now: number): WatchRecord[] {
    const gone = this.list(null).filter(
      (w) => w.ended !== null && now - w.ended.at > ENDED_KEPT_DAYS * DAY,
    );
    for (const watch of gone) this.remove(watch.id);
    return gone;
  }

  looks(watchId: string, limit: number): WatchLook[] {
    return (
      this.#db
        .prepare('SELECT * FROM agents_watch_looks WHERE watch_id = ? ORDER BY id DESC LIMIT ?')
        .all(watchId, limit) as unknown as LookRow[]
    ).map(toLook);
  }

  /** Wakes in the hour before `now`. */
  wakes(watchId: string, since: number): number {
    const row = this.#db
      .prepare(
        "SELECT COUNT(*) AS n FROM agents_watch_looks WHERE watch_id = ? AND outcome = 'woke' AND at >= ?",
      )
      .get(watchId, since) as { n: number };
    return Number(row.n);
  }

  /** The latest wake, if there was one. */
  lastWake(watchId: string): WatchLook | null {
    const row = this.#db
      .prepare(
        "SELECT * FROM agents_watch_looks WHERE watch_id = ? AND outcome = 'woke' ORDER BY id DESC LIMIT 1",
      )
      .get(watchId) as LookRow | undefined;
    return row === undefined ? null : toLook(row);
  }

  /**
   * Adds a look to the log. A look that ended like the one before (no wake,
   * the same count, the same reason) is folded into it, so a quiet hour is
   * one line, not sixty.
   */
  addLook(
    look: Omit<WatchLook, 'id' | 'until' | 'looks' | 'at'> & { readonly at: number },
  ): WatchLook {
    const last = this.looks(look.watchId, 1)[0];
    const held = look.held ?? null;
    if (
      last !== undefined &&
      look.outcome !== 'woke' &&
      last.outcome === look.outcome &&
      last.found === look.found &&
      last.reason === look.reason &&
      (last.held ?? null) === held
    ) {
      this.#db
        .prepare(
          'UPDATE agents_watch_looks SET until = ?, looks = looks + 1, detail = ? WHERE id = ?',
        )
        .run(look.at, look.detail, last.id);
      return this.looks(look.watchId, 1)[0] as WatchLook;
    }
    this.#db
      .prepare(
        `INSERT INTO agents_watch_looks (watch_id, at, until, looks, found, outcome, reason, detail,
           thread_id, held)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        look.watchId,
        look.at,
        look.at,
        look.found,
        look.outcome,
        look.reason,
        look.detail,
        look.threadId,
        held,
      );
    this.#db
      .prepare(
        `DELETE FROM agents_watch_looks WHERE watch_id = ? AND id NOT IN
           (SELECT id FROM agents_watch_looks WHERE watch_id = ? ORDER BY id DESC LIMIT ?)`,
      )
      .run(look.watchId, look.watchId, LOOKS_KEPT);
    return this.looks(look.watchId, 1)[0] as WatchLook;
  }

  /** A look's entry says how it went on: the turn it woke the agent with did not tell it. */
  amendLook(
    id: number,
    patch: Pick<WatchLook, 'outcome' | 'reason' | 'detail'> & Pick<WatchLook, 'held'>,
  ): WatchLook | null {
    this.#db
      .prepare(
        'UPDATE agents_watch_looks SET outcome = ?, reason = ?, detail = ?, held = ? WHERE id = ?',
      )
      .run(patch.outcome, patch.reason, patch.detail, patch.held ?? null, id);
    const row = this.#db.prepare('SELECT * FROM agents_watch_looks WHERE id = ?').get(id) as
      | LookRow
      | undefined;
    return row === undefined ? null : toLook(row);
  }

  #require(id: string): WatchRecord {
    const watch = this.get(id);
    if (watch === null) throw new WatchError(`No watch ${id}`);
    return watch;
  }
}

// ------------------------------------------------------------- the look

/** Something the app listed, with the id that tells it apart. */
export interface Found {
  readonly id: string;
  /** What the agent is given: the app's own fields, bounded. */
  readonly data: string;
}

const COUNT_FIELDS = [
  'limit',
  'maxresults',
  'max_results',
  'count',
  'pagesize',
  'page_size',
  'top',
];
const QUERY_FIELDS = ['query', 'q', 'search'];
const READ_VERB = /^(list|search|get|find|fetch|recent|query|read)/i;
const ACT_VERB =
  /(send|delete|remove|move|update|create|archive|mark|trash|modify|set|reply|forward|draft|label)/i;
const MAIL_WORD = /(mail|message|email|inbox|thread)/i;

/** The arguments a listing tool is called with; `null` when it needs one this cannot fill. */
function argumentsFor(tool: RemoteTool): Record<string, unknown> | null {
  const schema = (tool.inputSchema ?? {}) as {
    properties?: Record<string, { type?: unknown }>;
    required?: unknown;
  };
  const properties = schema.properties ?? {};
  const required = Array.isArray(schema.required) ? schema.required.map(String) : [];
  const args: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(properties)) {
    const key = name.toLowerCase();
    if (COUNT_FIELDS.includes(key) && (property.type === 'integer' || property.type === 'number')) {
      args[name] = 20;
    }
  }
  for (const name of required) {
    if (name in args) continue;
    if (QUERY_FIELDS.includes(name.toLowerCase())) args[name] = '';
    else return null;
  }
  return args;
}

/**
 * The tool a watch looks with: one that only reads (the server says so, or,
 * when it says nothing, its name only reads), that lists, and that this can
 * call without guessing an argument. Mail words in its name win.
 */
export function chooseLister(
  tools: readonly RemoteTool[],
): { readonly tool: RemoteTool; readonly args: Record<string, unknown> } | null {
  let best: { tool: RemoteTool; args: Record<string, unknown>; score: number } | null = null;
  for (const tool of tools) {
    const readOnly =
      tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true;
    const silent = tool.annotations === undefined;
    if (!readOnly && !(silent && READ_VERB.test(tool.name) && !ACT_VERB.test(tool.name))) continue;
    if (!/^(list|search|recent|query|find)/i.test(tool.name)) continue;
    const args = argumentsFor(tool);
    if (args === null) continue;
    const score =
      (MAIL_WORD.test(tool.name) ? 4 : 0) +
      (/^list/i.test(tool.name) ? 2 : 0) +
      (Object.keys(args).length > 0 ? 1 : 0) +
      (readOnly ? 1 : 0);
    if (best === null || score > best.score) best = { tool, args, score };
  }
  return best === null ? null : { tool: best.tool, args: best.args };
}

const ID_FIELDS = ['id', 'messageId', 'message_id', 'emailId', 'email_id', 'uid', 'threadId'];
const LIST_FIELDS = ['messages', 'emails', 'items', 'results', 'threads', 'data', 'value', 'list'];
const ITEM_LIMIT = 1200;

function listIn(value: unknown, depth = 0): Record<string, unknown>[] | null {
  if (Array.isArray(value)) {
    const objects = value.filter(
      (v): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v),
    );
    return objects.length === value.length ? objects : null;
  }
  if (typeof value !== 'object' || value === null || depth > 2) return null;
  const record = value as Record<string, unknown>;
  for (const key of LIST_FIELDS) {
    const found = listIn(record[key], depth + 1);
    if (found !== null) return found;
  }
  for (const item of Object.values(record)) {
    if (Array.isArray(item)) {
      const found = listIn(item, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

/** What a listing tool returned, as items with ids: its structured content, else its text as JSON. */
export function itemsOf(result: CallResult): Found[] | null {
  let list = result.structured === null ? null : listIn(result.structured);
  if (list === null) {
    for (const part of result.content) {
      if (part.type !== 'text') continue;
      try {
        list = listIn(JSON.parse(part.text) as unknown);
      } catch {}
      if (list !== null) break;
    }
  }
  if (list === null) return null;
  return list.map((item) => {
    const key = ID_FIELDS.find(
      (field) => typeof item[field] === 'string' || typeof item[field] === 'number',
    );
    const text = JSON.stringify(item);
    return {
      id: key === undefined ? text.slice(0, 200) : String(item[key]),
      data: text.length > ITEM_LIMIT ? `${text.slice(0, ITEM_LIMIT)}…` : text,
    };
  });
}

/** Whether a local time of day falls in quiet hours (which may run past midnight). */
export function inQuiet(quiet: Watch['quiet'], at: Date): boolean {
  if (quiet === null) return false;
  const minutes = at.getHours() * 60 + at.getMinutes();
  const [fh, fm] = quiet.from.split(':').map(Number);
  const [th, tm] = quiet.to.split(':').map(Number);
  const from = (fh ?? 0) * 60 + (fm ?? 0);
  const to = (th ?? 0) * 60 + (tm ?? 0);
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

// ------------------------------------------------------------- the runner

/** What a wake tells the agent. */
export type WatchNews =
  /** A mail watch: what arrived since the last look. */
  | { readonly kind: 'arrived'; readonly app: ConnectedApp; readonly found: readonly Found[] }
  /** Any other watch: what it read before and now. */
  | {
      readonly kind: 'changed';
      readonly before: Reading;
      readonly after: Reading;
      /** What changed in one line; `null` for a list, said as a count. */
      readonly line: string | null;
      /** A list's new items, with what each says. */
      readonly added: readonly Found[];
      /** How many items left the list. */
      readonly removed: number;
    };

/** How a wake's turn ended, for what the watch saw. */
export type WakeEnd =
  /** The agent heard it: the turn completed, or the person stopped it or took it off the queue. */
  | { readonly kind: 'told' }
  /** It never got to the agent (the turn ahead did not finish, the agent was paused): again. */
  | { readonly kind: 'again' }
  /** The agent's tool can take no turn now: told as soon as it can. */
  | { readonly kind: 'waits'; readonly wait: ToolWait }
  /** The turn failed: told again at a next look, a few times. */
  | { readonly kind: 'failed'; readonly detail: string | null };

export interface WatchHost {
  readonly store: WatchStore;
  app(appId: string): ConnectedApp | null;
  /** The agent is paused (it takes no message). */
  paused(agentId: string): boolean;
  tools(app: ConnectedApp, signal: AbortSignal): Promise<readonly RemoteTool[]>;
  call(app: ConnectedApp, tool: string, input: unknown, signal: AbortSignal): Promise<CallResult>;
  /**
   * What a site signed in to on the agent's computer lists now (its unread
   * mail), read in that agent's own browser. Absent where there is no browser.
   */
  site?(app: ConnectedApp, signal: AbortSignal): Promise<Found[]>;
  /**
   * What a page, an address or an app's tool reads now (`watch-readers.ts`).
   * Throws a `WatchLookError` (or anything `failure` words). Absent: such
   * watches fail.
   */
  read?(watch: WatchRecord, app: ConnectedApp | null, signal: AbortSignal): Promise<Reading>;
  /**
   * Wakes the agent with what is new: resolves once the message is sent, with
   * its conversation and how the turn it started ended.
   */
  wake(watch: WatchRecord, news: WatchNews): Promise<Sent>;
  /** What the agent's tool makes a turn wait for now (`tool-waits.ts`); `null`: it can take one. */
  waits?(agentId: string): ToolWait | null;
  /** Whether an ask raised in a conversation since then still waits for the person. */
  waiting?(threadId: string, since: number): boolean;
  /** Why a look failed, in the log's terms. */
  failure(error: unknown): { readonly reason: WatchFailure; readonly detail: string | null };
  onLook(look: WatchLook): void;
  onWatch(watch: WatchRecord): void;
  /** It stopped looking on its own after failed looks: tell the person once, with what to do. */
  onStopped?(watch: WatchRecord): void;
  /** It ended (its date came, or it told once). */
  onEnded?(watch: WatchRecord): void;
  /**
   * How much faster than its pace each watch is checked: 1 in the app. A scripted run that
   * cannot wait half an hour (`COMPLOT_TEST_WATCH_PACE`, never in a packaged build) passes
   * more, so ten minutes hold the checks of thirty.
   */
  readonly pace?: number;
  /** It reached its ceiling for the hour: tell the person once. */
  onCeiling?(watch: WatchRecord): void;
  /** An ended watch was kept its days and is gone. */
  onRemoved?(watch: WatchRecord): void;
  /** The page watches looking now: every other watch's page closes. */
  keepPages?(ids: ReadonlySet<string>): void;
}

/** A wake on its way: its conversation, and how its turn ends. */
export interface Sent {
  readonly threadId: string | null;
  readonly done: Promise<WakeEnd>;
}

type Log = (
  outcome: WatchOutcome,
  found: number,
  reason?: WatchFailure | null,
  detail?: string | null,
  threadId?: string | null,
  held?: WatchLook['held'],
) => WatchLook;

/** What a look has to tell, and what the watch learns with it. */
interface Telling {
  readonly news: KeptNews;
  /** How many new items, for the log. */
  readonly found: number;
  /** What changed in one line, for the log. */
  readonly line: string | null;
  /** Saved whatever happens next. */
  readonly learned: Omit<LookedFields, 'at'>;
  /** Saved while a hold or the ceiling keeps the news back. */
  readonly heldBack: Omit<LookedFields, 'at'>;
  /** Saved once the agent was told. */
  readonly told: Omit<LookedFields, 'at'>;
}

/**
 * What was not told is tried again after this long, whatever the watch's own pace; after a second
 * turn that failed, after four times it.
 */
const TELL_AGAIN_MS = 60_000;

const LOOK_MS = 30_000;
/** A page reloaded on every look gets longer: it loads the whole page first. */
const PAGE_LOOK_MS = 45_000;
const HOUR = 60 * 60_000;
/** The longest the runner sleeps between checks (a changed clock is noticed by then). */
const MAX_SLEEP = 60_000;
/** A look is due this much early, so a timer that fires a little soon still looks. */
const SLACK = 1_000;
/** An unreachable network waits longer between looks, doubling up to this (or the watch's own pace). */
const BACKOFF_CAP_MS = 60_000;

function stopReasonOf(reason: WatchFailure): WatchStopReason {
  switch (reason) {
    case 'signedOut':
    case 'lapsed':
      return 'signedOut';
    case 'blocked':
      return 'blocked';
    case 'gone':
      return 'gone';
    default:
      return 'failing';
  }
}

/** A mail watch: what arrives in an app, told item by item, as watches always were. */
export function isMailWatch(watch: Pick<Watch, 'kind' | 'target'>): boolean {
  return (
    watch.kind === 'app' &&
    (watch.target === null || watch.target.kind !== 'app' || watch.target.tool === null)
  );
}

export class WatchRunner {
  readonly #host: WatchHost;
  readonly #clock: SchedulerClock;
  #timer: unknown = null;
  #stopped = true;
  /** The engine stopped for good: turns end with it, and what they were telling stays kept. */
  #over = false;
  /** The system went to sleep (its own power event): nothing is looked at until it wakes. */
  #asleep = false;
  /** When a watch with something to tell looks again, in place of its pace. */
  readonly #again = new Map<string, number>();
  readonly #looking = new Set<string>();
  /** A wake whose turn still works, per watch. */
  readonly #running = new Map<string, { readonly at: number; readonly threadId: string | null }>();
  /** An unreachable network: when the watch may look again, and the wait that got it there. */
  readonly #backoff = new Map<string, { readonly until: number; readonly step: number }>();

  constructor(host: WatchHost, clock: SchedulerClock) {
    this.#host = host;
    this.#clock = clock;
  }

  start(): void {
    this.#stopped = false;
    this.#over = false;
    // What the app closed on before it was told is told now, not at the pace of a daily watch.
    for (const watch of this.#host.store.list(null)) {
      if (watch.untold !== null) this.#again.set(watch.id, 0);
    }
    this.#arm();
  }

  stop(): void {
    this.#over = true;
    this.#halt();
  }

  #halt(): void {
    this.#stopped = true;
    this.#asleep = false;
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** The system is going to sleep: no timer runs and nothing is read until it wakes. */
  suspend(): void {
    if (this.#stopped) return;
    this.#halt();
    this.#asleep = true;
  }

  /**
   * The system woke: every watch looks once now and counts its pace from then. The looks it
   * slept through are not made up, and a network that was gone is tried again at once.
   */
  resume(): void {
    if (!this.#asleep) return;
    this.#asleep = false;
    this.#stopped = false;
    this.#backoff.clear();
    this.#tick(true);
  }

  /** A watch changed: the next check is armed again. */
  changed(): void {
    if (!this.#stopped) this.#arm();
  }

  /** Looks now (a new watch's first look, or a test); the watch after it. */
  async lookNow(id: string): Promise<WatchRecord | null> {
    const watch = this.#host.store.get(id);
    if (watch?.active && watch.ended === null) await this.#look(watch);
    return this.#host.store.get(id);
  }

  /** Whether a wake of this watch is still working. */
  running(id: string): boolean {
    return this.#running.has(id);
  }

  #dueAt(watch: WatchRecord, now: number): number {
    if (watch.lastLookAt === null) return now;
    // The clock went back: look rather than wait for a time that passed.
    if (watch.lastLookAt > now) return now;
    // Something it kept to tell: what its agent's tool waited for is over, or it is time again.
    if (watch.untold !== null) {
      if (watch.untold.wait !== null && this.#waits(watch) === null) return now;
      const again = this.#again.get(watch.id);
      if (again !== undefined) return again;
    }
    const due = watch.lastLookAt + (watch.everySeconds * 1000) / (this.#host.pace ?? 1);
    const backoff = this.#backoff.get(watch.id);
    return backoff === undefined ? due : Math.max(due, backoff.until);
  }

  #arm(): void {
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#stopped) return;
    const all = this.#host.store.list(null);
    this.#host.keepPages?.(
      new Set(
        all.filter((w) => w.kind === 'page' && w.active && w.ended === null).map((w) => w.id),
      ),
    );
    // A watch being looked at is armed again when its look ends.
    const active = all.filter((w) => w.active && w.ended === null && !this.#looking.has(w.id));
    const dated = all.some((w) => w.ended === null && w.life?.kind === 'until');
    const kept = all.some((w) => w.ended !== null);
    if (active.length === 0 && !dated && !kept) return;
    const now = this.#clock.now();
    let wait = MAX_SLEEP;
    for (const watch of active) wait = Math.min(wait, Math.max(0, this.#dueAt(watch, now) - now));
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = null;
      this.#tick();
    }, wait);
  }

  /** Looks at what is due (`all`: every watch, on waking). */
  #tick(all = false): void {
    if (this.#stopped) return;
    const now = this.#clock.now();
    const store = this.#host.store;
    // A date that passed ends its watch: no look, no turn; what it saw before is told first.
    for (const watch of store.list(null)) {
      const telling = this.#looking.has(watch.id) || (watch.active && watch.untold !== null);
      if (watch.ended === null && !telling && datePassed(watch.life, now)) {
        const ended = store.end(watch.id, { at: now, by: 'date', reason: '' });
        this.#host.onWatch(ended);
        this.#host.onEnded?.(ended);
      }
    }
    for (const gone of store.sweep(now)) this.#host.onRemoved?.(gone);
    const due = store
      .list(null)
      .filter(
        (w) =>
          w.active &&
          w.ended === null &&
          !this.#looking.has(w.id) &&
          (all || this.#dueAt(w, now) <= now + SLACK),
      );
    // A look that wakes the agent does not hold the others back.
    for (const watch of due) void this.#look(watch);
    this.#arm();
  }

  /** What holds a wake back now: the last one still running or waiting, or too recent. */
  #hold(watch: WatchRecord, at: number): 'running' | 'waiting' | 'window' | null {
    const running = this.#running.get(watch.id) ?? null;
    const last = this.#host.store.lastWake(watch.id);
    const hold: RunHold | null = heldBy({
      running:
        running === null
          ? null
          : { scheduledFor: running.at, startedAt: running.at, threadId: running.threadId },
      last:
        last === null
          ? null
          : { scheduledFor: last.at, startedAt: last.at, threadId: last.threadId },
      waiting: (threadId, since) => this.#host.waiting?.(threadId, since) ?? false,
    });
    if (hold !== null) return hold.reason;
    // Changes close together are one wake: the ones right after a wake wait out its burst.
    if (
      !isMailWatch(watch) &&
      last !== null &&
      at >= last.at &&
      at - last.at < WAKE_WINDOW_SECONDS * 1000 - SLACK
    ) {
      return 'window';
    }
    return null;
  }

  /** What it kept to tell cannot be told now: tried again soon, however slow the watch is. */
  #soon(watch: WatchRecord, at: number): void {
    if (watch.everySeconds * 1000 > TELL_AGAIN_MS) this.#again.set(watch.id, at + TELL_AGAIN_MS);
  }

  #waits(watch: WatchRecord): ToolWait | null {
    return this.#host.waits?.(watch.agentId) ?? null;
  }

  async #look(watch: WatchRecord): Promise<void> {
    if (this.#looking.has(watch.id)) return;
    this.#looking.add(watch.id);
    this.#again.delete(watch.id);
    const at = this.#clock.now();

    const store = this.#host.store;
    const log: Log = (
      outcome,
      found,
      reason = null,
      detail = null,
      threadId = null,
      held = null,
    ) => {
      const look = store.addLook({
        watchId: watch.id,
        at,
        found,
        outcome,
        reason,
        detail,
        threadId,
        held,
      });
      this.#host.onLook(look);
      return look;
    };
    try {
      if (watch.untold !== null && watch.untold.wait !== null && this.#waits(watch) === null) {
        // The tool can take a turn again: from here the watch goes on at its own pace.
        const untold = { ...watch.untold, wait: null };
        store.looked(watch.id, { at, untold });
        watch = { ...watch, untold };
      }
      if (this.#host.paused(watch.agentId)) {
        store.looked(watch.id, { at });
        log('paused', 0);
        this.#soon(watch, at);
        return;
      }
      if (inQuiet(watch.quiet, new Date(at))) {
        store.looked(watch.id, { at });
        log('quiet', 0);
        this.#soon(watch, at);
        return;
      }
      // Its date passed with something still to tell: it only tells that.
      const read =
        !datePassed(watch.life, at) &&
        (isMailWatch(watch)
          ? await this.#lookForMail(watch, at, log)
          : await this.#lookForChange(watch, at, log));
      if (!read && watch.untold !== null) await this.#tellKept(watch.id, at, log);
    } finally {
      this.#looking.delete(watch.id);
      const after = store.get(watch.id);
      if (after !== null) this.#host.onWatch(after);
      this.changed();
    }
  }

  /** A look that failed: an unreachable network waits longer; anything else counts toward a stop. */
  #failed(
    watch: WatchRecord,
    at: number,
    log: Log,
    reason: WatchFailure,
    detail: string | null,
  ): void {
    const store = this.#host.store;
    if (reason === 'unreachable') {
      const previous = this.#backoff.get(watch.id);
      const cap = Math.max(watch.everySeconds * 1000, BACKOFF_CAP_MS);
      const step = Math.min(
        cap,
        previous === undefined ? watch.everySeconds * 2000 : previous.step * 2,
      );
      this.#backoff.set(watch.id, { until: at + step, step });
      store.looked(watch.id, { at });
      log('failed', 0, reason, detail);
      return;
    }
    this.#backoff.delete(watch.id);
    const failures = watch.failures + 1;
    store.looked(watch.id, { at, failures });
    if (failures < STOP_AFTER_TRIES) {
      log('failed', 0, reason, detail);
      return;
    }
    log('stopped', 0, reason, detail);
    const stopped = store.stop(watch.id, { reason: stopReasonOf(reason), at, detail });
    this.#host.onStopped?.(stopped);
  }

  /**
   * A wake was sent: no second one while its turn works. The look lasts the
   * turn, so the watch looks again only after it (what changed meanwhile is
   * still told: what was told stays the baseline).
   */
  async #sent(watch: WatchRecord, at: number, sent: Sent): Promise<WakeEnd> {
    this.#running.set(watch.id, { at, threadId: sent.threadId });
    try {
      return await sent.done;
    } catch (error) {
      return { kind: 'failed', detail: this.#host.failure(error).detail };
    } finally {
      if (this.#running.get(watch.id)?.at === at) this.#running.delete(watch.id);
    }
  }

  /**
   * Tells the agent what the watch saw, unless something holds it back. It is saved as told only
   * once the turn it started completed; until then it is kept on the watch, from before the turn
   * starts, so an app that closes in the middle of it still tells it.
   */
  async #tell(watch: WatchRecord, at: number, log: Log, telling: Telling): Promise<void> {
    const store = this.#host.store;
    const { news, found, line, learned, heldBack } = telling;
    const tries = watch.untold?.tries ?? 0;
    const held = this.#hold(watch, at);
    if (held !== null) {
      store.looked(watch.id, { at, ...learned, ...heldBack });
      log('held', found, null, line, null, held);
      this.#soon(watch, at);
      return;
    }
    const wait = this.#waits(watch);
    if (wait !== null) {
      store.looked(watch.id, { at, ...learned, ...keeping(watch, news, wait.for) });
      log('held', found, null, line, null, wait.for);
      return;
    }
    if (watch.perHour !== null && store.wakes(watch.id, at - HOUR) >= watch.perHour) {
      const first = watch.saidAt === null && !isMailWatch(watch);
      store.looked(watch.id, {
        at,
        ...learned,
        ...heldBack,
        ...(isMailWatch(watch) ? {} : { saidAt: watch.saidAt ?? at }),
      });
      log('ceiling', found, null, line);
      this.#soon(watch, at);
      const after = first ? store.get(watch.id) : null;
      if (after !== null) this.#host.onCeiling?.(after);
      return;
    }
    const app = watch.appId === null ? null : this.#host.app(watch.appId);
    if (news.kind === 'arrived' && app === null) return;
    store.looked(watch.id, { at, ...learned, untold: { news, tries, wait: null } });
    let sent: Sent;
    try {
      sent = await this.#host.wake(
        watch,
        news.kind === 'arrived' ? { ...news, app: app as ConnectedApp } : news,
      );
    } catch (error) {
      // Not told: the next look tries again with it.
      const failure = this.#host.failure(error);
      log('failed', found, failure.reason, failure.detail);
      this.#soon(watch, at);
      return;
    }
    // Logged as soon as the message is sent, so the ceiling counts a wake still working.
    const woke = log('woke', found, null, line, sent.threadId);
    const end = await this.#sent(watch, at, sent);
    this.#ended(watch, at, telling, woke, end);
  }

  /** The wake's turn ended: what it told is saved as told, or kept to be told again. */
  #ended(
    watch: WatchRecord,
    at: number,
    { news, line, told }: Telling,
    woke: WatchLook,
    end: WakeEnd,
  ): void {
    const store = this.#host.store;
    // The app closes, or the watch went, ended or follows something else since: as it is.
    const now = store.get(watch.id);
    if (this.#over || now === null || now.ended !== null) return;
    const same =
      JSON.stringify([now.target, now.test]) === JSON.stringify([watch.target, watch.test]);
    if (!same) return;
    if (end.kind === 'told') {
      store.looked(watch.id, { at, ...told, untold: null });
      this.#toldOnce(now, at);
      return;
    }
    // Switched off meanwhile: what it saw is not wanted any more.
    if (!now.active && now.stopped === null) return;
    const amend = (patch: Parameters<WatchStore['amendLook']>[1]): void => {
      const look = store.amendLook(woke.id, patch);
      if (look !== null) this.#host.onLook(look);
    };
    const tries = now.untold?.tries ?? 0;
    const later = this.#clock.now() + TELL_AGAIN_MS;
    if (end.kind === 'waits' || end.kind === 'again') {
      const wait = end.kind === 'waits' ? end.wait.for : null;
      store.looked(watch.id, { at, untold: { news, tries, wait } });
      if (wait === null) this.#again.set(watch.id, later);
      amend({ outcome: 'held', reason: null, detail: line, held: wait ?? 'running' });
      return;
    }
    const failed = tries + 1;
    store.looked(watch.id, { at, untold: { news, tries: failed, wait: null } });
    amend({ outcome: 'failed', reason: 'turn', detail: end.detail, held: null });
    if (failed < STOP_AFTER_TRIES) {
      this.#again.set(watch.id, failed === 1 ? later : later + 3 * TELL_AGAIN_MS);
      return;
    }
    const stopped = store.stop(watch.id, {
      reason: 'turns',
      at: this.#clock.now(),
      detail: end.detail,
    });
    this.#host.onStopped?.(stopped);
  }

  /** The look could not read (or its date passed): what was seen before it is told all the same. */
  async #tellKept(id: string, at: number, log: Log): Promise<void> {
    const watch = this.#host.store.get(id);
    const untold = watch?.untold ?? null;
    if (watch === null || untold === null || watch.ended !== null) return;
    const { news } = untold;
    const mail = news.kind === 'arrived';
    await this.#tell(watch, at, log, {
      news,
      found: mail ? news.found.length : Math.max(1, news.added.length),
      line: mail ? null : news.line,
      learned: {},
      heldBack: {},
      told: mail
        ? { seen: seenWith(watch, news.found) }
        : { baseline: news.after, pending: false, saidAt: null },
    });
  }

  /** It told once: a "tell me when" ends now. */
  #toldOnce(watch: WatchRecord, at: number): void {
    if (watch.life?.kind !== 'once') return;
    const ended = this.#host.store.end(watch.id, { at, by: 'ran', reason: '' });
    this.#host.onEnded?.(ended);
  }

  /** Looks for what arrived, and tells it; `false` when the look could not read. */
  async #lookForMail(watch: WatchRecord, at: number, log: Log): Promise<boolean> {
    const store = this.#host.store;
    const app = watch.appId === null ? null : this.#host.app(watch.appId);
    if (app === null) {
      store.looked(watch.id, { at });
      log('failed', 0, 'appGone');
      return false;
    }
    if (app.signIn?.state !== 'connected') {
      store.looked(watch.id, { at });
      log('failed', 0, 'lapsed');
      return false;
    }
    const signal = AbortSignal.timeout(LOOK_MS);
    let found: Found[] | null;
    try {
      if (app.transport.kind === 'site') {
        // A site signed in to on the agent's computer: read in that agent's own browser.
        if (this.#host.site === undefined) throw new Error('A site is read only inside the app');
        found = await this.#host.site(app, signal);
      } else {
        const lister = chooseLister(await this.#host.tools(app, signal));
        if (lister === null) {
          store.looked(watch.id, { at });
          log('failed', 0, 'noLister');
          return false;
        }
        found = itemsOf(await this.#host.call(app, lister.tool.name, lister.args, signal));
        if (found === null) {
          store.looked(watch.id, { at });
          log('failed', 0, 'noLister', `${lister.tool.name} gave no list`);
          return false;
        }
      }
    } catch (error) {
      const failure = this.#host.failure(error);
      store.looked(watch.id, { at });
      log('failed', 0, failure.reason, failure.detail);
      return false;
    }
    if (watch.seen === null) {
      // The first look learns what is already there: only what arrives after it wakes the agent.
      store.looked(watch.id, { at, seen: found.map((item) => item.id).reverse() });
      log('first', found.length);
      return true;
    }
    // What waits to be told is told with what arrived since, also once the app lists it no more.
    const waiting = watch.untold?.news.kind === 'arrived' ? watch.untold.news.found : [];
    const seen = new Set([...watch.seen, ...waiting.map((item) => item.id)]);
    const fresh = found.filter((item) => !seen.has(item.id));
    const all = [...fresh, ...waiting];
    if (all.length === 0) {
      store.looked(watch.id, { at });
      log('nothingNew', 0);
      return true;
    }
    const news: KeptNews = { kind: 'arrived', found: all };
    await this.#tell(watch, at, log, {
      news,
      found: all.length,
      line: null,
      learned: fresh.length > 0 ? { changedAt: at } : {},
      // Not marked as told: the first look after the hold, or the hour, wakes with it.
      heldBack: keeping(watch, news, null),
      told: { seen: seenWith(watch, all) },
    });
    return true;
  }

  /** Looks for a change, and tells it; `false` when the look could not read. */
  async #lookForChange(watch: WatchRecord, at: number, log: Log): Promise<boolean> {
    const store = this.#host.store;
    let app: ConnectedApp | null = null;
    if (watch.kind === 'app') {
      app = watch.appId === null ? null : this.#host.app(watch.appId);
      if (app === null) {
        this.#failed(watch, at, log, 'appGone', null);
        return false;
      }
      if (app.signIn?.state !== 'connected') {
        this.#failed(watch, at, log, 'lapsed', null);
        return false;
      }
    }
    if (this.#host.read === undefined) {
      this.#failed(watch, at, log, 'unreachable', 'Read only inside the app');
      return false;
    }
    const reloads = watch.target?.kind === 'page' && watch.target.reload;
    const signal = AbortSignal.timeout(reloads ? PAGE_LOOK_MS : LOOK_MS);
    let now: Reading;
    try {
      now = await this.#host.read(watch, app, signal);
    } catch (error) {
      const failure = this.#host.failure(error);
      this.#failed(watch, at, log, failure.reason, failure.detail);
      return false;
    }
    this.#backoff.delete(watch.id);
    const count = (reading: Reading) => reading.ids?.length ?? 0;
    if (watch.baseline === null) {
      // The first look learns what is there: only a change after it wakes the agent. A test
      // already true now does not fire until it was false once (the start said so).
      if (watch.test.kind === 'changes' && watch.test.byDefault === true && now.ids !== null) {
        store.watchForNewItems(watch.id);
      }
      store.looked(watch.id, {
        at,
        last: now,
        baseline: now,
        armed: isLevel(watch.test) ? !holds(watch.test, now) : true,
        pending: false,
        failures: 0,
        changedAt: at,
      });
      log('first', count(now));
      return true;
    }
    const verdict = judge(watch.test, watch.baseline, watch.last, now, watch.armed);
    const changed = verdict.changed ? { changedAt: at } : {};
    const untold = watch.untold?.news.kind === 'changed' ? watch.untold.news : null;
    if (!verdict.fires && !watch.pending && untold === null) {
      store.looked(watch.id, { at, last: now, armed: verdict.armed, failures: 0, ...changed });
      log('nothingNew', 0);
      return true;
    }
    const items = new Map((now.items ?? []).map((item) => [item.id, item.data]));
    const seen: Extract<KeptNews, { kind: 'changed' }> = {
      kind: 'changed',
      before: watch.baseline,
      after: now,
      line: changeLine(watch.baseline, now),
      added: verdict.added.map((id) => ({ id, data: items.get(id) ?? id })),
      removed: verdict.removed.length,
    };
    const news = untold === null ? seen : joined(watch, untold, seen, now);
    // Told, a change is measured from what is there now: what went back is not told again.
    await this.#tell(watch, at, log, {
      news,
      found: news.after.ids === null ? 1 : Math.max(1, news.added.length),
      line: news.line,
      learned: {
        last: now,
        armed: verdict.armed,
        // A level test that fired is told even if it turned false while held.
        pending: isLevel(watch.test) ? true : watch.pending,
        failures: 0,
        ...changed,
      },
      heldBack: {},
      told: { baseline: now, pending: false, saidAt: null, changedAt: at },
    });
    return true;
  }
}

/** News kept while it cannot be told; nothing to save when the watch keeps just that already. */
function keeping(
  watch: WatchRecord,
  news: KeptNews,
  wait: Untold['wait'],
): Pick<LookedFields, 'untold'> {
  const { untold } = watch;
  const same =
    untold !== null &&
    untold.wait === wait &&
    JSON.stringify(kept(news)) === JSON.stringify(untold.news);
  return same ? {} : { untold: { news, tries: untold?.tries ?? 0, wait } };
}

/** The ids already told with these (the newest first, as an app lists them). */
function seenWith(watch: WatchRecord, found: readonly Found[]): string[] {
  return [...(watch.seen ?? []), ...found.map((item) => item.id).reverse()];
}

/**
 * What waited to be told, with what is there now: the change up to now, and the new items that
 * already left the list. Back to how it was, what was seen is told as it was seen.
 */
function joined(
  watch: WatchRecord,
  untold: Extract<KeptNews, { kind: 'changed' }>,
  seen: Extract<KeptNews, { kind: 'changed' }>,
  now: Reading,
): Extract<KeptNews, { kind: 'changed' }> {
  const back = isLevel(watch.test)
    ? !holds(watch.test, now)
    : seen.line === null && seen.added.length === 0 && seen.removed === 0;
  if (back) return untold;
  const listed = new Set(seen.added.map((item) => item.id));
  return {
    ...seen,
    added: [...seen.added, ...untold.added.filter((item) => !listed.has(item.id))],
  };
}
