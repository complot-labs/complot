/**
 * A mailbox through the app's own small mail connector: the service's own
 * IMAP and SMTP servers, signed in with an app password the person made on
 * the service's own page (`CatalogApp.mail`, Gmail). Like a store's
 * connector (`shopify.ts`), it is the app's own: no tool server stands
 * between the agent and the mailbox.
 *
 * Seven tools, each one small read or one change. Reading never asks;
 * sending, replying, marking read and archiving act, so the hub asks the
 * person first, by the room's level, as for any app's acting tool. A message
 * is named by its lasting id in the service (Gmail's X-GM-MSGID), the same in
 * every mailbox, so a watch's items and a reply's draft name the same mail.
 * Attachments are named with their sizes when a message is read; sending one
 * is left out, since a call carries no folder of the agent's to take it from.
 *
 * Each call opens one connection, signs in, does its one thing and signs
 * out: nothing stays open between calls, nothing runs on its own, and the
 * libraries load on the first call, never at the host's start. The app
 * password is read when a call needs it and goes only to the service's own
 * servers over TLS (a test's stand-in on this computer is the one exception).
 * Both libraries' logs are off, and no error, result or prompt carries it:
 * a failure is said in this file's own words, never in the server's.
 *
 * Libraries: imapflow (MIT), nodemailer (MIT-0), mailparser (MIT).
 */
import type { FetchMessageObject, FetchQueryObject, ImapFlow } from 'imapflow';
import type { AddressObject, ParsedMail } from 'mailparser';
import type { AppMailFailure, ConnectedApp } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import type { RemoteTool } from '../tools/remote';
import type { CallResult } from './remote-client';

/** Where a mailbox's servers are reached: the service's own, or a stand-in a test gives. */
export interface MailServers {
  readonly imap: { readonly host: string; readonly port: number };
  readonly smtp: { readonly host: string; readonly port: number };
  /** TLS from the first byte, as the service's own servers speak; only a stand-in on this computer may not. */
  readonly tls: boolean;
}

export class MailError extends Error {
  override readonly name = 'MailError';
  readonly reason: AppMailFailure;

  constructor(reason: AppMailFailure, message: string) {
    super(message);
    this.reason = reason;
  }
}

/** The failures that mean the app password no longer works: the mailbox lapsed. */
export const MAIL_LAPSES: ReadonlySet<AppMailFailure> = new Set([
  'refused',
  'appPassword',
  'imapOff',
  'webLogin',
]);

export interface MailOptions {
  /** How long a server may take to answer one step. */
  readonly timeoutMs?: number;
}

const STEP_MS = 20_000;
const LIST_MAX = 25;
const IDS_MAX = 25;
const TEXT_MAX = 20_000;
const BODY_MAX = 100_000;
const RECIPIENTS_MAX = 50;

/** The mailbox of an app connected through the mail connector: its service and address. */
export function mailOf(
  app: ConnectedApp,
): { readonly service: string; readonly address: string } | null {
  const transport = app.transport;
  if (transport.kind !== 'key' || transport.service === null) return null;
  if (transport.account === undefined) return null;
  if (catalogApp(transport.service)?.mail === undefined) return null;
  return { service: transport.service, address: transport.account };
}

/** A listed service's own servers, over TLS. */
export function serversOf(service: string): MailServers | null {
  const mail = catalogApp(service)?.mail;
  return mail === undefined ? null : { imap: mail.imap, smtp: mail.smtp, tls: true };
}

const ADDRESS = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;

/** A mail address as typed, trimmed; `null` for anything that is not one. */
export function mailAddress(value: string): string | null {
  const text = value.trim();
  return text.length <= 254 && ADDRESS.test(text) ? text : null;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

// --------------------------------------------------------------- libraries

interface Libraries {
  readonly ImapFlow: typeof import('imapflow').ImapFlow;
  readonly createTransport: typeof import('nodemailer').createTransport;
  readonly simpleParser: typeof import('mailparser').simpleParser;
}

let loading: Promise<Libraries> | null = null;

/** The three libraries, loaded on the first call and kept. */
function libraries(): Promise<Libraries> {
  loading ??= Promise.all([import('imapflow'), import('nodemailer'), import('mailparser')]).then(
    ([imap, smtp, parser]) => ({
      ImapFlow: imap.ImapFlow,
      createTransport: smtp.createTransport,
      simpleParser: parser.simpleParser,
    }),
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

// ------------------------------------------------------------------ tools

type Input = Record<string, unknown>;

/** What a tool reaches the mailbox through. */
interface Box {
  /** One signed-in connection for `work`, signed out after. */
  session<T>(work: (client: ImapFlow) => Promise<T>): Promise<T>;
  /** Sends one message from the mailbox's own address. */
  send(message: Outgoing): Promise<{ readonly id: string; readonly accepted: readonly string[] }>;
  parse(source: Buffer): Promise<ParsedMail>;
  readonly address: string;
}

interface Outgoing {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly inReplyTo: string | null;
  readonly references: readonly string[];
}

interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly acts: boolean;
  readonly schema: Record<string, unknown>;
  run(box: Box, input: Input): Promise<unknown>;
}

const object = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const LIMIT = {
  type: 'integer',
  minimum: 1,
  maximum: LIST_MAX,
  description: 'How many, at most 25 (newest first)',
};
const ID = {
  type: 'string',
  description: 'A message’s id, as find_messages or list_messages give it',
};
const IDS = {
  type: 'array',
  items: ID,
  minItems: 1,
  maxItems: IDS_MAX,
  description: 'Message ids, at most 25',
};
const ADDRESSES = (what: string) => ({
  type: 'array',
  items: { type: 'string' },
  maxItems: RECIPIENTS_MAX,
  description: what,
});

const limitOf = (input: Input): number => {
  const n = Number(input.limit ?? 10);
  return Number.isInteger(n) ? Math.min(Math.max(n, 1), LIST_MAX) : 10;
};

const idOf = (value: unknown, field = 'id'): string => {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  if (!/^\d{1,20}$/.test(text)) throw new Error(`${field} must be a message id`);
  return text;
};

const idsOf = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw new Error('ids must list message ids');
  if (value.length > IDS_MAX) throw new Error(`ids holds at most ${IDS_MAX}`);
  return [...new Set(value.map((one) => idOf(one, 'ids')))];
};

const textOf = (value: unknown, field: string, max: number): string => {
  if (typeof value !== 'string') throw new Error(`${field} must be text`);
  if (value.length > max) throw new Error(`${field} is longer than ${max} characters`);
  return value;
};

/** Addresses given as a list or as one line split at commas; each checked, no header breaks. */
const addressesOf = (value: unknown, field: string): string[] => {
  if (value === undefined || value === null) return [];
  const parts = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,;]/)
      : null;
  if (parts === null) throw new Error(`${field} must list addresses`);
  const out: string[] = [];
  for (const part of parts) {
    if (typeof part !== 'string') throw new Error(`${field} must list addresses`);
    if (part.trim() === '') continue;
    const address = mailAddress(part.replace(/^.*<([^>]*)>\s*$/, '$1'));
    if (address === null)
      throw new Error(`${field}: “${part.trim().slice(0, 80)}” is not an address`);
    out.push(address);
  }
  return out;
};

const one = (value: AddressObject | AddressObject[] | undefined): string =>
  value === undefined
    ? ''
    : Array.isArray(value)
      ? value.map((v) => v.text).join(', ')
      : value.text;

const many = (value: AddressObject | AddressObject[] | undefined): string[] =>
  (value === undefined ? [] : Array.isArray(value) ? value : [value]).flatMap((group) =>
    group.value.flatMap((entry) => (entry.address === undefined ? [] : [entry.address])),
  );

const dateOf = (value: Date | string | undefined): string | null => {
  if (value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/**
 * Where every message is: the service's All Mail (`\All`), else the inbox.
 * A plain list leaves `specialUse` empty; the server's own flag says it.
 */
async function allMail(client: ImapFlow): Promise<string> {
  const boxes = await client.list({ listOnly: true });
  const all = (box: (typeof boxes)[number]) =>
    box.specialUse === '\\All' || box.flags.has('\\All');
  return boxes.find(all)?.path ?? 'INBOX';
}

/** The UIDs in the selected mailbox of messages named by their lasting ids. */
async function uidsOf(client: ImapFlow, ids: readonly string[]): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  for (const id of ids) {
    const uids = await client.search({ emailId: id }, { uid: true });
    const uid = uids === false || uids === undefined ? undefined : uids[0];
    if (uid !== undefined) found.set(id, uid);
  }
  return found;
}

/** What a list fetches of each message: its flags, date, size and four headers. */
const summaryQuery = (): FetchQueryObject => ({
  uid: true,
  flags: true,
  internalDate: true,
  size: true,
  threadId: true,
  headers: ['from', 'to', 'subject', 'date'],
});

/** One message as a list shows it: who, what, when, read or not. */
async function summaryOf(box: Box, message: FetchMessageObject) {
  const head = message.headers === undefined ? null : await box.parse(message.headers);
  return {
    id: message.emailId ?? String(message.uid),
    thread: message.threadId ?? null,
    from: one(head?.from),
    to: one(head?.to),
    subject: head?.subject ?? '',
    date: dateOf(message.internalDate) ?? dateOf(head?.date),
    unread: !(message.flags?.has('\\Seen') ?? false),
    size: message.size ?? null,
  };
}

/** The newest `limit` of `uids` in the selected mailbox, newest first, as a list shows them. */
async function listed(box: Box, client: ImapFlow, uids: readonly number[], limit: number) {
  const newest = [...uids].sort((a, b) => a - b).slice(-limit);
  if (newest.length === 0) return [];
  const fetched = await client.fetchAll(newest, summaryQuery(), { uid: true });
  const items = await Promise.all(fetched.map((message) => summaryOf(box, message)));
  return items.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

/** The headers a reply threads under, of one message in the selected mailbox. */
async function threadOf(box: Box, client: ImapFlow, uid: number) {
  const [message] = await client.fetchAll(
    [uid],
    {
      uid: true,
      headers: ['from', 'reply-to', 'to', 'cc', 'subject', 'message-id', 'references'],
    },
    { uid: true },
  );
  const head = message?.headers === undefined ? null : await box.parse(message.headers);
  const references =
    head?.references === undefined
      ? []
      : Array.isArray(head.references)
        ? head.references
        : head.references.split(/\s+/).filter((ref) => ref !== '');
  return {
    from: many(head?.from),
    replyTo: many(head?.replyTo),
    to: many(head?.to),
    cc: many(head?.cc),
    subject: head?.subject ?? '',
    messageId: head?.messageId ?? null,
    references,
  };
}

const sent = (result: { readonly id: string; readonly accepted: readonly string[] }) => ({
  sent: true,
  to: result.accepted,
});

async function sendNew(box: Box, input: Input) {
  const to = addressesOf(input.to, 'to');
  const cc = addressesOf(input.cc, 'cc');
  const bcc = addressesOf(input.bcc, 'bcc');
  if (to.length === 0) throw new Error('to must name at least one address');
  if (to.length + cc.length + bcc.length > RECIPIENTS_MAX) {
    throw new Error(`A message goes to at most ${RECIPIENTS_MAX} addresses`);
  }
  const subject = textOf(input.subject ?? '', 'subject', 900).replace(/[\r\n]+/g, ' ');
  const text = textOf(input.body, 'body', BODY_MAX);
  // Answering a mail by its id: the message threads under it, as a reply does.
  let inReplyTo: string | null = null;
  let references: string[] = [];
  if (input.in_reply_to !== undefined && input.in_reply_to !== null && input.in_reply_to !== '') {
    const id = idOf(input.in_reply_to, 'in_reply_to');
    const thread = await box.session(async (client) => {
      const lock = await client.getMailboxLock(await allMail(client), { readOnly: true });
      try {
        const uid = (await uidsOf(client, [id])).get(id);
        return uid === undefined ? null : await threadOf(box, client, uid);
      } finally {
        lock.release();
      }
    });
    if (thread === null) throw new Error(`No message ${id} in this mailbox`);
    inReplyTo = thread.messageId;
    references = [...thread.references, ...(thread.messageId === null ? [] : [thread.messageId])];
  }
  return sent(await box.send({ to, cc, bcc, subject, text, inReplyTo, references }));
}

async function reply(box: Box, input: Input) {
  const id = idOf(input.id);
  const text = textOf(input.body, 'body', BODY_MAX);
  const all = input.reply_all === true;
  const thread = await box.session(async (client) => {
    const lock = await client.getMailboxLock(await allMail(client), { readOnly: true });
    try {
      const uid = (await uidsOf(client, [id])).get(id);
      return uid === undefined ? null : await threadOf(box, client, uid);
    } finally {
      lock.release();
    }
  });
  if (thread === null) throw new Error(`No message ${id} in this mailbox`);
  const self = box.address.toLowerCase();
  const first = thread.replyTo.length > 0 ? thread.replyTo : thread.from;
  // A reply to one's own message goes to whom it was sent.
  const to = first.every((a) => a.toLowerCase() === self) ? thread.to : first;
  const seen = new Set(to.map((a) => a.toLowerCase()));
  const cc = all
    ? [...thread.to, ...thread.cc].filter((a) => {
        const key = a.toLowerCase();
        if (key === self || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
    : [];
  if (to.length === 0) throw new Error('The message names no one to answer');
  const subject = /^re:/i.test(thread.subject.trim())
    ? thread.subject.trim()
    : `Re: ${thread.subject.trim()}`;
  return sent(
    await box.send({
      to: to.slice(0, RECIPIENTS_MAX),
      cc: cc.slice(0, Math.max(0, RECIPIENTS_MAX - to.length)),
      bcc: [],
      subject: subject.replace(/[\r\n]+/g, ' '),
      text,
      inReplyTo: thread.messageId,
      references: [...thread.references, ...(thread.messageId === null ? [] : [thread.messageId])],
    }),
  );
}

const TOOLS: readonly ToolSpec[] = [
  {
    name: 'find_messages',
    description:
      'Finds messages with Gmail’s own search words (for example "from:ana is:unread", "subject:invoice after:2026/12/01", "has:attachment"), in all mail. Newest first: id, from, subject, date, unread.',
    acts: false,
    schema: object(
      {
        query: { type: 'string', description: 'Gmail’s search words, as in its search box' },
        limit: LIMIT,
      },
      ['query'],
    ),
    run: (box, input) =>
      box.session(async (client) => {
        const query = textOf(input.query ?? '', 'query', 500).trim();
        const lock = await client.getMailboxLock(await allMail(client), { readOnly: true });
        try {
          const uids = await client.search(query === '' ? { all: true } : { gmraw: query }, {
            uid: true,
          });
          return { messages: await listed(box, client, uids || [], limitOf(input)) };
        } finally {
          lock.release();
        }
      }),
  },
  {
    name: 'list_messages',
    description:
      'The newest messages in the inbox, or those that arrived since a moment (ISO date and time). Newest first: id, from, subject, date, unread.',
    acts: false,
    schema: object({
      since: { type: 'string', description: 'Only what arrived after this moment, ISO 8601' },
      limit: LIMIT,
    }),
    run: (box, input) =>
      box.session(async (client) => {
        let since: Date | null = null;
        if (typeof input.since === 'string' && input.since.trim() !== '') {
          since = new Date(input.since);
          if (Number.isNaN(since.getTime())) throw new Error('since must be an ISO date and time');
        }
        const lock = await client.getMailboxLock('INBOX', { readOnly: true });
        try {
          // IMAP's SINCE counts whole days; the exact moment is kept below.
          const uids = await client.search(since === null ? { all: true } : { since }, {
            uid: true,
          });
          const items = await listed(box, client, uids || [], limitOf(input));
          const after = since?.getTime() ?? null;
          return {
            messages:
              after === null
                ? items
                : items.filter((item) => item.date !== null && Date.parse(item.date) > after),
          };
        } finally {
          lock.release();
        }
      }),
  },
  {
    name: 'read_message',
    description:
      'Reads one message by its id: from, to, cc, date, subject, labels, its text, and its attachments’ names and sizes.',
    acts: false,
    schema: object({ id: ID }, ['id']),
    run: (box, input) =>
      box.session(async (client) => {
        const id = idOf(input.id);
        const lock = await client.getMailboxLock(await allMail(client), { readOnly: true });
        try {
          const uid = (await uidsOf(client, [id])).get(id);
          if (uid === undefined) throw new Error(`No message ${id} in this mailbox`);
          const [message] = await client.fetchAll(
            [uid],
            {
              uid: true,
              flags: true,
              internalDate: true,
              size: true,
              threadId: true,
              labels: true,
              source: true,
            },
            { uid: true },
          );
          if (message?.source === undefined) throw new Error(`No message ${id} in this mailbox`);
          const mail = await box.parse(message.source);
          const text = (mail.text ?? '').trim();
          return {
            id,
            thread: message.threadId ?? null,
            from: one(mail.from),
            to: one(mail.to),
            cc: one(mail.cc),
            reply_to: one(mail.replyTo),
            date: dateOf(message.internalDate) ?? dateOf(mail.date),
            subject: mail.subject ?? '',
            unread: !(message.flags?.has('\\Seen') ?? false),
            labels: [...(message.labels ?? [])],
            text: text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text,
            ...(text.length > TEXT_MAX ? { cut: true } : {}),
            attachments: mail.attachments.map((file) => ({
              name: file.filename ?? '',
              size: file.size,
              type: file.contentType,
            })),
          };
        } finally {
          lock.release();
        }
      }),
  },
  {
    name: 'send_message',
    description:
      'Sends a new message from this mailbox. To answer a mail and keep its thread, give its id in in_reply_to (or use reply_message). Attachments cannot be sent.',
    acts: true,
    schema: object(
      {
        to: ADDRESSES('Addresses to send to'),
        cc: ADDRESSES('Addresses to copy'),
        bcc: ADDRESSES('Addresses to copy unseen'),
        subject: { type: 'string', description: 'The subject line' },
        body: { type: 'string', description: 'The text of the message' },
        in_reply_to: { type: 'string', description: 'The id of the message this answers' },
      },
      ['to', 'subject', 'body'],
    ),
    run: (box, input) => sendNew(box, input),
  },
  {
    name: 'reply_message',
    description:
      'Answers a message by its id, in its thread, to its sender (and everyone it went to with reply_all).',
    acts: true,
    schema: object(
      {
        id: ID,
        body: { type: 'string', description: 'The text of the answer' },
        reply_all: { type: 'boolean', description: 'Answer everyone it went to' },
      },
      ['id', 'body'],
    ),
    run: (box, input) => reply(box, input),
  },
  {
    name: 'mark_messages',
    description: 'Marks messages read (or unread with read false) by their ids.',
    acts: true,
    schema: object(
      { ids: IDS, read: { type: 'boolean', description: 'false marks them unread' } },
      ['ids'],
    ),
    run: (box, input) =>
      box.session(async (client) => {
        const ids = idsOf(input.ids);
        const lock = await client.getMailboxLock(await allMail(client));
        try {
          const found = await uidsOf(client, ids);
          const uids = [...found.values()];
          if (uids.length > 0) {
            const done =
              input.read === false
                ? await client.messageFlagsRemove(uids, ['\\Seen'], { uid: true })
                : await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
            if (!done) throw new Error('The mail server did not change them');
          }
          return {
            marked: found.size,
            read: input.read !== false,
            missing: ids.filter((id) => !found.has(id)),
          };
        } finally {
          lock.release();
        }
      }),
  },
  {
    name: 'archive_messages',
    description: 'Archives messages by their ids: out of the inbox, kept in all mail.',
    acts: true,
    schema: object({ ids: IDS }, ['ids']),
    run: (box, input) =>
      box.session(async (client) => {
        const ids = idsOf(input.ids);
        const lock = await client.getMailboxLock(await allMail(client));
        try {
          const found = await uidsOf(client, ids);
          const uids = [...found.values()];
          if (uids.length > 0) {
            const done = await client.messageFlagsRemove(uids, ['\\Inbox'], {
              uid: true,
              useLabels: true,
            });
            if (!done) throw new Error('The mail server did not archive them');
          }
          return { archived: found.size, missing: ids.filter((id) => !found.has(id)) };
        } finally {
          lock.release();
        }
      }),
  },
];

/** The connector's tool names, for tests and the interface. */
export const MAIL_TOOLS: readonly string[] = TOOLS.map((tool) => tool.name);

const remoteOf = (tool: ToolSpec): RemoteTool => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.schema,
  annotations: tool.acts
    ? { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    : { readOnlyHint: true, openWorldHint: false },
});

// ----------------------------------------------------------------- client

/**
 * One mailbox, as the host reaches it: the seven tools and their calls. The
 * app password comes from `password` on each call and goes only to `servers`.
 */
export class MailClient {
  readonly #address: string;
  readonly #password: () => Promise<string>;
  readonly #servers: MailServers;
  readonly #timeoutMs: number;

  constructor(
    address: string,
    password: () => Promise<string>,
    servers: MailServers,
    options: MailOptions = {},
  ) {
    if (!servers.tls && (!LOOPBACK.has(servers.imap.host) || !LOOPBACK.has(servers.smtp.host))) {
      throw new Error('Mail travels over TLS only');
    }
    this.#address = address;
    this.#password = password;
    this.#servers = servers;
    this.#timeoutMs = options.timeoutMs ?? STEP_MS;
  }

  /** Nothing is held between calls. */
  reset(): void {}

  /** Signs in once and out with what is held: the check before it is kept, and a Test. */
  async check(signal: AbortSignal): Promise<readonly RemoteTool[]> {
    await this.#session(signal, async () => undefined);
    return TOOLS.map(remoteOf);
  }

  async tools(signal: AbortSignal, fresh = false): Promise<readonly RemoteTool[]> {
    return fresh ? this.check(signal) : TOOLS.map(remoteOf);
  }

  async call(name: string, input: unknown, signal: AbortSignal): Promise<CallResult> {
    const tool = TOOLS.find((each) => each.name === name);
    if (tool === undefined) throw new Error(`The mailbox has no tool ${name}`);
    const box: Box = {
      session: (work) => this.#session(signal, work),
      send: (message) => this.#send(message, signal),
      parse: (source) => this.#parse(source),
      address: this.#address,
    };
    const result = await tool.run(box, (input ?? {}) as Input);
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      isError: false,
      structured: result,
    };
  }

  // -------------------------------------------------------------- internals

  async #session<T>(signal: AbortSignal, work: (client: ImapFlow) => Promise<T>): Promise<T> {
    const { ImapFlow } = await libraries();
    const pass = await this.#password();
    if (signal.aborted) throw stopped(signal);
    const client = new ImapFlow({
      host: this.#servers.imap.host,
      port: this.#servers.imap.port,
      secure: this.#servers.tls,
      ...(this.#servers.tls ? {} : { doSTARTTLS: false }),
      auth: { user: this.#address, pass },
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: this.#timeoutMs,
      greetingTimeout: this.#timeoutMs,
      socketTimeout: this.#timeoutMs * 3,
    });
    // A socket's failure also fails the command under way, which says it.
    client.on('error', () => undefined);
    const stop = (): void => client.close();
    signal.addEventListener('abort', stop, { once: true });
    try {
      await client.connect();
      const result = await work(client);
      await client.logout().catch(() => client.close());
      return result;
    } catch (error) {
      client.close();
      if (signal.aborted) throw stopped(signal);
      throw error instanceof MailError || !fromLibrary(error) ? error : imapFailure(error);
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  async #send(
    message: Outgoing,
    signal: AbortSignal,
  ): Promise<{ readonly id: string; readonly accepted: readonly string[] }> {
    const { createTransport } = await libraries();
    const pass = await this.#password();
    if (signal.aborted) throw stopped(signal);
    const transport = createTransport({
      host: this.#servers.smtp.host,
      port: this.#servers.smtp.port,
      secure: this.#servers.tls,
      ...(this.#servers.tls ? {} : { ignoreTLS: true }),
      auth: { user: this.#address, pass },
      logger: false,
      debug: false,
      connectionTimeout: this.#timeoutMs,
      greetingTimeout: this.#timeoutMs,
      socketTimeout: this.#timeoutMs * 3,
    });
    const stop = (): void => transport.close();
    signal.addEventListener('abort', stop, { once: true });
    try {
      const info = await transport.sendMail({
        from: this.#address,
        to: [...message.to],
        ...(message.cc.length === 0 ? {} : { cc: [...message.cc] }),
        ...(message.bcc.length === 0 ? {} : { bcc: [...message.bcc] }),
        subject: message.subject,
        text: message.text,
        ...(message.inReplyTo === null ? {} : { inReplyTo: message.inReplyTo }),
        ...(message.references.length === 0 ? {} : { references: [...message.references] }),
      });
      return {
        id: String(info.messageId ?? ''),
        accepted: (info.accepted ?? []).map((entry) =>
          typeof entry === 'string' ? entry : entry.address,
        ),
      };
    } catch (error) {
      if (signal.aborted) throw stopped(signal);
      throw smtpFailure(error);
    } finally {
      signal.removeEventListener('abort', stop);
      transport.close();
    }
  }

  async #parse(source: Buffer): Promise<ParsedMail> {
    const { simpleParser } = await libraries();
    return simpleParser(source, {
      skipTextToHtml: true,
      skipImageLinks: true,
      skipTextLinks: true,
    });
  }
}

// ---------------------------------------------------------------- failures

const WORDS: Readonly<Record<AppMailFailure, string>> = {
  refused: 'The mail server did not take the address and app password',
  appPassword: 'The mail server asks for an app password, not the account’s own password',
  imapOff: 'IMAP is off for this account',
  webLogin: 'The mail server asks the person to sign in on its website first',
  busy: 'The mail server has too many connections open for this account',
  address: 'That is not a mail address',
  unreachable: 'The mail server could not be reached',
  timeout: 'The mail server did not answer in time',
  storage: 'The app password could not be stored safely',
};

/** A failure in this file's words, never the server's: nothing it said back is carried. */
export function mailFailure(reason: AppMailFailure): MailError {
  return new MailError(reason, WORDS[reason]);
}

function stopped(signal: AbortSignal): unknown {
  const reason: unknown = signal.reason;
  return reason instanceof Error && reason.name === 'TimeoutError'
    ? mailFailure('timeout')
    : reason;
}

interface LibraryError {
  readonly code?: unknown;
  readonly authenticationFailed?: unknown;
  readonly serverResponseCode?: unknown;
  readonly responseText?: unknown;
  readonly response?: unknown;
  readonly responseStatus?: unknown;
  readonly responseCode?: unknown;
  readonly message?: unknown;
}

const said = (error: LibraryError): string =>
  [error.serverResponseCode, error.responseText, error.response, error.message]
    .filter((part) => typeof part === 'string')
    .join(' ');

/** An error a library raised (a server's answer, a socket), not one of the tools' own. */
function fromLibrary(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as LibraryError;
  return (
    e.code !== undefined ||
    e.authenticationFailed !== undefined ||
    e.serverResponseCode !== undefined ||
    e.responseText !== undefined ||
    e.responseStatus !== undefined
  );
}

/** What an IMAP server's refusal or a socket's failure means, in this file's words. */
function imapFailure(error: unknown): Error {
  const e = (typeof error === 'object' && error !== null ? error : {}) as LibraryError;
  const text = said(e);
  const code = typeof e.code === 'string' ? e.code : '';
  if (/application-specific password/i.test(text)) return mailFailure('appPassword');
  if (/not enabled for IMAP/i.test(text)) return mailFailure('imapOff');
  if (/WEBALERT|web login required|log ?in via your web browser/i.test(text)) {
    return mailFailure('webLogin');
  }
  if (/too many simultaneous|OVERQUOTA|THROTTLED/i.test(text) || code === 'ETHROTTLE') {
    return mailFailure('busy');
  }
  if (e.authenticationFailed === true || /AUTHENTICATIONFAILED|invalid credentials/i.test(text)) {
    return mailFailure('refused');
  }
  if (/TIMEOUT/i.test(code)) return mailFailure('timeout');
  // The server said no to one step (a search it could not read): that step, not the sign-in.
  if (e.responseStatus === 'NO' || e.responseStatus === 'BAD') {
    return new Error('The mail server refused this request');
  }
  return mailFailure('unreachable');
}

/** What an SMTP server's refusal means: a sign-in it no longer takes, or this message. */
function smtpFailure(error: unknown): Error {
  const e = (typeof error === 'object' && error !== null ? error : {}) as LibraryError;
  const text = said(e);
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === 'EAUTH') {
    return /application-specific password/i.test(text)
      ? mailFailure('appPassword')
      : mailFailure('refused');
  }
  if (/TIMEOUT/i.test(code)) return mailFailure('timeout');
  if (code === 'ECONNECTION' || code === 'ESOCKET' || code === 'EDNS') {
    return mailFailure('unreachable');
  }
  const status = typeof e.responseCode === 'number' ? e.responseCode : null;
  return new Error(
    status === null
      ? 'The mail server did not send it'
      : `The mail server did not send it (it answered ${status})`,
  );
}
