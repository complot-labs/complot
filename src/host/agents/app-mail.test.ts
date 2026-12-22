import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type MailboxStandIn,
  type StandInMessage,
  startMailboxStandIn,
} from '../../../scripts/lib/standin-mailbox';
import type { AgentDraft, AppMailResult } from '../../shared/agents';
import { catalogApp, wayOf } from '../../shared/app-catalog';
import { connectMail, type MailGiven, type MailTarget } from './app-mail';
import { MAIL_TOOLS, type MailServers } from './mail';
import { makeCore, results, until } from './testing';
import { chooseLister, itemsOf } from './watches';

/**
 * Gmail through the app's own mail connector, against a stand-in of its IMAP
 * and SMTP servers on this computer: the address and app password are checked
 * by signing in once and kept only if taken, sealed; each refusal comes back
 * as one reason; reading never asks, sending asks; the app password is never
 * in a row, an event, the list, a tool result or the activity log. Every
 * address, password and message here is invented for the test.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const ADDRESS = 'invented.person@example.com';
const PASSWORD = 'inventedpassword';
/** As the service shows it: four groups of four. */
const SHOWN = 'inve nted pass word';

const INVOICE = '1800000000000000001';
const LUNCH = '1800000000000000002';
const NEWS = '1800000000000000003';

const MESSAGES: readonly StandInMessage[] = [
  {
    id: INVOICE,
    from: 'Ana <ana@example.com>',
    to: ADDRESS,
    subject: 'Invoice December',
    text: 'The invoice is attached.',
    date: new Date('2026-12-20T09:00:00Z'),
    attachment: { name: 'invoice.pdf', bytes: 1200 },
  },
  {
    id: LUNCH,
    from: 'Bo <bo@example.com>',
    to: ADDRESS,
    cc: 'Cy <cy@example.com>',
    subject: 'Lunch on Friday',
    text: 'Shall we meet at noon?',
    date: new Date('2026-12-21T08:00:00Z'),
    messageId: '<lunch@example.com>',
  },
  {
    id: NEWS,
    from: 'News <news@example.com>',
    to: ADDRESS,
    subject: 'Weekly news',
    text: 'This week.',
    date: new Date('2026-12-18T07:00:00Z'),
    unread: false,
    labels: [],
  },
];

const draft = (name: string): AgentDraft => ({
  name,
  role: '',
  color: null,
  faceSeed: null,
  instructions: '',
  providerId: 'demo',
  controls: {},
  browserMode: null,
  tools: null,
  folders: [],
});

async function stand(): Promise<MailboxStandIn> {
  const s = await startMailboxStandIn({ address: ADDRESS, password: PASSWORD, messages: MESSAGES });
  cleanup.push(() => s.close());
  return s;
}

const serversOf = (s: MailboxStandIn): MailServers => ({ imap: s.imap, smtp: s.smtp, tls: false });

async function setup(servers: MailServers) {
  const test = await makeCore({ mailServers: () => servers, keyCheckMs: 5000 });
  cleanup.push(test.dispose);
  return test;
}

type Test = Awaited<ReturnType<typeof setup>>;

function connect(test: Test, given: MailGiven, target: MailTarget = { service: 'gmail' }) {
  return connectMail(
    { apps: test.core.apps, accounts: test.core.accounts, now: Date.now },
    target,
    given,
    AbortSignal.timeout(15_000),
  );
}

/** Everything the host could leak a password into: its rows, its events, the list, the activity log. */
function places(test: Test): string {
  return [
    JSON.stringify(test.harness.db.prepare('SELECT * FROM agents_apps').all()),
    JSON.stringify(test.events),
    JSON.stringify(test.core.apps.list()),
    JSON.stringify(test.hub.activity({ sessionKey: null, limit: 200, beforeId: null })),
  ].join('\n');
}

const leaked = (text: string): boolean => text.includes(PASSWORD) || text.includes(SHOWN);

/** The data a tool returned, from the last result in the thread (after its framing line). */
function lastData<T>(test: Test, threadId: string): T {
  const text = results(test.items(threadId)).at(-1) ?? '';
  return JSON.parse(text.replace(/^[^\n]*\n/, '')) as T;
}

/** Answers every approval in the threads with this choice; returns the way to stop. */
function answer(sessions: Test['sessions'], choiceId: 'allow' | 'deny', asked: string[]) {
  return sessions.subscribe((event) => {
    if (event.type !== 'itemsChanged') return;
    for (const op of event.ops) {
      if (op.op === 'append' || op.item.kind !== 'request') continue;
      if (op.item.request.state !== 'pending' || op.item.request.type !== 'approval') continue;
      asked.push(op.item.request.title);
      const requestId = op.item.request.id;
      setTimeout(() =>
        sessions.answer({
          threadId: event.threadId,
          requestId,
          answer: { choiceId, text: null, picks: {} },
        }),
      );
    }
  });
}

interface Listed {
  readonly messages: readonly { readonly id: string; readonly subject: string }[];
}

// Each test signs in a few times over loopback, and the first loads the mail libraries.
describe('Gmail through its own mail servers', { timeout: 30_000 }, () => {
  it('is listed with the mail way first', () => {
    const gmail = catalogApp('gmail');
    expect(gmail === null ? null : wayOf(gmail)).toBe('mail');
    expect(gmail?.mail?.appPasswords).toBe('https://myaccount.google.com/apppasswords');
    expect(gmail?.watchable).toBe(true);
  });

  it('connects with the address and app password, kept sealed and nowhere else', async () => {
    const server = await stand();
    const test = await setup(serversOf(server));
    const done = await connect(test, { address: ` ${ADDRESS} `, password: SHOWN });
    expect(done.failed).toBeNull();
    const app = done.app;
    if (app === null) throw new Error('not connected');
    expect(app.name).toBe('Gmail');
    expect(app.transport).toMatchObject({ kind: 'key', service: 'gmail', account: ADDRESS });
    expect(app.signIn).toMatchObject({ state: 'connected' });
    expect(app.lastTest?.tools).toEqual([...MAIL_TOOLS]);
    // One sign-in, with the app password as typed less its spaces.
    expect(server.signIns).toEqual([{ user: ADDRESS, ok: true }]);
    const rows = JSON.stringify(test.harness.db.prepare('SELECT * FROM agents_apps').all());
    expect(rows).toContain('sealed:');
    expect(leaked(places(test))).toBe(false);
  });

  it('says each refusal once and keeps nothing', async () => {
    const server = await stand();
    const test = await setup(serversOf(server));
    const tries: [MailGiven, AppMailResult['failed'], (() => void) | null][] = [
      [{ address: 'not an address', password: PASSWORD }, 'address', null],
      [{ address: ADDRESS, password: 'inventedwrongone' }, 'refused', null],
      [
        { address: ADDRESS, password: PASSWORD },
        'appPassword',
        () => server.setRefusal('appPassword'),
      ],
      [{ address: ADDRESS, password: PASSWORD }, 'imapOff', () => server.setRefusal('imapOff')],
      [{ address: ADDRESS, password: PASSWORD }, 'webLogin', () => server.setRefusal('webLogin')],
      [{ address: ADDRESS, password: PASSWORD }, 'busy', () => server.setRefusal('busy')],
    ];
    for (const [given, failed, before] of tries) {
      before?.();
      const result = await connect(test, given);
      expect(result).toEqual({ app: null, failed });
    }
    expect(test.core.apps.list()).toEqual([]);
    expect(leaked(places(test))).toBe(false);
    expect(places(test)).not.toContain('inventedwrongone');
  });

  it('says when the mail server cannot be reached', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const at = { host: '127.0.0.1', port };
    const test = await setup({ imap: at, smtp: at, tls: false });
    const result = await connect(test, { address: ADDRESS, password: PASSWORD });
    expect(result).toEqual({ app: null, failed: 'unreachable' });
    expect(test.core.apps.list()).toEqual([]);
  });

  it('reads without asking: finds, reads one, lists what is new, and a watch can look', async () => {
    const server = await stand();
    const test = await setup(serversOf(server));
    const { core, say, sessions } = test;
    const agent = await core.create(draft('Clerk'));
    const done = await connect(test, { address: ADDRESS, password: PASSWORD });
    const app = done.app;
    if (app === null) throw new Error('not connected');
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    const asked: string[] = [];
    const off = answer(sessions, 'deny', asked);

    await say(agent.id, 'call app-gmail.find_messages {"query":"from:ana"}');
    const threadId = core.require(agent.id).mainThreadId as string;
    const found = lastData<Listed>(test, threadId);
    expect(found.messages.map((m) => [m.id, m.subject])).toEqual([[INVOICE, 'Invoice December']]);

    // All mail is searched: the archived one is found too.
    await say(agent.id, 'call app-gmail.find_messages {"query":"news"}');
    expect(lastData<Listed>(test, threadId).messages.map((m) => m.id)).toEqual([NEWS]);

    await say(agent.id, `call app-gmail.read_message {"id":"${INVOICE}"}`);
    const read = lastData<{
      from: string;
      subject: string;
      text: string;
      unread: boolean;
      attachments: { name: string; size: number; type: string }[];
    }>(test, threadId);
    expect(read).toMatchObject({
      from: '"Ana" <ana@example.com>',
      subject: 'Invoice December',
      text: 'The invoice is attached.',
      unread: true,
      attachments: [{ name: 'invoice.pdf', size: 1200, type: 'application/pdf' }],
    });
    // Reading leaves it unread.
    expect(server.state(INVOICE)?.flags).not.toContain('\\Seen');

    // New since a moment: only what arrived after it, in the inbox.
    await say(agent.id, 'call app-gmail.list_messages {"since":"2026-12-20T12:00:00Z"}');
    expect(lastData<Listed>(test, threadId).messages.map((m) => m.id)).toEqual([LUNCH]);
    expect(asked).toEqual([]);

    // A watch looks with the inbox's list, and reads ids from what it returns.
    const tools = await core.accounts.tools(app, AbortSignal.timeout(10_000));
    const lister = chooseLister(tools);
    expect(lister?.tool.name).toBe('list_messages');
    server.deliver({
      id: '1800000000000000004',
      from: 'Di <di@example.com>',
      to: ADDRESS,
      subject: 'Arrived now',
      text: 'Hello.',
      date: new Date('2026-12-21T10:00:00Z'),
    });
    const listed = await core.accounts.call(
      app,
      lister?.tool.name ?? '',
      lister?.args ?? {},
      AbortSignal.timeout(10_000),
    );
    expect(itemsOf(listed)?.map((item) => item.id)).toEqual([
      '1800000000000000004',
      LUNCH,
      INVOICE,
    ]);
    off();

    expect(leaked(JSON.stringify(test.items(threadId)))).toBe(false);
    expect(leaked(places(test))).toBe(false);
    expect(server.unknown).toEqual([]);
  });

  it('asks before it sends or replies, and does what the person says', async () => {
    const server = await stand();
    const test = await setup(serversOf(server));
    const { core, say, sessions } = test;
    const agent = await core.create(draft('Clerk'));
    const app = (await connect(test, { address: ADDRESS, password: PASSWORD })).app;
    if (app === null) throw new Error('not connected');
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);

    const asked: string[] = [];
    let off = answer(sessions, 'deny', asked);
    await say(
      agent.id,
      'call app-gmail.send_message {"to":["bo@example.com"],"subject":"Hi","body":"Hello"}',
    );
    off();
    expect(asked).toHaveLength(1);
    expect(server.sent).toEqual([]);

    off = answer(sessions, 'allow', asked);
    await say(
      agent.id,
      'call app-gmail.send_message {"to":["bo@example.com"],"subject":"Hi","body":"Hello"}',
    );
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatchObject({ from: ADDRESS, to: ['bo@example.com'] });
    expect(server.sent[0]?.data).toContain('Subject: Hi');

    // A reply goes to the sender, in the thread; with reply_all, to the others too.
    await say(
      agent.id,
      `call app-gmail.reply_message {"id":"${LUNCH}","body":"Noon is fine","reply_all":true}`,
    );
    expect(server.sent).toHaveLength(2);
    const replied = server.sent[1];
    expect(replied?.to).toEqual(['bo@example.com', 'cy@example.com']);
    expect(replied?.data).toContain('Subject: Re: Lunch on Friday');
    expect(replied?.data).toContain('In-Reply-To: <lunch@example.com>');

    // Marking and archiving change the mailbox, and ask too.
    await say(agent.id, `call app-gmail.mark_messages {"ids":["${INVOICE}"]}`);
    expect(server.state(INVOICE)?.flags).toContain('\\Seen');
    await say(agent.id, `call app-gmail.archive_messages {"ids":["${INVOICE}"]}`);
    expect(server.state(INVOICE)?.labels).not.toContain('\\Inbox');
    off();
    expect(asked).toHaveLength(5);
    expect(asked[0]).toBe('Let Gmail send message?');

    const threadId = core.require(agent.id).mainThreadId as string;
    expect(leaked(JSON.stringify(test.items(threadId)))).toBe(false);
    expect(leaked(places(test))).toBe(false);
    for (const mail of server.sent) expect(leaked(mail.data)).toBe(false);
    expect(server.unknown).toEqual([]);
  });

  it('says the app password lapsed when it is revoked, and takes a new one', async () => {
    const server = await stand();
    const test = await setup(serversOf(server));
    const { core, say } = test;
    const agent = await core.create(draft('Clerk'));
    const app = (await connect(test, { address: ADDRESS, password: PASSWORD })).app;
    if (app === null) throw new Error('not connected');
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);

    server.setPassword('inventednewpasss');
    await say(agent.id, 'call app-gmail.list_messages {}');
    const threadId = core.require(agent.id).mainThreadId as string;
    expect(results(test.items(threadId)).at(-1)).toContain('Gmail stopped letting the app in');
    expect(core.apps.get(app.id)?.signIn?.state).not.toBe('connected');

    const renewed = await connect(
      test,
      { address: ADDRESS, password: 'inventednewpasss' },
      { id: app.id },
    );
    expect(renewed.failed).toBeNull();
    expect(renewed.app?.id).toBe(app.id);
    expect(renewed.app?.signIn?.state).toBe('connected');
    await say(agent.id, 'call app-gmail.list_messages {}');
    // The agent also heard that the mailbox is back, so its turn may come after that one.
    await until(() => results(test.items(threadId)).at(-1)?.includes('"messages"') === true);
    expect(lastData<Listed>(test, threadId).messages).toHaveLength(2);
    expect(places(test)).not.toContain('inventednewpasss');
    expect(leaked(places(test))).toBe(false);
  });
});
