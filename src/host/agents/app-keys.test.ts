import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { type KeyStandIn, startKeyStandIn } from '../../../scripts/lib/standin-key';
import type { AgentDraft, AppKeyResult } from '../../shared/agents';
import { catalogApp } from '../../shared/app-catalog';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import { checkedAddress, checkedKey, connectWithKey, type KeyTarget } from './app-keys';
import { AppError, AppStore } from './apps';
import { feedAddress } from './calendar-feed';
import { agentsMigrations } from './migrations';
import { makeCore, results, testBox, until } from './testing';

/**
 * Apps connected with a key the person pasted, against local stand-ins of a
 * service's own server: the key is checked first and kept only if it worked,
 * sealed by the OS store, sent only by the host, and gone with the app. Every
 * key here is invented for the test.
 */

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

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

async function stand(options: Parameters<typeof startKeyStandIn>[0]): Promise<KeyStandIn> {
  const s = await startKeyStandIn(options);
  cleanup.push(() => s.close());
  return s;
}

async function setup(options: Parameters<typeof makeCore>[0] = {}) {
  const test = await makeCore(options);
  cleanup.push(test.dispose);
  return test;
}

type Test = Awaited<ReturnType<typeof setup>>;

/** Connects as the RPC does, with the listed service pointed at a stand-in. */
function connect(
  test: Test,
  target: KeyTarget,
  key: string,
  address: string,
  signal = AbortSignal.timeout(20_000),
): Promise<AppKeyResult> {
  return connectWithKey(
    { apps: test.core.apps, accounts: test.core.accounts, now: Date.now, address: () => address },
    target,
    key,
    signal,
  );
}

/** Everything the host could leak a key into: its rows, its events, the interface's list. */
function places(test: Test): string {
  return [
    JSON.stringify(test.harness.db.prepare('SELECT * FROM agents_apps').all()),
    JSON.stringify(test.events),
    JSON.stringify(test.core.apps.list()),
  ].join('\n');
}

describe('an app connected with a key', () => {
  it('checks the key, keeps it sealed, sends it only from the host, and forgets it on Remove', async () => {
    const key = 'invented-key-7f3a91c2';
    const server = await stand({ key, header: 'x-api-key', prefix: '' });
    const test = await setup();
    const { core, say, items, hub } = test;
    const agent = await core.create(draft('Prospector'));

    const done = await connect(test, { service: 'apollo' }, ` ${key} `, server.url);
    expect(done.failed).toBeNull();
    const app = done.app;
    if (app === null) throw new Error('not connected');
    expect(app.transport).toMatchObject({ kind: 'key', service: 'apollo', header: 'x-api-key' });
    expect(app.signIn?.state).toBe('connected');
    // The first answer is kept as its test: the interface says how many tools it has.
    expect(app.lastTest).toMatchObject({ ok: true, tools: ['list_tasks', 'add_task'] });
    // The server got the key in its own header, trimmed, without a prefix.
    expect(server.seen.every((value) => value === key)).toBe(true);

    // Sealed in the database, never in clear, never in an event or the interface's list.
    const sealed = places(test);
    expect(sealed).not.toContain(key);
    expect(sealed).toContain('sealed:');

    // It reaches no agent until it is switched on; then through the hub only.
    expect(core.apps.get(app.id)?.grants).toEqual([]);
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    await say(agent.id, 'call app-apollo.list_tasks {}');
    const threadId = core.require(agent.id).mainThreadId as string;
    expect(results(items(threadId)).at(-1)).toContain('Write the quarterly summary');
    expect(server.calls).toEqual(['list_tasks']);
    const thread = test.sessions.thread({ id: threadId });
    if (thread === null) throw new Error('no conversation');
    const contribution = await core.contribute(thread);
    const reached = contribution?.toolServers?.find((s) => s.name === 'app-apollo');
    expect(reached?.url.startsWith(hub.origin as string)).toBe(true);
    expect(JSON.stringify(contribution)).not.toContain(key);
    expect(JSON.stringify(items(threadId))).not.toContain(key);

    // Remove: the row, its sealed key and the host's copy are gone.
    await core.removeApp(app.id);
    expect(core.apps.get(app.id)).toBeNull();
    expect(test.harness.db.prepare('SELECT secret FROM agents_apps').all()).toEqual([]);
    await expect(core.accounts.tools(app, AbortSignal.timeout(2000), true)).rejects.toThrow();
  });

  it('keeps nothing when the server refuses the key, and says why in its reason', async () => {
    const server = await stand({ key: 'invented-right', mode: 'refuse' });
    const test = await setup();
    const wrong = 'invented-wrong-key-55';
    const refused = await connect(test, { service: 'neon' }, wrong, server.url);
    expect(refused).toEqual({ app: null, failed: 'refused', detail: null });
    expect(test.core.apps.list()).toEqual([]);
    expect(places(test)).not.toContain(wrong);

    // A wrong key to a server that takes another is the same refusal.
    const picky = await stand({ key: 'invented-right' });
    expect((await connect(test, { service: 'neon' }, wrong, picky.url)).failed).toBe('refused');
    expect(test.core.apps.list()).toEqual([]);
  });

  it('gives up on a slow server in time, and on one that is not there', async () => {
    const key = 'invented-slow-key';
    const slow = await stand({ key, mode: 'slow', delayMs: 3000 });
    const test = await setup({ keyCheckMs: 300 });
    const started = Date.now();
    const late = await connect(test, { service: 'exa' }, key, slow.url);
    expect(late).toEqual({ app: null, failed: 'timeout', detail: null });
    expect(Date.now() - started).toBeLessThan(2500);
    const gone = await stand({ key });
    const address = gone.url;
    await gone.close();
    const unreachable = await connect(test, { service: 'exa' }, key, address);
    expect(unreachable.failed).toBe('unreachable');
    expect(test.core.apps.list()).toEqual([]);
  });

  it('holds a server with 200 tools', async () => {
    const key = 'invented-many-key';
    const server = await stand({ key, tools: 200 });
    const test = await setup();
    const done = await connect(test, { service: 'cloudflare' }, key, server.url);
    expect(done).toMatchObject({ failed: null });
    expect(done.app?.lastTest?.tools).toHaveLength(200);
    if (done.app === null) throw new Error('not connected');
    const listed = await test.core.accounts.tools(done.app, AbortSignal.timeout(5000), true);
    expect(listed).toHaveLength(200);
  });

  it('lapses when the service stops taking the key, and works again with a new one', async () => {
    const key = 'invented-first-key';
    const server = await stand({ key, header: 'authorization', prefix: 'Apikey ' });
    const test = await setup();
    const { core, say, items } = test;
    const agent = await core.create(draft('Marketer'));
    const done = await connect(test, { service: 'semrush' }, key, server.url);
    const app = done.app;
    if (app === null) throw new Error('not connected');
    expect(server.seen.at(-1)).toBe(`Apikey ${key}`);
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);

    server.revoke();
    await say(agent.id, 'call app-semrush.list_tasks {}');
    const threadId = core.require(agent.id).mainThreadId as string;
    expect(results(items(threadId)).at(-1)).toContain('Semrush stopped letting the app in');
    expect(core.apps.get(app.id)?.signIn).toMatchObject({ state: 'lapsed', reason: 'refused' });

    // A wrong new key leaves it as it was: lapsed, the app still there.
    const wrong = await connect(test, { id: app.id }, 'invented-not-it', '');
    expect(wrong.failed).toBe('refused');
    expect(wrong.app?.signIn?.state).toBe('lapsed');
    // The person makes a new key: checked, kept, and the agent uses it again.
    server.accept('invented-second-key');
    const again = await connect(test, { id: app.id }, 'invented-second-key', '');
    expect(again.failed).toBeNull();
    expect(again.app?.signIn?.state).toBe('connected');
    expect(core.apps.list()).toHaveLength(1);
    await say(agent.id, 'call app-semrush.list_tasks {}');
    // The agent also heard that the app is back, so its turn may come after that one.
    await until(
      () => results(items(threadId)).at(-1)?.includes('Write the quarterly summary') === true,
    );
    expect(places(test)).not.toContain('invented-second-key');
  });

  it('connects any server by its address with a bearer key', async () => {
    const key = 'invented-address-key';
    const server = await stand({ key });
    const test = await setup();
    const done = await connect(test, { name: 'Team tasks', url: server.url }, key, '');
    expect(done.app?.transport).toMatchObject({
      kind: 'key',
      service: null,
      url: server.url,
      header: 'authorization',
      prefix: 'Bearer ',
    });
    expect(server.seen.at(-1)).toBe(`Bearer ${key}`);
    // The same address with a wrong key keeps nothing more.
    const wrong = await connect(test, { name: 'Again', url: server.url }, 'invented-nope', '');
    expect(wrong.failed).toBe('refused');
    expect(test.core.apps.list().map((a) => a.name)).toEqual(['Team tasks']);
  });

  it('asks before an acting tool at a careful level, and not at the top one, like any app', async () => {
    const key = 'invented-key-level-31';
    const server = await stand({ key });
    const test = await setup();
    const { core, say, sessions } = test;
    const asked: string[] = [];
    const off = sessions.subscribe((event) => {
      if (event.type !== 'itemsChanged') return;
      for (const op of event.ops) {
        if (op.op === 'append' || op.item.kind !== 'request') continue;
        if (op.item.request.state !== 'pending') continue;
        asked.push(op.item.request.title);
        const requestId = op.item.request.id;
        setTimeout(() =>
          sessions.answer({
            threadId: event.threadId,
            requestId,
            answer: { choiceId: 'allow', text: null, picks: {} },
          }),
        );
      }
    });
    cleanup.push(async () => off());
    const done = await connect(test, { service: 'linear' }, key, server.url);
    const app = done.app;
    if (app === null) throw new Error('not connected');
    const careful = await core.create({ ...draft('Careful'), controls: { access: 'edits' } });
    const free = await core.create({ ...draft('Free'), browserMode: 'free' });
    for (const agent of [careful, free]) {
      core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    }
    const ADD = 'call app-linear.add_task {"title":"Call the printer"}';
    await say(careful.id, ADD);
    expect(asked).toEqual(['Let Linear add task?']);
    await say(free.id, ADD);
    expect(asked).toHaveLength(1);
    expect(server.calls).toEqual(['add_task', 'add_task']);
  });

  it('sends a key only to https or to this computer, and only as one line', () => {
    expect(checkedAddress('https://mcp.example.com/mcp')).toBe('https://mcp.example.com/mcp');
    expect(checkedAddress('http://127.0.0.1:4000/mcp')).toBe('http://127.0.0.1:4000/mcp');
    expect(() => checkedAddress('http://tools.example.com/mcp')).toThrow(AppError);
    expect(() => checkedAddress('https://user:pw@tools.example.com/mcp')).toThrow(AppError);
    expect(() => checkedAddress('not an address')).toThrow(AppError);
    expect(checkedKey('  invented  ')).toBe('invented');
    expect(() => checkedKey('two\nlines')).toThrow(AppError);
    expect(() => checkedKey('   ')).toThrow(AppError);
    expect(() => checkedKey('x'.repeat(4001))).toThrow(AppError);
  });

  it('drops a key a previous host was still checking', async () => {
    const test = await setup();
    const app = test.core.apps.addKey(
      'Half',
      {
        kind: 'key',
        url: 'https://tools.example.com/mcp',
        service: null,
        header: 'authorization',
        prefix: 'Bearer ',
      },
      1,
    );
    expect(app.signIn?.state).toBe('signingIn');
    test.core.accounts.recover();
    expect(test.core.apps.get(app.id)).toBeNull();
  });
});

describe('the switches of the agents an app reaches, over the migration', () => {
  it('keeps an app added before them on for every agent, and a new one off until switched on', () => {
    const db = openDatabase(':memory:');
    // The schema as it was at 2af5dd9: its last agents migration was `watches`.
    const at = agentsMigrations.findIndex((m) => m.name === 'watches');
    runMigrations(
      db,
      [{ domain: 'agents', migrations: agentsMigrations.slice(0, at + 1) }],
      silent,
    );
    const agent = (id: string, sort: number) =>
      db
        .prepare(
          `INSERT INTO agents_agents (id, name, role, color, face_seed, instructions, provider_id, controls,
             browser_mode, tools, workspace, folders, sort, created_at, updated_at)
           VALUES (?, ?, '', 'blue', 'x', '', 'demo', '{}', 'ask', '{}', 'w', '[]', ?, ?, ?)`,
        )
        .run(id, id, sort, sort, sort);
    agent('one', 1);
    agent('two', 2);
    db.prepare(
      `INSERT INTO agents_apps (id, name, transport, secret, last_test, created_at, updated_at)
       VALUES ('old', 'Tracker', '{"kind":"http","url":"https://t.example/mcp","headerNames":[]}', NULL, NULL, 1, 1)`,
    ).run();
    db.prepare(
      `INSERT INTO agents_app_off (app_id, agent_id, created_at) VALUES ('old', 'two', 1)`,
    ).run();
    runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
    const apps = new AppStore(db, testBox);
    // Unchanged: on for every agent but the one it was turned off for, and for a new agent.
    expect(apps.get('old')?.grants).toEqual([{ kind: 'agent', agentId: 'one' }]);
    agent('three', 3);
    expect(apps.get('old')?.grants.map((g) => (g.kind === 'agent' ? g.agentId : ''))).toEqual([
      'one',
      'three',
    ]);
    // A key app added now reaches nobody until it is switched on.
    const fresh = apps.addKey(
      'Fresh',
      {
        kind: 'key',
        url: 'https://k.example/mcp',
        service: null,
        header: 'authorization',
        prefix: 'Bearer ',
      },
      5,
    );
    expect(fresh.grants).toEqual([]);
    apps.grant(fresh.id, { kind: 'agent', agentId: 'two' }, true, 6);
    expect(apps.get(fresh.id)?.grants).toEqual([{ kind: 'agent', agentId: 'two' }]);
  });
});

describe('a calendar at its private address', () => {
  const secret = 'private-0f3a9c71d2';
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:1',
    'DTSTART:20990105T150000Z',
    'DTEND:20990105T160000Z',
    'SUMMARY:Board meeting',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  /** The service: the calendar at its private address, a page anywhere else. */
  async function service() {
    let gone = false;
    const asked: string[] = [];
    const server = createServer((req, res) => {
      asked.push(req.url ?? '');
      if (gone || !(req.url ?? '').includes(secret)) res.writeHead(404).end();
      else res.writeHead(200, { 'content-type': 'text/calendar' }).end(ics);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    cleanup.push(() => new Promise<void>((done) => server.close(() => done())));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return {
      origin,
      asked,
      address: `${origin}/calendar/ical/someone/${secret}/basic.ics`,
      end: () => {
        gone = true;
      },
    };
  }

  const give = (test: Test, target: KeyTarget, address: string, calendar: string | null) =>
    connectWithKey(
      {
        apps: test.core.apps,
        accounts: test.core.accounts,
        now: Date.now,
        address: () => '',
        calendar,
      },
      target,
      address,
      AbortSignal.timeout(20_000),
    );

  it('takes only that service’s own private address', () => {
    const listed = catalogApp('google-calendar');
    if (listed === null) throw new Error('not listed');
    const good = `https://calendar.google.com/calendar/ical/me%40example.com/${secret}/basic.ics`;
    expect(feedAddress(listed, ` ${good} `)).toBe(good);
    expect(feedAddress(listed, good.replace('https:', 'webcal:'))).toBe(good);
    for (const bad of [
      good.replace('https:', 'http:'),
      good.replace('calendar.google.com', 'calendar.google.com.example.net'),
      good.replace('https://', 'https://me:pw@'),
      'https://calendar.google.com/calendar/u/0/r',
      'http://127.0.0.1:8080/calendar/ical/x/basic.ics',
      'hello',
    ]) {
      expect(feedAddress(listed, bad), bad).toBeNull();
    }
  });

  it('is read by an agent that has it, its address sealed and never shown', async () => {
    const calendar = await service();
    const test = await setup();
    const { core, say, items } = test;
    const agent = await core.create(draft('Planner'));
    const wrong = await give(
      test,
      { service: 'google-calendar' },
      `${calendar.origin}/calendar/ical/someone/other/basic.ics`,
      calendar.origin,
    );
    expect(wrong).toEqual({ app: null, failed: 'refused', detail: null });
    expect(core.apps.list()).toEqual([]);

    const done = await give(
      test,
      { service: 'google-calendar' },
      calendar.address,
      calendar.origin,
    );
    expect(done.failed).toBeNull();
    const app = done.app;
    if (app === null) throw new Error('not connected');
    expect(app.lastTest).toMatchObject({ ok: true, tools: ['list_events', 'find_free_time'] });
    expect(places(test)).not.toContain(secret);

    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    await say(
      agent.id,
      'call app-google-calendar.list_events {"from":"2099-01-01","to":"2099-01-31"}',
    );
    const threadId = core.require(agent.id).mainThreadId as string;
    const said = results(items(threadId)).at(-1) ?? '';
    expect(said).toContain('Board meeting');
    expect(JSON.stringify(items(threadId))).not.toContain(secret);

    // The person makes a new address: the old one stops, and a card says so where it stopped.
    calendar.end();
    core.accounts.forget(app.id);
    await say(agent.id, 'call app-google-calendar.list_events {}');
    expect(core.apps.get(app.id)?.signIn?.state).toBe('lapsed');
    expect(JSON.stringify(items(threadId))).not.toContain(secret);
    expect(
      items(threadId).some((item) => item.kind === 'notice' && item.notice.code === 'appLapsed'),
    ).toBe(true);
  });
});
