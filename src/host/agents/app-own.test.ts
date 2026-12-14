import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { type StandIn, startStandIn } from '../../../scripts/lib/standin-mail';
import type { AgentDraft } from '../../shared/agents';
import { ownAppRedirect } from '../../shared/app-catalog';
import { makeCore, results, until } from './testing';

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

/** A port nothing on this computer listens on right now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

const CLIENT = 'invented-client-4410';
const SECRET = 'invented-secret-93ab';

/** A service that lets in only apps a person registered with it, and the person's own app there. */
async function stand(port: number, secret: string | null = SECRET): Promise<StandIn> {
  const server = await startStandIn({
    name: 'Mail',
    registration: false,
    authMethods: secret === null ? ['none'] : ['client_secret_basic', 'client_secret_post'],
    ownApps: [{ clientId: CLIENT, secret, redirectUri: ownAppRedirect(port) }],
    seed: [{ from: 'ana@example.com', subject: 'Invoice March', body: 'The invoice is attached.' }],
  });
  cleanup.push(() => server.close());
  return server;
}

async function setup() {
  const port = await freePort();
  const pages: string[] = [];
  const test = await makeCore({
    openUrl: async (url) => {
      pages.push(url);
    },
    ownAppPort: port,
  });
  cleanup.push(test.dispose);
  const signIn = async (server: StandIn, decision: 'allow' | 'deny' = 'allow'): Promise<void> => {
    const seen = pages.length;
    await until(() => pages.length > seen);
    const back = await server.approve(pages.at(-1) as string, decision);
    // The browser goes to localhost: this computer's own address, as the person's browser would.
    await fetch(back);
  };
  const stateOf = (id: string) => test.core.apps.get(id)?.signIn;
  return { ...test, port, pages, signIn, stateOf };
}

describe("a service reached through the person's own app", () => {
  it('signs in with its client ID and secret, keeps the secret sealed, and forgets it on Remove', async () => {
    const { core, port, pages, signIn, stateOf, harness, events, say, items } = await setup();
    const server = await stand(port);
    const agent = await core.create(draft('Seller'));

    const app = core.connectOwnApp('hubspot', server.url, ` ${CLIENT} `.trim(), SECRET);
    expect(app.transport).toMatchObject({ kind: 'account', service: 'hubspot', clientId: CLIENT });
    await signIn(server);
    await until(() => stateOf(app.id)?.state === 'connected');
    // No app registered itself: the person's own app was used, returning to the fixed address.
    expect(server.registrations).toEqual([]);
    expect(new URL(pages[0] as string).searchParams.get('redirect_uri')).toBe(ownAppRedirect(port));

    // The secret is sealed with the sign-in: never in clear, in an event or the interface's list.
    const places = [
      JSON.stringify(harness.db.prepare('SELECT * FROM agents_apps').all()),
      JSON.stringify(events),
      JSON.stringify(core.apps.list()),
    ].join('\n');
    expect(places).not.toContain(SECRET);
    expect(places).toContain('sealed:');

    // Like any app: it reaches an agent once switched on, through the hub.
    core.apps.grant(app.id, { kind: 'agent', agentId: agent.id }, true, 2);
    await say(agent.id, 'call app-hubspot.list_mail {}');
    const threadId = core.require(agent.id).mainThreadId as string;
    expect(results(items(threadId)).at(-1)).toContain('Invoice March');
    expect(JSON.stringify(items(threadId))).not.toContain(SECRET);

    await core.removeApp(app.id);
    expect(core.apps.get(app.id)).toBeNull();
    expect(harness.db.prepare('SELECT secret FROM agents_apps').all()).toEqual([]);
  });

  it('signs in with a client ID alone where the service gives no secret', async () => {
    const { core, port, signIn, stateOf } = await setup();
    const server = await stand(port, null);
    const app = core.connectOwnApp('meta-ads', server.url, CLIENT, null);
    await signIn(server);
    await until(() => stateOf(app.id)?.state === 'connected');
  });

  it('says, before the browser opens, that the service does not know the client ID', async () => {
    const { core, port, pages, stateOf } = await setup();
    const server = await stand(port);
    const app = core.connectOwnApp('hubspot', server.url, 'invented-unknown-client', SECRET);
    await until(() => stateOf(app.id)?.state === 'failed');
    expect(stateOf(app.id)?.reason).toBe('unknownClient');
    expect(pages).toEqual([]);
  });

  it('says, before the browser opens, that the app does not list this return address', async () => {
    const { core, pages, stateOf } = await setup();
    // The app was registered with another port than the one this computer returns to.
    const server = await stand(await freePort());
    const app = core.connectOwnApp('hubspot', server.url, CLIENT, SECRET);
    await until(() => stateOf(app.id)?.state === 'failed');
    expect(stateOf(app.id)?.reason).toBe('redirectMismatch');
    expect(pages).toEqual([]);
  });

  it('says the service refused the secret, keeps nothing, and asks for it again on Try again', async () => {
    const { core, port, signIn, stateOf, harness } = await setup();
    const server = await stand(port);
    const app = core.connectOwnApp('hubspot', server.url, CLIENT, 'invented-wrong-secret');
    await signIn(server);
    await until(() => stateOf(app.id)?.state === 'failed');
    expect(stateOf(app.id)?.reason).toBe('wrongSecret');
    expect(JSON.stringify(harness.db.prepare('SELECT * FROM agents_apps').all())).not.toContain(
      'invented-wrong-secret',
    );
    // A secret that was never kept cannot be used again: the person pastes it.
    core.reconnectApp(app.id);
    await until(() => stateOf(app.id)?.state === 'failed');
    expect(stateOf(app.id)?.reason).toBe('wrongSecret');
    // The right one, given again, works; the app is the same one.
    const again = core.connectOwnApp('hubspot', server.url, CLIENT, SECRET);
    expect(again.id).toBe(app.id);
    await signIn(server);
    await until(() => stateOf(app.id)?.state === 'connected');
  });

  it('says the port it returns to is taken on this computer', async () => {
    const { core, port, stateOf } = await setup();
    const server = await stand(port);
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(port, '127.0.0.1', () => resolve()));
    cleanup.push(() => new Promise<void>((resolve) => taken.close(() => resolve())));
    const app = core.connectOwnApp('hubspot', server.url, CLIENT, SECRET);
    await until(() => stateOf(app.id)?.state === 'failed');
    expect(stateOf(app.id)?.reason).toBe('portBusy');
  });

  it('takes a secret only where the service gives one, and only for a service that takes an app', async () => {
    const { core } = await setup();
    expect(() => core.connectOwnApp('hubspot', 'https://example.com/mcp', CLIENT, null)).toThrow(
      /secret/,
    );
    expect(() => core.connectOwnApp('notion', 'https://example.com/mcp', CLIENT, null)).toThrow(
      /does not take an app of your own/,
    );
  });
});
