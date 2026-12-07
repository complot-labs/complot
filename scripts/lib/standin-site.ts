/**
 * TEST ONLY, never packaged: a stand-in for a mail website a person signs in
 * to in a browser, on 127.0.0.1. It has no tool server and lets no app in: a
 * sign-in page (an address, a password, Next), an inbox at `/mail/u/0/` with
 * a field to write and Send and a Delete on each message, and an unread-mail
 * feed at `/mail/feed/atom` that answers only a signed-in browser (anyone else
 * is sent to the sign-in page). The test plays the person on the sign-in page
 * and drops new mail; the app is pointed at it through test hooks that a
 * packaged build never reads. Nothing leaves this computer.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface SiteMessage {
  readonly id: string;
  readonly from: string;
  readonly subject: string;
  readonly body: string;
  readonly receivedAt: number;
}

export interface MailSite {
  /** `http://127.0.0.1:<port>` */
  readonly origin: string;
  /** Where the sign-in starts. */
  readonly signIn: string;
  /** The inbox, once signed in. */
  readonly inbox: string;
  readonly feed: string;
  readonly mailbox: readonly SiteMessage[];
  readonly sent: readonly {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
  }[];
  readonly deleted: readonly string[];
  /** Feed reads, and whether each was signed in. */
  readonly feedReads: readonly boolean[];
  /** How many sign-ins the site holds. */
  sessions(): number;
  drop(message: Pick<SiteMessage, 'from' | 'subject' | 'body'>): SiteMessage;
  /** The test-hook value that points the app's Gmail at this site. */
  addresses(): Record<string, unknown>;
  close(): Promise<void>;
}

const html = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const STYLE = `body{font:14px system-ui;margin:0;color:#1f1f1f;background:#f6f8fc}
header{display:flex;align-items:center;gap:12px;padding:12px 20px;background:#fff;border-bottom:1px solid #e3e3e3}
header b{font-size:18px;color:#c5221f}main{display:grid;grid-template-columns:1fr 340px;gap:16px;padding:16px 20px}
.box{background:#fff;border-radius:12px;padding:12px 16px;box-shadow:0 1px 2px #0001}
ul{list-style:none;margin:0;padding:0}li{display:flex;gap:12px;align-items:center;padding:10px 4px;border-bottom:1px solid #eee}
li .from{width:140px;font-weight:600}li .subject{flex:1}li[data-unread] .subject{font-weight:600}
label{display:block;margin:6px 0 2px;color:#555}input,textarea{width:100%;box-sizing:border-box;font:inherit;padding:6px 8px;border:1px solid #ccc;border-radius:6px}
button{font:inherit;padding:6px 14px;border-radius:16px;border:1px solid #ccc;background:#fff;cursor:pointer}
button.primary{background:#0b57d0;border-color:#0b57d0;color:#fff}
.card{max-width:380px;margin:80px auto;background:#fff;border-radius:16px;padding:28px 32px;box-shadow:0 1px 3px #0002}
.card h1{font-size:22px;font-weight:500;margin:0 0 4px}.card p{color:#555;margin:0 0 16px}.row{display:flex;justify-content:flex-end;margin-top:16px}`;

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${html(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;

function signInPage(error: string | null): string {
  return page(
    'Sign in · Stand-in Mail',
    `<form class="card" method="post" action="/signin">
  <h1>Sign in</h1><p>to continue to Stand-in Mail</p>
  ${error === null ? '' : `<p role="alert">${html(error)}</p>`}
  <label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required>
  <label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
  <div class="row"><button class="primary" type="submit">Next</button></div>
</form>`,
  );
}

function inboxPage(account: string, mailbox: readonly SiteMessage[], read: Set<string>): string {
  const rows = mailbox
    .map(
      (m) => `<li data-id="${html(m.id)}"${read.has(m.id) ? '' : ' data-unread'}>
  <span class="from">${html(m.from)}</span><span class="subject">${html(m.subject)}</span>
  <form method="post" action="/mail/delete"><input type="hidden" name="id" value="${html(m.id)}"><button type="submit" aria-label="Delete ${html(m.subject)}">Delete</button></form>
</li>`,
    )
    .join('');
  return page(
    `Inbox (${mailbox.filter((m) => !read.has(m.id)).length}) · ${account}`,
    `<header><b>Stand-in Mail</b><span>${html(account)}</span></header>
<main><section class="box" aria-label="Inbox"><h2>Inbox</h2><ul>${rows}</ul></section>
<form class="box" method="post" action="/mail/send" aria-label="New message"><h2>New message</h2>
  <label for="to">To</label><input id="to" name="to" type="email">
  <label for="subject">Subject</label><input id="subject" name="subject">
  <label for="body">Message</label><textarea id="body" name="body" rows="6"></textarea>
  <div class="row"><button class="primary" type="submit">Send</button></div>
</form></main>`,
  );
}

function feedOf(origin: string, account: string, unread: readonly SiteMessage[]): string {
  const entries = unread
    .map(
      (m) =>
        `<entry><title>${html(m.subject)}</title><summary>${html(m.body.slice(0, 120))}</summary>` +
        `<link rel="alternate" href="${origin}/mail/u/0/#inbox/${html(m.id)}" type="text/html"/>` +
        `<modified>${new Date(m.receivedAt).toISOString()}</modified><issued>${new Date(m.receivedAt).toISOString()}</issued>` +
        `<id>tag:standin.mail,2026:${html(m.id)}</id>` +
        `<author><name>${html(m.from.split('@')[0] ?? m.from)}</name><email>${html(m.from)}</email></author></entry>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>Stand-in Mail - Inbox for ${html(account)}</title><tagline>New messages in your Inbox</tagline><fullcount>${unread.length}</fullcount><modified>${new Date().toISOString()}</modified>${entries}</feed>`;
}

async function bodyOf(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) break;
    chunks.push(chunk as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function startMailSite(
  seed: readonly Pick<SiteMessage, 'from' | 'subject' | 'body'>[] = [],
): Promise<MailSite> {
  const mailbox: SiteMessage[] = [];
  const sent: { to: string; subject: string; body: string }[] = [];
  const deleted: string[] = [];
  const feedReads: boolean[] = [];
  const read = new Set<string>();
  /** Sign-ins by cookie value: the account. Only this site ever sees them. */
  const sessions = new Map<string, string>();
  let next = 0;
  let now = Date.now() - 60 * 60_000;
  const drop = (message: Pick<SiteMessage, 'from' | 'subject' | 'body'>): SiteMessage => {
    now += 60_000;
    const entry = { ...message, id: `m${++next}`, receivedAt: Math.max(now, Date.now()) };
    mailbox.unshift(entry);
    return entry;
  };
  for (const message of seed) drop(message);

  const accountOf = (req: IncomingMessage): string | null => {
    const cookie = req.headers.cookie ?? '';
    const sid = /(?:^|;\s*)sid=([A-Za-z0-9_-]+)/.exec(cookie)?.[1];
    return sid === undefined ? null : (sessions.get(sid) ?? null);
  };
  const send = (res: ServerResponse, status: number, type: string, body: string): void => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  const redirect = (res: ServerResponse, to: string, cookie?: string): void => {
    res.writeHead(302, {
      location: to,
      'cache-control': 'no-store',
      ...(cookie === undefined ? {} : { 'set-cookie': cookie }),
    });
    res.end();
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const account = accountOf(req);
      const path = url.pathname;
      if (req.method === 'GET' && (path === '/' || path === '/mail' || path === '/mail/')) {
        redirect(res, account === null ? '/signin' : '/mail/u/0/');
        return;
      }
      if (req.method === 'GET' && path === '/signin') {
        if (account !== null) redirect(res, '/mail/u/0/');
        else send(res, 200, 'text/html; charset=utf-8', signInPage(null));
        return;
      }
      if (req.method === 'POST' && path === '/signin') {
        const form = await bodyOf(req);
        const email = (form.get('email') ?? '').trim();
        if (email === '' || (form.get('password') ?? '') === '') {
          send(res, 200, 'text/html; charset=utf-8', signInPage('Enter an email and a password'));
          return;
        }
        const sid = randomBytes(18).toString('base64url');
        sessions.set(sid, email);
        redirect(res, '/mail/u/0/', `sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`);
        return;
      }
      if (path === '/mail/feed/atom') {
        feedReads.push(account !== null);
        if (account === null) {
          redirect(res, '/signin');
          return;
        }
        const unread = mailbox.filter((m) => !read.has(m.id));
        send(res, 200, 'application/atom+xml; charset=utf-8', feedOf(origin, account, unread));
        return;
      }
      if (path.startsWith('/mail/')) {
        if (account === null) {
          redirect(res, '/signin');
          return;
        }
        if (req.method === 'POST' && path === '/mail/send') {
          const form = await bodyOf(req);
          sent.push({
            to: form.get('to') ?? '',
            subject: form.get('subject') ?? '',
            body: form.get('body') ?? '',
          });
          redirect(res, '/mail/u/0/');
          return;
        }
        if (req.method === 'POST' && path === '/mail/delete') {
          const id = (await bodyOf(req)).get('id') ?? '';
          const at = mailbox.findIndex((m) => m.id === id);
          if (at >= 0) {
            mailbox.splice(at, 1);
            deleted.push(id);
          }
          redirect(res, '/mail/u/0/');
          return;
        }
        if (req.method === 'GET' && path.startsWith('/mail/u/0/')) {
          send(res, 200, 'text/html; charset=utf-8', inboxPage(account, mailbox, read));
          return;
        }
      }
      send(res, 404, 'text/plain', 'Not found');
    })().catch(() => {
      if (!res.headersSent) send(res, 500, 'text/plain', 'Error');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    signIn: `${origin}/signin`,
    inbox: `${origin}/mail/u/0/`,
    feed: `${origin}/mail/feed/atom`,
    mailbox,
    sent,
    deleted,
    feedReads,
    sessions: () => sessions.size,
    drop,
    addresses: () => ({
      gmail: {
        url: `${origin}/mail/`,
        signIn: `${origin}/signin`,
        origins: [origin],
        domains: ['127.0.0.1'],
        signedIn: { host: new URL(origin).host, path: '/mail/u/' },
        feed: `${origin}/mail/feed/atom`,
      },
    }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
