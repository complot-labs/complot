/**
 * Watches: an agent following something without spending a turn on it. The
 * host looks on its own, every `everySeconds`; only a change (or a test the
 * app runs itself turning true) wakes the agent, under the watch's
 * instruction, at most `perHour` times an hour, never in quiet hours. A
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
 */
import type {
  ConnectedApp,
  RunHold,
  Watch,
  WatchDraft,
  WatchFailure,
  WatchLook,
  WatchOutcome,
  WatchPatch,
} from '../../shared/agents';
import { cleanReason, ENDED_KEPT_DAYS, type Ending, REASON_LIMIT } from '../../shared/routine-life';
import {
  PAGE_WATCHES_PER_AGENT,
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

export const WATCH_DEFAULTS = { everyMinutes: 1, perHour: 6 } as const;
/** How often a watch looks when nothing says, by what it follows (seconds). */
export const EVERY_DEFAULT = { live: 30, reload: 300, address: 300, app: 60 } as const;
/** Watches an agent keeps at once (ended ones are not counted). */
export const WATCHES_PER_AGENT = 10;
const INSTRUCTION_LIMIT = 2000;
const NAME_LIMIT = 80;
const SEEN_LIMIT = 500;
const LOOKS_KEPT = 100;
const DAY = 24 * 60 * 60_000;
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
    perHour: row.per_hour,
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
    throw new WatchError(
      min >= 60
        ? `This watch looks every ${min / 60} minute${min === 60 ? '' : 's'} to 24 hours`
        : `This watch looks every ${min} seconds to 24 hours`,
    );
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
  if (perHour !== undefined && (!Number.isInteger(perHour) || perHour < 1 || perHour > 60)) {
    throw new WatchError('A watch wakes its agent 1 to 60 times an hour');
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
    const mine = this.list(draft.agentId).filter((w) => w.ended === null);
    if (mine.length >= WATCHES_PER_AGENT) {
      throw new WatchError(`At most ${WATCHES_PER_AGENT} watches per agent`);
    }
    if (kind === 'page') this.#checkPages(draft.agentId, null);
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
        JSON.stringify(draft.test ?? { kind: 'changes' }),
        draft.instruction.trim(),
        Math.ceil(every / 60),
        every,
        quiet?.from ?? null,
        quiet?.to ?? null,
        draft.perHour ?? WATCH_DEFAULTS.perHour,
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
        patch.perHour ?? current.perHour,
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
          'UPDATE agents_watches SET baseline = NULL, reading = NULL, armed = 1, pending = 0 WHERE id = ?',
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
    const current = this.#require(id);
    if (active && !current.active && current.kind === 'page') {
      this.#checkPages(current.agentId, id);
    }
    if (active) {
      this.#db
        .prepare(
          `UPDATE agents_watches SET active = 1, stopped = NULL, ended = NULL, failures = 0,
             said_at = NULL, updated_at = ? WHERE id = ?`,
        )
        .run(now, id);
    } else {
      this.#db
        .prepare('UPDATE agents_watches SET active = 0, updated_at = ? WHERE id = ?')
        .run(now, id);
    }
    return this.get(id) as WatchRecord;
  }

  /** Ends a watch: kept, not looking, with how and why. */
  end(id: string, ending: Ending): WatchRecord {
    this.#require(id);
    this.#db
      .prepare('UPDATE agents_watches SET active = 0, ended = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(ending), ending.at, id);
    return this.get(id) as WatchRecord;
  }

  /** "Keep it?" was asked about it. */
  setAsked(id: string, asked: WatchAsked): void {
    this.#db
      .prepare('UPDATE agents_watches SET asked = ? WHERE id = ?')
      .run(JSON.stringify(asked), id);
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

  /** Page watches looking at once, per agent: each keeps a page of its own. */
  #checkPages(agentId: string, except: string | null): void {
    const pages = this.list(agentId).filter(
      (w) => w.kind === 'page' && w.active && w.ended === null && w.id !== except,
    );
    if (pages.length >= PAGE_WATCHES_PER_AGENT) {
      throw new WatchError(
        `An agent watches at most ${PAGE_WATCHES_PER_AGENT} pages at once. Stop one first.`,
      );
    }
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
   * its conversation and the end of the turn it started.
   */
  wake(
    watch: WatchRecord,
    news: WatchNews,
  ): Promise<{ readonly threadId: string | null; readonly done: Promise<unknown> }>;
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
  /** The system went to sleep (its own power event): nothing is looked at until it wakes. */
  #asleep = false;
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
    this.#arm();
  }

  stop(): void {
    this.#stopped = true;
    this.#asleep = false;
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** The system is going to sleep: no timer runs and nothing is read until it wakes. */
  suspend(): void {
    if (this.#stopped) return;
    this.stop();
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
    // A date that passed ends its watch: no look, no turn.
    for (const watch of store.list(null)) {
      if (watch.ended === null && datePassed(watch.life, now)) {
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
    // Changes close together are one wake: the ones after a wake wait out its minute.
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

  async #look(watch: WatchRecord): Promise<void> {
    if (this.#looking.has(watch.id)) return;
    this.#looking.add(watch.id);
    const at = this.#clock.now();
    const store = this.#host.store;
    const log = (
      outcome: WatchOutcome,
      found: number,
      reason: WatchFailure | null = null,
      detail: string | null = null,
      threadId: string | null = null,
      held: WatchLook['held'] = null,
    ): void => {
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
    };
    try {
      if (this.#host.paused(watch.agentId)) {
        store.looked(watch.id, { at });
        log('paused', 0);
        return;
      }
      if (inQuiet(watch.quiet, new Date(at))) {
        store.looked(watch.id, { at });
        log('quiet', 0);
        return;
      }
      if (isMailWatch(watch)) await this.#lookForMail(watch, at, log);
      else await this.#lookForChange(watch, at, log);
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
    log: (o: WatchOutcome, f: number, r?: WatchFailure | null, d?: string | null) => void,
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
  async #sent(
    watch: WatchRecord,
    at: number,
    sent: { threadId: string | null; done: Promise<unknown> },
  ): Promise<void> {
    this.#running.set(watch.id, { at, threadId: sent.threadId });
    try {
      await sent.done.catch(() => undefined);
    } finally {
      if (this.#running.get(watch.id)?.at === at) this.#running.delete(watch.id);
    }
  }

  /** It told once: a "tell me when" ends now. */
  #toldOnce(watch: WatchRecord, at: number): void {
    if (watch.life?.kind !== 'once') return;
    const ended = this.#host.store.end(watch.id, { at, by: 'ran', reason: '' });
    this.#host.onEnded?.(ended);
  }

  async #lookForMail(
    watch: WatchRecord,
    at: number,
    log: (
      o: WatchOutcome,
      f: number,
      r?: WatchFailure | null,
      d?: string | null,
      t?: string | null,
      h?: WatchLook['held'],
    ) => void,
  ): Promise<void> {
    const store = this.#host.store;
    const app = watch.appId === null ? null : this.#host.app(watch.appId);
    if (app === null) {
      store.looked(watch.id, { at });
      log('failed', 0, 'appGone');
      return;
    }
    if (app.signIn?.state !== 'connected') {
      store.looked(watch.id, { at });
      log('failed', 0, 'lapsed');
      return;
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
          return;
        }
        found = itemsOf(await this.#host.call(app, lister.tool.name, lister.args, signal));
        if (found === null) {
          store.looked(watch.id, { at });
          log('failed', 0, 'noLister', `${lister.tool.name} gave no list`);
          return;
        }
      }
    } catch (error) {
      const failure = this.#host.failure(error);
      store.looked(watch.id, { at });
      log('failed', 0, failure.reason, failure.detail);
      return;
    }
    if (watch.seen === null) {
      // The first look learns what is already there: only what arrives after it wakes the agent.
      store.looked(watch.id, { at, seen: found.map((item) => item.id).reverse() });
      log('first', found.length);
      return;
    }
    const seen = new Set(watch.seen);
    const fresh = found.filter((item) => !seen.has(item.id));
    if (fresh.length === 0) {
      store.looked(watch.id, { at });
      log('nothingNew', 0);
      return;
    }
    const held = this.#hold(watch, at);
    if (held !== null) {
      // Not marked as told: the first look after the hold wakes with it.
      store.looked(watch.id, { at, changedAt: at });
      log('held', fresh.length, null, null, null, held);
      return;
    }
    if (store.wakes(watch.id, at - HOUR) >= watch.perHour) {
      // What it found is not marked as told: the first look after the hour wakes with it.
      store.looked(watch.id, { at, changedAt: at });
      log('ceiling', fresh.length);
      return;
    }
    let sent: { readonly threadId: string | null; readonly done: Promise<unknown> };
    try {
      sent = await this.#host.wake(watch, { kind: 'arrived', app, found: fresh });
    } catch (error) {
      // Not told: the next look tries again with it.
      const failure = this.#host.failure(error);
      store.looked(watch.id, { at });
      log('failed', fresh.length, failure.reason, failure.detail);
      return;
    }
    store.looked(watch.id, {
      at,
      seen: [...watch.seen, ...fresh.map((item) => item.id).reverse()],
      changedAt: at,
    });
    // Logged as soon as the message is sent, so the ceiling counts a wake still working.
    log('woke', fresh.length, null, null, sent.threadId);
    this.#toldOnce(watch, at);
    await this.#sent(watch, at, sent);
  }

  async #lookForChange(
    watch: WatchRecord,
    at: number,
    log: (
      o: WatchOutcome,
      f: number,
      r?: WatchFailure | null,
      d?: string | null,
      t?: string | null,
      h?: WatchLook['held'],
    ) => void,
  ): Promise<void> {
    const store = this.#host.store;
    let app: ConnectedApp | null = null;
    if (watch.kind === 'app') {
      app = watch.appId === null ? null : this.#host.app(watch.appId);
      if (app === null) {
        this.#failed(watch, at, log, 'appGone', null);
        return;
      }
      if (app.signIn?.state !== 'connected') {
        this.#failed(watch, at, log, 'lapsed', null);
        return;
      }
    }
    if (this.#host.read === undefined) {
      this.#failed(watch, at, log, 'unreachable', 'Read only inside the app');
      return;
    }
    const reloads = watch.target?.kind === 'page' && watch.target.reload;
    const signal = AbortSignal.timeout(reloads ? PAGE_LOOK_MS : LOOK_MS);
    let now: Reading;
    try {
      now = await this.#host.read(watch, app, signal);
    } catch (error) {
      const failure = this.#host.failure(error);
      this.#failed(watch, at, log, failure.reason, failure.detail);
      return;
    }
    this.#backoff.delete(watch.id);
    const count = (reading: Reading) => reading.ids?.length ?? 0;
    if (watch.baseline === null) {
      // The first look learns what is there: only a change after it wakes the agent. A test
      // already true now does not fire until it was false once (the start said so).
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
      return;
    }
    const verdict = judge(watch.test, watch.baseline, watch.last, now, watch.armed);
    const changed = verdict.changed ? { changedAt: at } : {};
    if (!verdict.fires && !watch.pending) {
      store.looked(watch.id, { at, last: now, armed: verdict.armed, failures: 0, ...changed });
      log('nothingNew', 0);
      return;
    }
    const line = changeLine(watch.baseline, now);
    const found = now.ids === null ? 1 : Math.max(1, verdict.added.length);
    // A level test that fired is told even if it turned false while held.
    const pending = isLevel(watch.test) ? true : watch.pending;
    const held = this.#hold(watch, at);
    if (held !== null) {
      store.looked(watch.id, {
        at,
        last: now,
        armed: verdict.armed,
        pending,
        failures: 0,
        ...changed,
      });
      log('held', found, null, line, null, held);
      return;
    }
    if (store.wakes(watch.id, at - HOUR) >= watch.perHour) {
      store.looked(watch.id, {
        at,
        last: now,
        armed: verdict.armed,
        pending,
        failures: 0,
        saidAt: watch.saidAt ?? at,
        ...changed,
      });
      log('ceiling', found, null, line);
      if (watch.saidAt === null) {
        const after = store.get(watch.id);
        if (after !== null) this.#host.onCeiling?.(after);
      }
      return;
    }
    const items = new Map((now.items ?? []).map((item) => [item.id, item.data]));
    let sent: { readonly threadId: string | null; readonly done: Promise<unknown> };
    try {
      sent = await this.#host.wake(watch, {
        kind: 'changed',
        before: watch.baseline,
        after: now,
        line,
        added: verdict.added.map((id) => ({ id, data: items.get(id) ?? id })),
        removed: verdict.removed.length,
      });
    } catch (error) {
      // Not told: the next look tries again with it (what was told stays the baseline).
      const failure = this.#host.failure(error);
      store.looked(watch.id, { at, last: now, armed: verdict.armed, pending, ...changed });
      log('failed', found, failure.reason, failure.detail);
      return;
    }
    store.looked(watch.id, {
      at,
      last: now,
      baseline: now,
      armed: verdict.armed,
      pending: false,
      failures: 0,
      saidAt: null,
      changedAt: at,
    });
    log('woke', found, null, line, sent.threadId);
    this.#toldOnce(watch, at);
    await this.#sent(watch, at, sent);
  }
}
