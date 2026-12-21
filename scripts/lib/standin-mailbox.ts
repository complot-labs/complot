/**
 * TEST ONLY, never packaged: a stand-in for Gmail's IMAP and SMTP servers, on
 * 127.0.0.1, in plain text (the connector speaks TLS to every other host).
 * One invented mailbox, kept in memory: nothing here is a real account,
 * address, password or message, and nothing is sent anywhere.
 *
 * It answers as Google's pages say Gmail does (read 2026-12-21:
 * developers.google.com/workspace/gmail/imap/imap-extensions and
 * imap-smtp), as far as the connector needs:
 *   - IMAP: CAPABILITY with X-GM-EXT-1; AUTHENTICATE PLAIN and LOGIN, refused
 *     with Gmail's own words (`[AUTHENTICATIONFAILED] Invalid credentials`,
 *     `[ALERT] Application-specific password required`, IMAP off,
 *     `[WEBALERT …] Web login required`, too many connections); LIST with
 *     the `\All` mailbox ("[Gmail]/All Mail"); SELECT and EXAMINE; UID SEARCH
 *     by ALL, SINCE, SEEN/UNSEEN, X-GM-MSGID and a small X-GM-RAW (from:,
 *     subject:, is:unread, in:inbox, has:attachment and plain words); UID
 *     FETCH of UID, FLAGS, INTERNALDATE, RFC822.SIZE, X-GM-MSGID, X-GM-THRID,
 *     X-GM-LABELS, BODY.PEEK[] and BODY.PEEK[HEADER.FIELDS (…)]; UID STORE of
 *     FLAGS and X-GM-LABELS; LOGOUT.
 *   - SMTP: EHLO with AUTH PLAIN and LOGIN, refused with Gmail's 535 5.7.8;
 *     MAIL, RCPT, DATA, RSET, NOOP, QUIT. What is sent is kept in `sent`.
 * Anything else answers BAD (IMAP) or 502 (SMTP) and is kept in `unknown`,
 * so a test sees a command it did not expect. The password is checked and
 * never kept.
 */

import type { AddressInfo } from 'node:net';
import { createServer, type Server, type Socket } from 'node:net';

export interface StandInMessage {
  /** Gmail's lasting id (X-GM-MSGID), a decimal number. */
  readonly id: string;
  readonly thread?: string;
  readonly from: string;
  readonly to: string;
  readonly cc?: string;
  readonly subject: string;
  readonly text: string;
  readonly date: Date;
  readonly unread?: boolean;
  /** Gmail labels: `\\Inbox` unless archived. */
  readonly labels?: readonly string[];
  readonly attachment?: { readonly name: string; readonly bytes: number };
  readonly messageId?: string;
}

/** How the IMAP sign-in answers a right password, as Gmail can. */
export type StandInRefusal = 'appPassword' | 'imapOff' | 'webLogin' | 'busy' | null;

export interface MailboxStandInOptions {
  readonly address: string;
  readonly password: string;
  readonly messages: readonly StandInMessage[];
  readonly refuse?: StandInRefusal;
}

export interface SentMail {
  readonly from: string;
  readonly to: readonly string[];
  readonly data: string;
}

interface Held {
  readonly uid: number;
  readonly id: string;
  readonly thread: string;
  readonly labels: Set<string>;
  readonly flags: Set<string>;
  readonly date: Date;
  readonly raw: Buffer;
}

export interface MailboxStandIn {
  readonly imap: { readonly host: string; readonly port: number };
  readonly smtp: { readonly host: string; readonly port: number };
  readonly sent: SentMail[];
  /** Commands it did not know, as they arrived (never a password: sign-ins are not kept). */
  readonly unknown: string[];
  /** Sign-ins tried, by address, and whether they were taken. */
  readonly signIns: { readonly user: string; readonly ok: boolean }[];
  /** The mailbox as it stands: labels and flags by id. */
  state(
    id: string,
  ): { readonly labels: readonly string[]; readonly flags: readonly string[] } | null;
  /** The password the servers take from now on (a password revoked in the account). */
  setPassword(password: string): void;
  setRefusal(refuse: StandInRefusal): void;
  /** A message arrives in the inbox. */
  deliver(message: StandInMessage): void;
  close(): Promise<void>;
}

const CRLF = '\r\n';
const ALL_MAIL = '[Gmail]/All Mail';
const SENT = '[Gmail]/Sent Mail';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function rawOf(message: StandInMessage): Buffer {
  const head = [
    `From: ${message.from}`,
    `To: ${message.to}`,
    ...(message.cc === undefined ? [] : [`Cc: ${message.cc}`]),
    `Subject: ${message.subject}`,
    `Date: ${message.date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${message.messageId ?? `<${message.id}@standin.invalid>`}`,
    'MIME-Version: 1.0',
  ];
  if (message.attachment === undefined) {
    return Buffer.from(
      [...head, 'Content-Type: text/plain; charset=utf-8', '', message.text, ''].join(CRLF),
    );
  }
  const file = Buffer.alloc(message.attachment.bytes, 7).toString('base64');
  return Buffer.from(
    [
      ...head,
      'Content-Type: multipart/mixed; boundary="part"',
      '',
      '--part',
      'Content-Type: text/plain; charset=utf-8',
      '',
      message.text,
      '--part',
      `Content-Type: application/pdf; name="${message.attachment.name}"`,
      `Content-Disposition: attachment; filename="${message.attachment.name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      file,
      '--part--',
      '',
    ].join(CRLF),
  );
}

const imapDate = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getUTCDate())}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
};

const quote = (text: string): string => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// ------------------------------------------------------------- IMAP parsing

type Token = string | { readonly list: Token[] } | { readonly literal: Buffer };

/** Splits a command's arguments: atoms (brackets kept whole), quoted strings, lists, literals. */
function tokenize(text: string, literals: Buffer[]): Token[] {
  const stack: Token[][] = [[]];
  let i = 0;
  const push = (token: Token) => stack[stack.length - 1]?.push(token);
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === ' ') {
      i += 1;
    } else if (ch === '(') {
      stack.push([]);
      i += 1;
    } else if (ch === ')') {
      const list = stack.pop() ?? [];
      push({ list });
      i += 1;
    } else if (ch === '"') {
      let out = '';
      i += 1;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i += 1;
        out += text[i] ?? '';
        i += 1;
      }
      i += 1;
      push(out);
    } else if (text.startsWith('\u0000LITERAL', i)) {
      const end = text.indexOf('\u0000', i + 1);
      const index = Number(text.slice(i + 8, end));
      push({ literal: literals[index] ?? Buffer.alloc(0) });
      i = end + 1;
    } else {
      let out = '';
      let depth = 0;
      while (i < text.length) {
        const c = text[i] as string;
        if (c === '[') depth += 1;
        if (c === ']') depth -= 1;
        if (depth === 0 && (c === ' ' || c === '(' || c === ')')) break;
        out += c;
        i += 1;
      }
      push(out);
    }
  }
  return stack[0] ?? [];
}

const textOf = (token: Token | undefined): string =>
  token === undefined
    ? ''
    : typeof token === 'string'
      ? token
      : 'literal' in token
        ? token.literal.toString('utf8')
        : '';

/** The UIDs (or sequence numbers) a set names, among those that exist. */
function inSet(set: string, values: readonly number[]): number[] {
  const max = values.length === 0 ? 0 : Math.max(...values);
  const wanted = new Set<number>();
  for (const part of set.split(',')) {
    const [a, b] = part.split(':');
    const from = a === '*' ? max : Number(a);
    const to = b === undefined ? from : b === '*' ? max : Number(b);
    for (const v of values) if (v >= Math.min(from, to) && v <= Math.max(from, to)) wanted.add(v);
  }
  return values.filter((v) => wanted.has(v));
}

const header = (raw: Buffer, name: string): string => {
  const head = raw.toString('utf8').split(/\r\n\r\n/)[0] ?? '';
  const line = head.split(CRLF).find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return line === undefined ? '' : line.slice(name.length + 1).trim();
};

function matchesRaw(message: Held, query: string): boolean {
  for (const word of query.split(/\s+/).filter((w) => w !== '')) {
    const lower = word.toLowerCase();
    if (lower.startsWith('from:')) {
      if (!header(message.raw, 'from').toLowerCase().includes(lower.slice(5))) return false;
    } else if (lower.startsWith('subject:')) {
      if (!header(message.raw, 'subject').toLowerCase().includes(lower.slice(8))) return false;
    } else if (lower === 'is:unread') {
      if (message.flags.has('\\Seen')) return false;
    } else if (lower === 'in:inbox') {
      if (!message.labels.has('\\Inbox')) return false;
    } else if (lower === 'has:attachment') {
      if (!/content-disposition: attachment/i.test(message.raw.toString('utf8'))) return false;
    } else if (!message.raw.toString('utf8').toLowerCase().includes(lower)) {
      return false;
    }
  }
  return true;
}

function dayOf(text: string): number {
  const [d, m, y] = text.split('-');
  return Date.UTC(Number(y), MONTHS.indexOf(m ?? ''), Number(d));
}

// ------------------------------------------------------------------ servers

export async function startMailboxStandIn(options: MailboxStandInOptions): Promise<MailboxStandIn> {
  let password = options.password;
  let refuse: StandInRefusal = options.refuse ?? null;
  const unknown: string[] = [];
  const signIns: { user: string; ok: boolean }[] = [];
  const sent: SentMail[] = [];
  const held: Held[] = [];
  let nextUid = 1;
  const add = (message: StandInMessage): void => {
    held.push({
      uid: nextUid++,
      id: message.id,
      thread: message.thread ?? message.id,
      labels: new Set(message.labels ?? ['\\Inbox']),
      flags: new Set(message.unread === false ? ['\\Seen'] : []),
      date: message.date,
      raw: rawOf(message),
    });
  };
  for (const message of options.messages) add(message);

  const boxOf = (name: string): Held[] | null => {
    if (name.toUpperCase() === 'INBOX') return held.filter((m) => m.labels.has('\\Inbox'));
    if (name === ALL_MAIL) return [...held];
    if (name === SENT) return held.filter((m) => m.labels.has('\\Sent'));
    return null;
  };

  const sockets = new Set<Socket>();
  const imap = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    const caps = 'IMAP4rev1 AUTH=PLAIN AUTH=LOGIN X-GM-EXT-1 UIDPLUS SPECIAL-USE';
    const write = (line: string | Buffer) => socket.write(line);
    write(`* OK [CAPABILITY ${caps}] Stand-in ready${CRLF}`);
    let buffer = Buffer.alloc(0);
    let line = '';
    const literals: Buffer[] = [];
    let need = 0;
    let authed = false;
    let selected: string | null = null;
    let authTag: string | null = null;

    const signIn = (tag: string, user: string, pass: string): void => {
      const ok = user === options.address && pass === password;
      if (!ok) {
        signIns.push({ user, ok: false });
        write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)${CRLF}`);
        return;
      }
      if (refuse === 'appPassword') {
        signIns.push({ user, ok: false });
        write(
          `${tag} NO [ALERT] Application-specific password required: https://support.google.com/accounts/answer/185833 (Failure)${CRLF}`,
        );
        return;
      }
      if (refuse === 'imapOff') {
        signIns.push({ user, ok: false });
        write(
          `${tag} NO [ALERT] Your account is not enabled for IMAP use. Please visit your Gmail settings page and enable your account for IMAP access. (Failure)${CRLF}`,
        );
        return;
      }
      if (refuse === 'webLogin') {
        signIns.push({ user, ok: false });
        write(
          `${tag} NO [WEBALERT https://accounts.google.com/signin/continue] Web login required. (Failure)${CRLF}`,
        );
        return;
      }
      if (refuse === 'busy') {
        signIns.push({ user, ok: false });
        write(`${tag} NO [ALERT] Too many simultaneous connections. (Failure)${CRLF}`);
        return;
      }
      signIns.push({ user, ok: true });
      authed = true;
      write(`${tag} OK [CAPABILITY ${caps}] ${user} authenticated (Success)${CRLF}`);
    };

    const fetchLine = (box: Held[], message: Held, items: Token[]): Buffer => {
      const seq = box.indexOf(message) + 1;
      const parts: Buffer[] = [];
      const push = (text: string) => parts.push(Buffer.from(text));
      const names = items.map((item) => textOf(item).toUpperCase());
      const out: (string | Buffer)[] = [];
      if (!names.includes('UID')) out.push(`UID ${message.uid}`);
      for (const [index, name] of names.entries()) {
        if (name === 'UID') out.push(`UID ${message.uid}`);
        else if (name === 'FLAGS') out.push(`FLAGS (${[...message.flags].join(' ')})`);
        else if (name === 'INTERNALDATE') out.push(`INTERNALDATE ${quote(imapDate(message.date))}`);
        else if (name === 'RFC822.SIZE') out.push(`RFC822.SIZE ${message.raw.length}`);
        else if (name === 'X-GM-MSGID') out.push(`X-GM-MSGID ${message.id}`);
        else if (name === 'X-GM-THRID') out.push(`X-GM-THRID ${message.thread}`);
        else if (name === 'X-GM-LABELS') {
          out.push(`X-GM-LABELS (${[...message.labels].join(' ')})`);
        } else if (name.startsWith('BODY.PEEK[') || name.startsWith('BODY[')) {
          const section = textOf(items[index]).replace(/^BODY(\.PEEK)?/i, 'BODY');
          let body: Buffer;
          const fields = /HEADER\.FIELDS \(([^)]*)\)/i.exec(section);
          if (fields !== null) {
            const wanted = (fields[1] ?? '').split(/\s+/).map((f) => f.toLowerCase());
            const head = message.raw.toString('utf8').split(/\r\n\r\n/)[0] ?? '';
            const lines = head
              .split(CRLF)
              .filter((l) => wanted.includes(l.slice(0, l.indexOf(':')).toLowerCase()));
            body = Buffer.from(`${lines.join(CRLF)}${CRLF}${CRLF}`);
          } else if (/^BODY\[\]$/i.test(section)) {
            body = message.raw;
            // Reading a message's body with BODY[] (not PEEK) would mark it read.
            if (!/PEEK/i.test(textOf(items[index]))) message.flags.add('\\Seen');
          } else {
            unknown.push(`FETCH ${section}`);
            continue;
          }
          out.push(Buffer.concat([Buffer.from(`${section} {${body.length}}${CRLF}`), body]));
        } else if (name !== '') {
          unknown.push(`FETCH ${name}`);
        }
      }
      push(`* ${seq} FETCH (`);
      out.forEach((piece, i) => {
        if (i > 0) push(' ');
        parts.push(typeof piece === 'string' ? Buffer.from(piece) : piece);
      });
      push(`)${CRLF}`);
      return Buffer.concat(parts);
    };

    const search = (box: Held[], criteria: Token[]): Held[] => {
      let found = [...box];
      for (let i = 0; i < criteria.length; i += 1) {
        const key = textOf(criteria[i]).toUpperCase();
        if (key === 'ALL') continue;
        if (key === 'CHARSET') {
          i += 1;
          continue;
        }
        if (key === 'SEEN') found = found.filter((m) => m.flags.has('\\Seen'));
        else if (key === 'UNSEEN') found = found.filter((m) => !m.flags.has('\\Seen'));
        else if (key === 'UID') {
          const set = textOf(criteria[++i]);
          const uids = new Set(
            inSet(
              set,
              box.map((m) => m.uid),
            ),
          );
          found = found.filter((m) => uids.has(m.uid));
        } else if (key === 'X-GM-MSGID') {
          const id = textOf(criteria[++i]);
          found = found.filter((m) => m.id === id);
        } else if (key === 'X-GM-RAW') {
          const query = textOf(criteria[++i]);
          found = found.filter((m) => matchesRaw(m, query));
        } else if (key === 'SINCE') {
          const day = dayOf(textOf(criteria[++i]));
          found = found.filter((m) => m.date.getTime() >= day);
        } else {
          unknown.push(`SEARCH ${key}`);
          throw new Error(`Unknown search key ${key}`);
        }
      }
      return found;
    };

    // Each branch answers and ends: what `write` returns is not used.
    const run = (text: string) => {
      const tokens = tokenize(text, literals.splice(0));
      const tag = textOf(tokens[0]);
      let command = textOf(tokens[1]).toUpperCase();
      let args = tokens.slice(2);
      let uid = false;
      if (command === 'UID') {
        uid = true;
        command = textOf(args[0]).toUpperCase();
        args = args.slice(1);
      }
      const ok = (words = 'Success') => write(`${tag} OK ${words}${CRLF}`);
      if (command === 'CAPABILITY') {
        write(`* CAPABILITY ${caps}${CRLF}`);
        return ok();
      }
      if (command === 'NOOP') return ok();
      if (command === 'LOGOUT') {
        write(`* BYE Stand-in closing${CRLF}`);
        ok();
        socket.end();
        return;
      }
      if (command === 'LOGIN') {
        return signIn(tag, textOf(args[0]), textOf(args[1]));
      }
      if (command === 'AUTHENTICATE' && textOf(args[0]).toUpperCase() === 'PLAIN') {
        const initial = textOf(args[1]);
        if (initial !== '') {
          const [, user = '', pass = ''] = Buffer.from(initial, 'base64')
            .toString('utf8')
            .split('\u0000');
          return signIn(tag, user, pass);
        }
        authTag = tag;
        write(`+ ${CRLF}`);
        return;
      }
      if (!authed) {
        write(`${tag} BAD Sign in first${CRLF}`);
        return;
      }
      if (command === 'LIST') {
        const pattern = textOf(args[1]);
        const all = [
          { flags: '\\HasNoChildren', name: 'INBOX' },
          { flags: '\\HasChildren \\Noselect', name: '[Gmail]' },
          { flags: '\\All \\HasNoChildren', name: ALL_MAIL },
          { flags: '\\HasNoChildren \\Sent', name: SENT },
        ];
        if (pattern === '') write(`* LIST (\\Noselect) "/" ""${CRLF}`);
        else
          for (const box of all) {
            if (pattern === '*' || pattern === box.name) {
              write(`* LIST (${box.flags}) "/" ${quote(box.name)}${CRLF}`);
            }
          }
        return ok();
      }
      if (command === 'SELECT' || command === 'EXAMINE') {
        const name = textOf(args[0]);
        const box = boxOf(name);
        if (box === null) {
          write(`${tag} NO [NONEXISTENT] Unknown mailbox${CRLF}`);
          return;
        }
        selected = name;
        write(`* FLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen)${CRLF}`);
        write(
          `* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen \\*)] Flags permitted.${CRLF}`,
        );
        write(`* OK [UIDVALIDITY 7] UIDs valid.${CRLF}`);
        write(`* ${box.length} EXISTS${CRLF}`);
        write(`* 0 RECENT${CRLF}`);
        write(`* OK [UIDNEXT ${nextUid}] Predicted next UID.${CRLF}`);
        return ok(`[${command === 'SELECT' ? 'READ-WRITE' : 'READ-ONLY'}] ${name} selected.`);
      }
      if (command === 'CLOSE' || command === 'UNSELECT') {
        selected = null;
        return ok();
      }
      const box = selected === null ? null : boxOf(selected);
      if (box === null) {
        write(`${tag} BAD No mailbox selected${CRLF}`);
        return;
      }
      if (command === 'SEARCH') {
        try {
          const found = search(box, args);
          write(
            `* SEARCH${found.map((m) => ` ${uid ? m.uid : box.indexOf(m) + 1}`).join('')}${CRLF}`,
          );
          return ok('SEARCH completed (Success)');
        } catch {
          write(`${tag} BAD Could not parse command${CRLF}`);
          return;
        }
      }
      if (command === 'FETCH') {
        const set = textOf(args[0]);
        const raw = args[1];
        const items: Token[] =
          raw !== undefined && typeof raw === 'object' && 'list' in raw ? raw.list : [raw ?? ''];
        const values = uid ? box.map((m) => m.uid) : box.map((_, i) => i + 1);
        for (const value of inSet(set, values)) {
          const message = uid ? box.find((m) => m.uid === value) : box[value - 1];
          if (message !== undefined) write(fetchLine(box, message, items));
        }
        return ok('FETCH completed (Success)');
      }
      if (command === 'STORE') {
        const set = textOf(args[0]);
        const what = textOf(args[1]).toUpperCase();
        const raw = args[2];
        const values = (
          raw !== undefined && typeof raw === 'object' && 'list' in raw ? raw.list : [raw ?? '']
        ).map((v) => textOf(v));
        const uids = uid ? box.map((m) => m.uid) : box.map((_, i) => i + 1);
        for (const value of inSet(set, uids)) {
          const message = uid ? box.find((m) => m.uid === value) : box[value - 1];
          if (message === undefined) continue;
          const target = what.includes('X-GM-LABELS') ? message.labels : message.flags;
          if (what.startsWith('+')) for (const v of values) target.add(v);
          else if (what.startsWith('-')) for (const v of values) target.delete(v);
          else {
            target.clear();
            for (const v of values) target.add(v);
          }
          if (!what.endsWith('.SILENT')) {
            const field = what.includes('X-GM-LABELS') ? 'X-GM-LABELS' : 'FLAGS';
            write(
              `* ${box.indexOf(message) + 1} FETCH (UID ${message.uid} ${field} (${[...target].join(' ')}))${CRLF}`,
            );
          }
        }
        return ok('STORE completed (Success)');
      }
      unknown.push(command);
      write(`${tag} BAD Unknown command${CRLF}`);
    };

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (need > 0) {
          if (buffer.length < need) return;
          literals.push(buffer.subarray(0, need));
          line += `\u0000LITERAL${literals.length - 1}\u0000`;
          buffer = buffer.subarray(need);
          need = 0;
          continue;
        }
        const end = buffer.indexOf(CRLF);
        if (end < 0) return;
        const piece = buffer.subarray(0, end).toString('utf8');
        buffer = buffer.subarray(end + 2);
        if (authTag !== null) {
          const tag = authTag;
          authTag = null;
          const [, user = '', pass = ''] = Buffer.from(piece.trim(), 'base64')
            .toString('utf8')
            .split('\u0000');
          signIn(tag, user, pass);
          continue;
        }
        const literal = /\{(\d+)\+?\}$/.exec(piece);
        if (literal !== null) {
          line += piece.slice(0, literal.index);
          need = Number(literal[1]);
          if (!piece.endsWith('+}')) write(`+ Ready${CRLF}`);
          continue;
        }
        const whole = line + piece;
        line = '';
        try {
          run(whole);
        } catch {
          unknown.push(whole.split(' ').slice(1, 2).join(' '));
          write(`* BAD Stand-in failed${CRLF}`);
        }
      }
    });
  });

  const smtp = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    const write = (text: string) => socket.write(`${text}${CRLF}`);
    write('220 smtp.standin.invalid ESMTP ready');
    let buffer = '';
    let authed = false;
    let from = '';
    let to: string[] = [];
    let data: string[] | null = null;
    let login: { step: 'user' | 'pass'; user: string } | null = null;
    const check = (user: string, pass: string): void => {
      const ok = user === options.address && pass === password;
      signIns.push({ user, ok });
      authed = ok;
      write(
        ok
          ? '235 2.7.0 Accepted'
          : '535-5.7.8 Username and Password not accepted. For more information, go to\r\n535 5.7.8  https://support.google.com/mail/?p=BadCredentials',
      );
    };
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const end = buffer.indexOf(CRLF);
        if (end < 0) return;
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (text === '.') {
            sent.push({ from, to, data: data.join(CRLF) });
            data = null;
            from = '';
            to = [];
            write('250 2.0.0 OK queued');
          } else data.push(text.startsWith('..') ? text.slice(1) : text);
          continue;
        }
        if (login !== null) {
          const value = Buffer.from(text, 'base64').toString('utf8');
          if (login.step === 'user') {
            login = { step: 'pass', user: value };
            write('334 UGFzc3dvcmQ6');
          } else {
            const user = login.user;
            login = null;
            check(user, value);
          }
          continue;
        }
        const verb = text.split(' ')[0]?.toUpperCase() ?? '';
        if (verb === 'EHLO' || verb === 'HELO') {
          socket.write(
            `250-smtp.standin.invalid${CRLF}250-AUTH PLAIN LOGIN${CRLF}250-8BITMIME${CRLF}250 SMTPUTF8${CRLF}`,
          );
        } else if (verb === 'AUTH') {
          const [, mechanism = '', initial = ''] = text.split(' ');
          if (mechanism.toUpperCase() === 'PLAIN' && initial !== '') {
            const [, user = '', pass = ''] = Buffer.from(initial, 'base64')
              .toString('utf8')
              .split('\u0000');
            check(user, pass);
          } else if (mechanism.toUpperCase() === 'LOGIN') {
            login = { step: 'user', user: '' };
            write('334 VXNlcm5hbWU6');
          } else {
            unknown.push(`AUTH ${mechanism}`);
            write('504 5.7.4 Unrecognized authentication type');
          }
        } else if (verb === 'MAIL') {
          if (!authed) write('530-5.7.0 Authentication Required');
          else {
            from = /<([^>]*)>/.exec(text)?.[1] ?? '';
            write('250 2.1.0 OK');
          }
        } else if (verb === 'RCPT') {
          to.push(/<([^>]*)>/.exec(text)?.[1] ?? '');
          write('250 2.1.5 OK');
        } else if (verb === 'DATA') {
          data = [];
          write('354 Go ahead');
        } else if (verb === 'RSET') {
          from = '';
          to = [];
          write('250 2.1.5 Flushed');
        } else if (verb === 'NOOP') {
          write('250 2.0.0 OK');
        } else if (verb === 'QUIT') {
          write('221 2.0.0 closing connection');
          socket.end();
          return;
        } else {
          unknown.push(verb);
          write('502 5.5.1 Unrecognized command');
        }
      }
    });
  });

  const listen = (server: Server) =>
    new Promise<number>((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
    );
  const [imapPort, smtpPort] = await Promise.all([listen(imap), listen(smtp)]);

  return {
    imap: { host: '127.0.0.1', port: imapPort },
    smtp: { host: '127.0.0.1', port: smtpPort },
    sent,
    unknown,
    signIns,
    state: (id) => {
      const message = held.find((m) => m.id === id);
      return message === undefined
        ? null
        : { labels: [...message.labels], flags: [...message.flags] };
    },
    setPassword: (next) => {
      password = next;
    },
    setRefusal: (next) => {
      refuse = next;
    },
    deliver: (message) => add(message),
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all(
        [imap, smtp].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
      );
    },
  };
}
