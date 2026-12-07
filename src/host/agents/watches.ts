/**
 * Watches: an agent watching a connected app (a mail account). The host
 * looks on its own, every `everyMinutes`, by calling one of the app's own
 * read-only tools: no turn is spent while nothing is new. Only what arrived
 * since the last look wakes the agent, under the watch's instruction, at most
 * `perHour` times an hour, never in quiet hours. A computer that slept looks
 * once when it wakes, not once per missed minute: a look always covers
 * everything since the one before. A site signed in to on the agent's
 * computer is looked at in that agent's own browser instead (`sites.ts`).
 */
import type {
  ConnectedApp,
  Watch,
  WatchDraft,
  WatchFailure,
  WatchLook,
  WatchOutcome,
  WatchPatch,
} from '../../shared/agents';
import type { Database } from '../kernel/database';
import type { RemoteTool } from '../tools/remote';
import type { CallResult } from './remote-client';
import type { SchedulerClock } from './scheduler';

export interface WatchRecord extends Watch {
  /** Ids already told (newest last); `null` before the first look. */
  readonly seen: readonly string[] | null;
}

interface Row {
  id: string;
  agent_id: string;
  app_id: string;
  instruction: string;
  every_minutes: number;
  quiet_from: string | null;
  quiet_to: string | null;
  per_hour: number;
  acts_freely: number;
  active: number;
  seen: string | null;
  last_look_at: number | null;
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
}

export const WATCH_DEFAULTS = { everyMinutes: 1, perHour: 6 } as const;
export const WATCHES_PER_AGENT = 10;
const INSTRUCTION_LIMIT = 2000;
const SEEN_LIMIT = 500;
const LOOKS_KEPT = 100;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export class WatchError extends Error {
  override readonly name = 'WatchError';
}

function toWatch(row: Row): WatchRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    appId: row.app_id,
    instruction: row.instruction,
    everyMinutes: row.every_minutes,
    quiet:
      row.quiet_from === null || row.quiet_to === null
        ? null
        : { from: row.quiet_from, to: row.quiet_to },
    perHour: row.per_hour,
    actsFreely: row.acts_freely === 1,
    active: row.active === 1,
    lastLookAt: row.last_look_at,
    seen: row.seen === null ? null : (JSON.parse(row.seen) as string[]),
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
  };
}

/** What the interface gets: the record without what was seen. */
export function publicWatch(record: WatchRecord): Watch {
  const { seen: _seen, ...watch } = record;
  return watch;
}

function checked(patch: WatchPatch): WatchPatch {
  if (patch.instruction !== undefined) {
    const text = patch.instruction.trim();
    if (text === '') throw new WatchError('Say what the agent should do with what arrives');
    if (text.length > INSTRUCTION_LIMIT) {
      throw new WatchError(`The instruction is longer than ${INSTRUCTION_LIMIT} characters`);
    }
  }
  const every = patch.everyMinutes;
  if (every !== undefined && (!Number.isInteger(every) || every < 1 || every > 60)) {
    throw new WatchError('A watch looks every 1 to 60 minutes');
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

  create(draft: WatchDraft, now: number): WatchRecord {
    checked({ ...draft, instruction: draft.instruction });
    if (this.list(draft.agentId).length >= WATCHES_PER_AGENT) {
      throw new WatchError(`At most ${WATCHES_PER_AGENT} watches per agent`);
    }
    const id = crypto.randomUUID();
    const quiet = draft.quiet ?? null;
    this.#db
      .prepare(
        `INSERT INTO agents_watches (id, agent_id, app_id, instruction, every_minutes, quiet_from,
           quiet_to, per_hour, acts_freely, active, seen, last_look_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        draft.agentId,
        draft.appId,
        draft.instruction.trim(),
        draft.everyMinutes ?? WATCH_DEFAULTS.everyMinutes,
        quiet?.from ?? null,
        quiet?.to ?? null,
        draft.perHour ?? WATCH_DEFAULTS.perHour,
        draft.actsFreely === true ? 1 : 0,
        now,
        now,
      );
    return this.get(id) as WatchRecord;
  }

  update(id: string, patch: WatchPatch, now: number): WatchRecord {
    const current = this.#require(id);
    checked(patch);
    const quiet = patch.quiet === undefined ? current.quiet : patch.quiet;
    this.#db
      .prepare(
        `UPDATE agents_watches SET instruction = ?, every_minutes = ?, quiet_from = ?, quiet_to = ?,
           per_hour = ?, acts_freely = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        patch.instruction?.trim() ?? current.instruction,
        patch.everyMinutes ?? current.everyMinutes,
        quiet?.from ?? null,
        quiet?.to ?? null,
        patch.perHour ?? current.perHour,
        (patch.actsFreely ?? current.actsFreely) ? 1 : 0,
        now,
        id,
      );
    return this.get(id) as WatchRecord;
  }

  setActive(id: string, active: boolean, now: number): WatchRecord {
    this.#require(id);
    this.#db
      .prepare('UPDATE agents_watches SET active = ?, updated_at = ? WHERE id = ?')
      .run(active ? 1 : 0, now, id);
    return this.get(id) as WatchRecord;
  }

  /** What a look learned: the ids now told, when it looked. */
  looked(id: string, seen: readonly string[] | null, at: number): void {
    this.#db
      .prepare(`UPDATE agents_watches SET seen = COALESCE(?, seen), last_look_at = ? WHERE id = ?`)
      .run(seen === null ? null : JSON.stringify(seen.slice(-SEEN_LIMIT)), at, id);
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

  /**
   * Adds a look to the log. A look that ended like the one before (no wake,
   * the same count, the same reason) is folded into it, so a quiet hour is
   * one line, not sixty.
   */
  addLook(
    look: Omit<WatchLook, 'id' | 'until' | 'looks' | 'at'> & { readonly at: number },
  ): WatchLook {
    const last = this.looks(look.watchId, 1)[0];
    if (
      last !== undefined &&
      look.outcome !== 'woke' &&
      last.outcome === look.outcome &&
      last.found === look.found &&
      last.reason === look.reason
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
        `INSERT INTO agents_watch_looks (watch_id, at, until, looks, found, outcome, reason, detail, thread_id)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`,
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
      );
    this.#db
      .prepare(
        `DELETE FROM agents_watch_looks WHERE watch_id = ? AND id NOT IN
           (SELECT id FROM agents_watch_looks WHERE watch_id = ? ORDER BY id DESC LIMIT ?)`,
      )
      .run(look.watchId, look.watchId, LOOKS_KEPT);
    return this.looks(look.watchId, 1)[0] as WatchLook;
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
   * Wakes the agent with what is new: resolves once the message is sent, with
   * its conversation and the end of the turn it started.
   */
  wake(
    watch: WatchRecord,
    app: ConnectedApp,
    found: readonly Found[],
  ): Promise<{ readonly threadId: string | null; readonly done: Promise<unknown> }>;
  /** Why a call failed, in the log's terms. */
  failure(error: unknown): { readonly reason: WatchFailure; readonly detail: string | null };
  onLook(look: WatchLook): void;
  onWatch(watch: WatchRecord): void;
}

const LOOK_MS = 30_000;
const HOUR = 60 * 60_000;
/** The longest the runner sleeps between checks (a changed clock is noticed by then). */
const MAX_SLEEP = 60_000;
/** A look is due this much early, so a timer that fires a little soon still looks. */
const SLACK = 1_000;

export class WatchRunner {
  readonly #host: WatchHost;
  readonly #clock: SchedulerClock;
  #timer: unknown = null;
  #stopped = true;
  readonly #looking = new Set<string>();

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
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** A watch changed: the next check is armed again. */
  changed(): void {
    if (!this.#stopped) this.#arm();
  }

  /** Looks now (a new watch's first look, or a test). */
  async lookNow(id: string): Promise<void> {
    const watch = this.#host.store.get(id);
    if (watch !== null) await this.#look(watch);
  }

  #arm(): void {
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#stopped) return;
    // A watch being looked at is armed again when its look ends.
    const active = this.#host.store.list(null).filter((w) => w.active && !this.#looking.has(w.id));
    if (active.length === 0) return;
    const now = this.#clock.now();
    let wait = MAX_SLEEP;
    for (const watch of active) {
      const due = watch.lastLookAt === null ? now : watch.lastLookAt + watch.everyMinutes * 60_000;
      wait = Math.min(wait, Math.max(0, due - now));
    }
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = null;
      this.#tick();
    }, wait);
  }

  #tick(): void {
    if (this.#stopped) return;
    const now = this.#clock.now();
    const due = this.#host.store.list(null).filter(
      (w) =>
        w.active &&
        !this.#looking.has(w.id) &&
        (w.lastLookAt === null ||
          now - w.lastLookAt >= w.everyMinutes * 60_000 - SLACK ||
          // The clock went back: look rather than wait for a time that passed.
          w.lastLookAt > now),
    );
    // A look that wakes the agent lasts its turn: the others do not wait for it.
    for (const watch of due) void this.#look(watch);
    this.#arm();
  }

  async #look(watch: WatchRecord): Promise<void> {
    if (this.#looking.has(watch.id)) return;
    this.#looking.add(watch.id);
    const at = this.#clock.now();
    const log = (
      outcome: WatchOutcome,
      found: number,
      reason: WatchFailure | null = null,
      detail: string | null = null,
      threadId: string | null = null,
    ): void => {
      const look = this.#host.store.addLook({
        watchId: watch.id,
        at,
        found,
        outcome,
        reason,
        detail,
        threadId,
      });
      this.#host.onLook(look);
    };
    try {
      if (this.#host.paused(watch.agentId)) {
        this.#host.store.looked(watch.id, null, at);
        log('paused', 0);
        return;
      }
      if (inQuiet(watch.quiet, new Date(at))) {
        this.#host.store.looked(watch.id, null, at);
        log('quiet', 0);
        return;
      }
      const app = this.#host.app(watch.appId);
      if (app === null) {
        this.#host.store.looked(watch.id, null, at);
        log('failed', 0, 'appGone');
        return;
      }
      if (app.signIn?.state !== 'connected') {
        this.#host.store.looked(watch.id, null, at);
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
            this.#host.store.looked(watch.id, null, at);
            log('failed', 0, 'noLister');
            return;
          }
          found = itemsOf(await this.#host.call(app, lister.tool.name, lister.args, signal));
          if (found === null) {
            this.#host.store.looked(watch.id, null, at);
            log('failed', 0, 'noLister', `${lister.tool.name} gave no list`);
            return;
          }
        }
      } catch (error) {
        const failure = this.#host.failure(error);
        this.#host.store.looked(watch.id, null, at);
        log('failed', 0, failure.reason, failure.detail);
        return;
      }
      if (watch.seen === null) {
        // The first look learns what is already there: only what arrives after it wakes the agent.
        this.#host.store.looked(watch.id, found.map((item) => item.id).reverse(), at);
        log('first', found.length);
        return;
      }
      const seen = new Set(watch.seen);
      const fresh = found.filter((item) => !seen.has(item.id));
      if (fresh.length === 0) {
        this.#host.store.looked(watch.id, null, at);
        log('nothingNew', 0);
        return;
      }
      if (this.#host.store.wakes(watch.id, at - HOUR) >= watch.perHour) {
        // What it found is not marked as told: the first look after the hour wakes with it.
        this.#host.store.looked(watch.id, null, at);
        log('ceiling', fresh.length);
        return;
      }
      let sent: { readonly threadId: string | null; readonly done: Promise<unknown> };
      try {
        sent = await this.#host.wake(watch, app, fresh);
      } catch (error) {
        // Not told: the next look tries again with it.
        const failure = this.#host.failure(error);
        this.#host.store.looked(watch.id, null, at);
        log('failed', fresh.length, failure.reason, failure.detail);
        return;
      }
      this.#host.store.looked(
        watch.id,
        [...watch.seen, ...fresh.map((item) => item.id).reverse()],
        at,
      );
      // Logged as soon as the message is sent, so the ceiling counts a wake still working.
      log('woke', fresh.length, null, null, sent.threadId);
      // No second wake while this one works: the next look comes after its turn.
      await sent.done.catch(() => undefined);
    } finally {
      this.#looking.delete(watch.id);
      const after = this.#host.store.get(watch.id);
      if (after !== null) this.#host.onWatch(after);
      this.changed();
    }
  }
}
