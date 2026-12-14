/**
 * A reply an agent prepared for a mail. The agent fills To, Subject and the
 * text; the app keeps it as a card in the conversation, and nothing is sent
 * until the person presses Send. Then it goes through that app's own send
 * tool, from the host, with the words the card shows (edited or not).
 *
 * The agent cannot send it: `prepare_reply` only stores it, and `send` is
 * reached from the person's press alone (the `agents.sendDraft` method).
 */

import type { ConnectedApp } from '../../shared/agents';
import { lapsedReason, type ReplyDraft, type ReplySource } from '../../shared/presence';
import type { Item, Notice } from '../../shared/sessions';
import type { Database } from '../kernel/database';
import { acts, type RemoteTool } from '../tools/remote';
import { ToolError, type ToolsetDefinition } from '../tools/types';
import { lapsedWords } from './accounts';
import type { CallResult } from './remote-client';
import type { SchedulerClock } from './scheduler';
import { parseWaitOptions, type WaitOptions } from './toolsets';

/** Where the app's send tool takes each part of a reply. */
export interface SendShape {
  readonly tool: string;
  readonly to: string;
  /** The recipient is a list in that tool. */
  readonly toList: boolean;
  readonly subject: string | null;
  readonly body: string;
  /** The field that names the mail it answers, when the tool has one. */
  readonly reply: string | null;
}

const TO = ['to', 'recipient', 'recipients', 'email', 'address'];
const SUBJECT = ['subject', 'title'];
const BODY = ['body', 'text', 'content', 'message'];
const REPLY = ['reply_to', 'in_reply_to', 'replyTo', 'inReplyTo', 'message_id', 'messageId'];

interface Schema {
  readonly properties?: Readonly<Record<string, { readonly type?: unknown }>>;
  readonly required?: readonly string[];
}

/** The app's tool that sends mail, and how a reply fits it; `null` when the app has none that fits. */
export function sendShapeOf(tools: readonly RemoteTool[], replying: boolean): SendShape | null {
  const shapes: SendShape[] = [];
  for (const tool of tools) {
    if (!acts(tool) || !/(send|reply)/i.test(tool.name)) continue;
    const schema = (tool.inputSchema ?? {}) as Schema;
    const props = schema.properties ?? {};
    const pick = (names: readonly string[]) => names.find((name) => name in props) ?? null;
    const to = pick(TO);
    const body = pick(BODY);
    const subject = pick(SUBJECT);
    const reply = pick(REPLY);
    if (to === null || body === null) continue;
    // Every field it requires must be one a reply fills.
    const filled = new Set([to, body, subject, reply].filter((name) => name !== null));
    if ((schema.required ?? []).some((name) => !filled.has(name))) continue;
    shapes.push({
      tool: tool.name,
      to,
      toList: props[to]?.type === 'array',
      subject,
      body,
      reply,
    });
  }
  // Answering a mail: a tool that names the mail answered is the better fit.
  shapes.sort(
    (a, b) =>
      Number(replying && b.reply !== null) - Number(replying && a.reply !== null) ||
      Number(/reply/i.test(b.tool) && replying) - Number(/reply/i.test(a.tool) && replying),
  );
  return shapes[0] ?? null;
}

/** The send tool's input for a reply as the card shows it. */
export function sendInput(
  shape: SendShape,
  reply: { readonly to: string; readonly subject: string; readonly body: string },
  replyTo: string | null,
): Record<string, unknown> {
  const input: Record<string, unknown> = {
    [shape.to]: shape.toList
      ? reply.to
          .split(/[,;]/)
          .map((part) => part.trim())
          .filter((part) => part !== '')
      : reply.to.trim(),
    [shape.body]: reply.body,
  };
  if (shape.subject !== null) input[shape.subject] = reply.subject;
  if (shape.reply !== null && replyTo !== null) input[shape.reply] = replyTo;
  return input;
}

// ------------------------------------------------------------------- store

interface Row {
  id: string;
  agent_id: string;
  thread_id: string;
  item_id: string | null;
  app_id: string;
  app: string;
  tool: string;
  to_addr: string;
  subject: string;
  body: string;
  about: string | null;
  reply: string | null;
  source_item_id: string | null;
  source_kind?: string | null;
  source?: string | null;
  state: string;
  error: string | null;
  created_at: number;
  updated_at: number;
  sent_at: number | null;
}

/** A stored reply with what the card does not show: the tool it goes through. */
export interface DraftRecord extends ReplyDraft {
  readonly shape: SendShape;
  /** The id of the mail it answers, as the app named it. */
  readonly replyTo: string | null;
}

function toRecord(row: Row): DraftRecord {
  const stored = row.reply === null ? null : (JSON.parse(row.reply) as Stored);
  return {
    id: row.id,
    agentId: row.agent_id,
    threadId: row.thread_id,
    itemId: row.item_id,
    appId: row.app_id,
    app: row.app,
    to: row.to_addr,
    subject: row.subject,
    body: row.body,
    about: row.about,
    sourceItemId: row.source_item_id,
    source:
      row.source_kind === 'answer'
        ? { kind: 'answer', by: row.source ?? null }
        : row.source_kind === 'read' && row.source != null
          ? { kind: 'read', what: row.source }
          : null,
    state: row.state as ReplyDraft['state'],
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sentAt: row.sent_at,
    shape: stored?.shape ?? {
      tool: row.tool,
      to: 'to',
      toList: false,
      subject: 'subject',
      body: 'body',
      reply: null,
    },
    replyTo: stored?.replyTo ?? null,
  };
}

interface Stored {
  readonly shape: SendShape;
  readonly replyTo: string | null;
}

/** What the interface gets: the card's words and state, never the tool's fields. */
export function publicDraft(record: DraftRecord): ReplyDraft {
  const { shape: _shape, replyTo: _replyTo, ...draft } = record;
  return draft;
}

export class DraftStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  insert(record: DraftRecord): void {
    this.#db
      .prepare(
        `INSERT INTO agents_drafts (id, agent_id, thread_id, item_id, app_id, app, tool, to_addr,
           subject, body, about, reply, source_item_id, state, error, created_at, updated_at, sent_at,
           source_kind, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.agentId,
        record.threadId,
        record.itemId,
        record.appId,
        record.app,
        record.shape.tool,
        record.to,
        record.subject,
        record.body,
        record.about,
        JSON.stringify({ shape: record.shape, replyTo: record.replyTo } satisfies Stored),
        record.sourceItemId,
        record.state,
        record.error,
        record.createdAt,
        record.updatedAt,
        record.sentAt,
        record.source?.kind ?? null,
        record.source == null
          ? null
          : record.source.kind === 'answer'
            ? record.source.by
            : record.source.what,
      );
  }

  save(record: DraftRecord): void {
    this.#db
      .prepare(
        `UPDATE agents_drafts SET item_id = ?, to_addr = ?, subject = ?, body = ?, state = ?,
           error = ?, updated_at = ?, sent_at = ? WHERE id = ?`,
      )
      .run(
        record.itemId,
        record.to,
        record.subject,
        record.body,
        record.state,
        record.error,
        record.updatedAt,
        record.sentAt,
        record.id,
      );
  }

  get(id: string): DraftRecord | null {
    const row = this.#db.prepare('SELECT * FROM agents_drafts WHERE id = ?').get(id) as
      | Row
      | undefined;
    return row === undefined ? null : toRecord(row);
  }

  list(limit: number): DraftRecord[] {
    return (
      this.#db
        .prepare('SELECT * FROM agents_drafts ORDER BY created_at DESC, rowid DESC LIMIT ?')
        .all(limit) as unknown as Row[]
    ).map(toRecord);
  }

  /** Replies that wait for the person's press. */
  ready(): DraftRecord[] {
    return (
      this.#db
        .prepare(
          "SELECT * FROM agents_drafts WHERE state IN ('ready', 'failed') ORDER BY created_at DESC",
        )
        .all() as unknown as Row[]
    ).map(toRecord);
  }

  /** At startup: a send a previous host started may or may not have gone; the person decides. */
  recover(now: number, error: string): DraftRecord[] {
    const rows = this.#db
      .prepare("SELECT * FROM agents_drafts WHERE state = 'sending'")
      .all() as unknown as Row[];
    this.#db
      .prepare(
        "UPDATE agents_drafts SET state = 'failed', error = ?, updated_at = ? WHERE state = 'sending'",
      )
      .run(error, now);
    return rows.map((row) => ({ ...toRecord(row), state: 'failed', error, updatedAt: now }));
  }
}

// -------------------------------------------------------------------- desk

const LIMITS = { to: 500, subject: 300, body: 20_000, about: 200, replyTo: 300, source: 120 };

export interface DraftHost {
  readonly clock: SchedulerClock;
  readonly db: Database;
  /** The apps this agent may use in this conversation. */
  appsOf(agentId: string, threadId: string): readonly ConnectedApp[];
  app(appId: string): ConnectedApp | null;
  tools(app: ConnectedApp, signal: AbortSignal): Promise<readonly RemoteTool[]>;
  call(app: ConnectedApp, tool: string, input: unknown, signal: AbortSignal): Promise<CallResult>;
  items(threadId: string): readonly Item[];
  /**
   * The latest question asked in this conversation and answered since `since` by the person
   * (`by` null) or by an agent for them (`by` its name); null when none was.
   */
  answeredSince(threadId: string, since: number): { readonly by: string | null } | null;
  note(threadId: string, notice: Notice, replace?: string | null): string | null;
  emit(draft: ReplyDraft): void;
}

export class DraftError extends Error {
  override readonly name = 'DraftError';
}

/** The tool item in a conversation where the mail was read: the original, one click away. */
export function sourceItem(items: readonly Item[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind !== 'tool') continue;
    const name = item.tool.name.toLowerCase();
    if (name.includes('prepare_reply')) continue;
    if (/(read|get|open|fetch)/.test(name) && /(mail|message|email|thread)/.test(name)) {
      return item.id;
    }
  }
  return null;
}

export class DraftDesk {
  readonly store: DraftStore;
  readonly #h: DraftHost;
  readonly #sending = new Set<string>();

  constructor(host: DraftHost) {
    this.#h = host;
    this.store = new DraftStore(host.db);
  }

  start(): void {
    const recovered = this.store.recover(
      this.#h.clock.now(),
      'Complot stopped while it was sending; check the app before sending again',
    );
    for (const record of recovered) this.#changed(record);
  }

  list(limit: number): ReplyDraft[] {
    return this.store.list(limit).map(publicDraft);
  }

  /** An agent prepares a reply: kept as a card; nothing is sent. */
  async prepare(
    agentId: string,
    threadId: string,
    input: {
      readonly app: string;
      readonly to: string;
      readonly subject: string;
      readonly body: string;
      readonly about: string | null;
      readonly replyTo: string | null;
      readonly source?: string | null;
    },
    signal: AbortSignal,
  ): Promise<ReplyDraft> {
    const apps = this.#h.appsOf(agentId, threadId);
    const wanted = input.app.trim().toLowerCase();
    const app =
      apps.find((a) => a.name.toLowerCase() === wanted) ??
      (apps.length === 1 && wanted === '' ? apps[0] : undefined);
    if (app === undefined) {
      const names = apps.map((a) => a.name);
      throw new DraftError(
        names.length === 0
          ? 'No connected app is on for you, so no reply can be prepared'
          : `Name one of your apps: ${names.join(', ')}`,
      );
    }
    const to = input.to.trim();
    const body = input.body.trim();
    if (to === '' || body === '') throw new DraftError('A reply needs who it goes to and its text');
    if (
      to.length > LIMITS.to ||
      input.subject.length > LIMITS.subject ||
      body.length > LIMITS.body
    ) {
      throw new DraftError('The reply is too long for a card');
    }
    const items = this.#h.items(threadId);
    const read = sourceItem(items);
    const source = this.#source(threadId, input.source ?? null, items, read);
    const shape = sendShapeOf(await this.#h.tools(app, signal), input.replyTo !== null);
    if (shape === null) throw new DraftError(`${app.name} has no tool that sends mail`);
    const now = this.#h.clock.now();
    const record: DraftRecord = {
      id: crypto.randomUUID(),
      agentId,
      threadId,
      itemId: null,
      appId: app.id,
      app: app.name,
      to,
      subject: input.subject.trim(),
      body,
      about: input.about === null ? null : input.about.trim().slice(0, LIMITS.about) || null,
      sourceItemId: read,
      source,
      state: 'ready',
      error: null,
      createdAt: now,
      updatedAt: now,
      sentAt: null,
      shape,
      replyTo: input.replyTo === null ? null : input.replyTo.slice(0, LIMITS.replyTo),
    };
    this.store.insert(record);
    const itemId = this.#h.note(threadId, {
      level: 'info',
      code: 'replyDraft',
      text: `Reply to ${to} ready to send`,
      resetsAt: null,
      subject: { kind: 'draft', id: record.id },
    });
    const placed = { ...record, itemId };
    this.store.save(placed);
    this.#changed(placed);
    return publicDraft(placed);
  }

  /**
   * Where the reply's facts come from, as the agent said. "answer" holds only when someone
   * answered since the mail was read: the person's own message, or a question they (or an
   * agent for them) answered; otherwise the reply would state what nobody said, so it is refused.
   */
  #source(
    threadId: string,
    said: string | null,
    items: readonly Item[],
    read: string | null,
  ): ReplySource | null {
    const words = said?.trim() ?? '';
    if (words === '') return null;
    if (!/^(the person'?s |their |your )?answer$/i.test(words)) {
      return { kind: 'read', what: words.slice(0, LIMITS.source) };
    }
    const since = items.find((item) => item.id === read)?.at ?? 0;
    const answered = this.#h.answeredSince(threadId, since);
    if (answered !== null) return { kind: 'answer', by: answered.by };
    // Their own message after the mail was read: their words.
    const told = items.some(
      (item) => item.kind === 'user' && item.at >= since && (item.origin ?? null) === null,
    );
    if (told) return { kind: 'answer', by: null };
    throw new DraftError(
      'The person has not answered anything here since you read that mail. Ask them first, then prepare the reply with their answer.',
    );
  }

  /** The person changes the words before sending. A reply sent stays as it went. */
  edit(id: string, words: { to: string; subject: string; body: string }): ReplyDraft {
    const record = this.#require(id);
    if (record.state === 'sent' || record.state === 'sending') {
      throw new DraftError('This reply was already sent');
    }
    const to = words.to.trim();
    const body = words.body.trim();
    if (to === '' || body === '') throw new DraftError('A reply needs who it goes to and its text');
    if (
      to.length > LIMITS.to ||
      words.subject.length > LIMITS.subject ||
      body.length > LIMITS.body
    ) {
      throw new DraftError('The reply is too long for a card');
    }
    const next: DraftRecord = {
      ...record,
      to,
      subject: words.subject.trim(),
      body,
      updatedAt: this.#h.clock.now(),
    };
    this.store.save(next);
    this.#changed(next);
    return publicDraft(next);
  }

  /**
   * The person's press: the reply goes through the app's own send tool with the card's words.
   * Called from the person's press only (never from a tool an agent can call).
   */
  async send(id: string, signal: AbortSignal): Promise<ReplyDraft> {
    const record = this.#require(id);
    if (record.state === 'sent' || this.#sending.has(id)) return publicDraft(record);
    const app = this.#h.app(record.appId);
    if (app === null) {
      return this.#settle(record, 'failed', `${record.app} is no longer connected`);
    }
    this.#sending.add(id);
    const sending: DraftRecord = {
      ...record,
      state: 'sending',
      error: null,
      updatedAt: this.#h.clock.now(),
    };
    this.store.save(sending);
    this.#changed(sending);
    try {
      const result = await this.#h.call(
        app,
        record.shape.tool,
        sendInput(record.shape, record, record.replyTo),
        signal,
      );
      if (result.isError) {
        return this.#settle(sending, 'failed', textOf(result) ?? `${record.app} did not send it`);
      }
      return this.#settle(sending, 'sent', null);
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      // The words an agent reads ("tell the person …") are said to the person as what happened.
      return this.#settle(
        sending,
        'failed',
        said === lapsedWords(record.app) ? lapsedReason(record.app) : said,
      );
    } finally {
      this.#sending.delete(id);
    }
  }

  #settle(record: DraftRecord, state: 'sent' | 'failed', error: string | null): ReplyDraft {
    const now = this.#h.clock.now();
    const next: DraftRecord = {
      ...record,
      state,
      error: error === null ? null : error.slice(0, 300),
      updatedAt: now,
      sentAt: state === 'sent' ? now : record.sentAt,
    };
    this.store.save(next);
    this.#changed(next);
    return publicDraft(next);
  }

  #require(id: string): DraftRecord {
    const record = this.store.get(id);
    if (record === null) throw new DraftError('That reply is gone');
    return record;
  }

  #changed(record: DraftRecord): void {
    this.#h.emit(publicDraft(record));
  }
}

function textOf(result: CallResult): string | null {
  for (const part of result.content) {
    if (part.type === 'text' && part.text.trim() !== '') return part.text.trim().slice(0, 300);
  }
  return null;
}

// ------------------------------------------------------------------- tools

export interface ReplyToolHost {
  prepareReply(
    agentId: string,
    threadId: string,
    input: {
      readonly app: string;
      readonly to: string;
      readonly subject: string;
      readonly body: string;
      readonly about: string | null;
      readonly replyTo: string | null;
      readonly source: string | null;
    },
    signal: AbortSignal,
  ): Promise<ReplyDraft>;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

/**
 * `complot-replies`: an agent with a mail app prepares a reply for the person to send. It is
 * granted only where an app is on for the agent.
 */
export function repliesToolset(host: ReplyToolHost): ToolsetDefinition<WaitOptions> {
  return {
    id: 'replies',
    instructions:
      'Prepare a reply to a mail for the person. It is kept as a card they read, change and send with one press; you never send it. A reply states only what the mail itself, the person’s own words or something you read says. When it needs a fact or a decision only the person has (is it paid, does Thursday work, yes or no), do not guess and do not write as if you knew: ask the person one question, and prepare the reply after their answer.',
    parseOptions: parseWaitOptions,
    tools: [
      {
        name: 'prepare_reply',
        description:
          'Prepare a reply to a mail you read, for the person to send. Nothing is sent: they read it, may change it and press Send. Use it instead of sending a reply yourself. The reply may state only what the mail itself, the person’s own words or something you read says. When it needs a fact or a decision only the person has (is it paid, does Thursday work, yes or no), do not guess and do not write it as if you knew: ask the person one question first, and prepare the reply after their answer.',
        inputSchema: {
          type: 'object',
          properties: {
            app: {
              type: 'string',
              maxLength: 100,
              description: 'The connected app the mail came from.',
            },
            to: { type: 'string', maxLength: 500 },
            subject: { type: 'string', maxLength: 300 },
            body: {
              type: 'string',
              maxLength: 20_000,
              description: 'The reply, as it would be sent.',
            },
            about: {
              type: 'string',
              maxLength: 200,
              description: 'The mail it answers in a few words: who wrote and about what.',
            },
            reply_to: {
              type: 'string',
              maxLength: 300,
              description: 'The id of the mail it answers, as the app gave it.',
            },
            source: {
              type: 'string',
              maxLength: 120,
              description:
                'Where a fact the reply states comes from: "answer" when it is the person’s answer, or what you read in a few words with who and when ("Ledger’s report of Dec 12"). Leave it out when the reply states no fact.',
            },
          },
          required: ['app', 'to', 'subject', 'body'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        run: async (input, context) => {
          const agentId = context.grant.agentId;
          const threadId = context.grant.threadId;
          if (agentId === null || threadId === null) {
            throw new ToolError('This tool works inside an agent’s conversation');
          }
          try {
            const draft = await host.prepareReply(
              agentId,
              threadId,
              {
                app: text(input.app),
                to: text(input.to),
                subject: text(input.subject),
                body: text(input.body),
                about: textOrNull(input.about),
                replyTo: textOrNull(input.reply_to),
                source: textOrNull(input.source),
              },
              context.signal,
            );
            return `The reply to ${draft.to} is ready as a card for the person. It is not sent: they send it with one press. Do not send it yourself, and do not repeat it in your answer.`;
          } catch (error) {
            if (error instanceof DraftError) throw new ToolError(error.message);
            throw error;
          }
        },
      },
    ],
  };
}
