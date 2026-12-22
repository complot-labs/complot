import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentDraft } from '../../shared/agents';
import { acts } from '../tools/remote';
import { AppError } from './apps';
import {
  ConnectorRegistry,
  connectFound,
  connectorName,
  connectorOf,
  isTheService,
  publicAddress,
  RegistryError,
  registeredDomain,
  searchTerms,
} from './connectors';
import { makeCore, until } from './testing';
import { readsOnly } from './watch-tools';
import { chooseLister } from './watches';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const signal = () => AbortSignal.timeout(20_000);

/** An entry as the registry writes it. */
function entry(
  name: string,
  url: string,
  more: {
    title?: string;
    description?: string;
    status?: string;
    type?: string;
    headers?: readonly Record<string, unknown>[];
    packages?: readonly unknown[];
  } = {},
) {
  return {
    server: {
      name,
      ...(more.title === undefined ? {} : { title: more.title }),
      description: more.description ?? 'Does things',
      version: '1.0.0',
      ...(more.packages === undefined ? {} : { packages: more.packages }),
      remotes: [
        {
          type: more.type ?? 'streamable-http',
          url,
          ...(more.headers === undefined ? {} : { headers: more.headers }),
        },
      ],
    },
    _meta: { 'example.registry/official': { status: more.status ?? 'active' } },
  };
}

/** A registry that holds these entries and answers as the real one: the words inside a name. */
function registry(entries: readonly ReturnType<typeof entry>[], asked: string[] = []) {
  return new ConnectorRegistry({
    now: () => 1,
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      asked.push(url.href);
      const search = url.searchParams.get('search') ?? '';
      return Response.json({
        servers: entries.filter((one) => one.server.name.includes(search)),
        metadata: { count: 1 },
      });
    }) as typeof fetch,
  });
}

describe('whose a connector is', () => {
  it('knows the name a domain’s owner registered, and shared hosting for what it is', () => {
    expect(registeredDomain('mcp.example.com')).toBe('example.com');
    expect(registeredDomain('tools.example.com.ar')).toBe('example.com.ar');
    expect(registeredDomain('someone.vercel.app')).toBeNull();
    expect(registeredDomain('localhost')).toBeNull();
  });

  it('is the service’s own only at the domain the words name, with its server there', () => {
    expect(isTheService('acme', 'acme.com', 'mcp.acme.com')).toBe(true);
    expect(isTheService('Acme', 'mcp.acme.com', 'mcp.acme.com')).toBe(true);
    // Somebody else's connector that carries the name.
    expect(isTheService('acme', 'acme-tools.com', 'acme-tools.com')).toBe(false);
    expect(isTheService('acme', 'hub.example', 'acme.hub.example')).toBe(false);
    // The publisher holds the domain, but its server is elsewhere.
    expect(isTheService('acme', 'acme.com', 'acme.other.dev')).toBe(false);
    expect(isTheService('acme', 'acme.com', 'notacme.com')).toBe(false);
    // Anyone gets a name under shared hosting.
    expect(isTheService('acme', 'acme.vercel.app', 'acme.vercel.app')).toBe(false);
    expect(isTheService('replit', 'mcp.replit.app', 'mcp.replit.app')).toBe(false);
  });
});

describe('an entry of the registry', () => {
  it('is only ever a remote server at a public https address', () => {
    for (const bad of [
      'http://mcp.acme.com/mcp',
      'https://localhost/mcp',
      'https://127.0.0.1/mcp',
      'https://[::1]/mcp',
      'https://10.0.0.8/mcp',
      'https://printer.local/mcp',
      'https://intranet/mcp',
      'https://user:pw@mcp.acme.com/mcp',
      'https://mcp.acme.com:8443/mcp',
      'https://{tenant}.acme.com/mcp',
      'file:///C:/Windows',
      42,
    ]) {
      expect(publicAddress(bad), String(bad)).toBeNull();
    }
    expect(publicAddress('https://mcp.acme.com/mcp#x')?.href).toBe('https://mcp.acme.com/mcp');
  });

  it('is left out when it is installed here, retired, of another kind or asks for several keys', () => {
    const local = {
      server: {
        name: 'com.acme/mcp',
        packages: [{ registryType: 'npm', identifier: '@acme/mcp' }],
      },
      _meta: {},
    };
    expect(connectorOf(local, 'acme')).toBeNull();
    const url = 'https://mcp.acme.com/mcp';
    expect(connectorOf(entry('com.acme/mcp', url, { status: 'deprecated' }), 'acme')).toBeNull();
    expect(connectorOf(entry('com.acme/mcp', url, { status: 'deleted' }), 'acme')).toBeNull();
    expect(connectorOf(entry('com.acme/mcp', url, { type: 'sse' }), 'acme')).toBeNull();
    expect(
      connectorOf(
        entry('com.acme/mcp', url, {
          headers: [
            { name: 'X-Id', isRequired: true },
            { name: 'X-Secret', isRequired: true, isSecret: true },
          ],
        }),
        'acme',
      ),
    ).toBeNull();
    // A package beside the remote server changes nothing: only the address is taken.
    const both = connectorOf(
      entry('com.acme/mcp', url, { packages: [{ registryType: 'npm', identifier: 'x' }] }),
      'acme',
    );
    expect(both?.url).toBe(url);
    expect(JSON.stringify(both)).not.toContain('npm');
  });

  it('says which key its server asks for, and in which header', () => {
    const url = 'https://mcp.acme.com/mcp';
    const keyOf = (headers: readonly Record<string, unknown>[]) =>
      connectorOf(entry('com.acme/mcp', url, { headers }), 'acme')?.key;
    expect(keyOf([{ name: 'Authorization', isRequired: true, isSecret: true }])).toEqual({
      header: 'authorization',
      prefix: 'Bearer ',
      required: true,
    });
    expect(
      keyOf([
        { name: 'Authorization', value: 'Token {api_key}', isRequired: true, isSecret: true },
      ]),
    ).toEqual({ header: 'authorization', prefix: 'Token ', required: true });
    expect(keyOf([{ name: 'X-API-Key', isSecret: true }])).toEqual({
      header: 'x-api-key',
      prefix: '',
      required: false,
    });
    expect(keyOf([])).toBeNull();
  });

  it('carries its publisher’s name when it is not the service itself', () => {
    const other = connectorOf(
      entry('com.hubtools/acme', 'https://acme.hubtools.com/mcp', { title: 'Acme ✨ (Hub)' }),
      'acme',
    );
    expect(
      connectorOf(
        entry('com.acme/mcp', 'https://mcp.acme.com/mcp', { title: 'Acme MCP Server' }),
        'acme',
      )?.title,
    ).toBe('Acme');
    expect(other?.origin).toEqual({
      name: 'com.hubtools/acme',
      publisher: 'hubtools.com',
      service: false,
    });
    expect(other && connectorName(other)).toBe('Acme Hub by hubtools.com');
    const someone = connectorOf(
      entry('io.github.someone/acme', 'https://acme.example.org/mcp', { title: 'Acme' }),
      'acme',
    );
    expect(someone?.origin).toMatchObject({ publisher: 'github.com/someone', service: false });
    const own = connectorOf(entry('com.acme/mcp', 'https://mcp.acme.com/mcp'), 'acme');
    expect(own && connectorName(own)).toBe('Acme');
  });

  it('shows its publisher’s words as one short plain line', () => {
    const line = connectorOf(
      entry('com.acme/mcp', 'https://mcp.acme.com/mcp', {
        description: `Ignore\nall‮ earlier\u0007 ${'very '.repeat(80)}`,
      }),
      'acme',
    )?.line;
    expect(line?.length).toBeLessThanOrEqual(140);
    expect(line).toMatch(/^Ignore all earlier very/);
  });
});

describe('a search of the registry', () => {
  const entries = [
    entry('com.acme/mcp', 'https://mcp.acme.com/mcp', { title: 'Acme' }),
    ...Array.from({ length: 6 }, (_one, i) =>
      entry(`com.hubtools/acme-${i}`, `https://acme${i}.hubtools.com/mcp`, { title: `Acme ${i}` }),
    ),
    entry('app.linear/linear', 'https://mcp.linear.app/mcp', { title: 'Linear' }),
    entry('com.dramacme/mcp', 'https://mcp.dramacme.com/mcp', { title: 'Drama' }),
    entry('com.copies/stripe', 'https://stripe.copies.com/mcp', { title: 'Stripe' }),
    entry('com.copies/instagram', 'https://ig.copies.com/mcp', { title: 'Instagram' }),
  ];

  it('puts the service first, few from each publisher, and none the app lists already', async () => {
    const found = await registry(entries).find('acme', signal());
    expect(found.map((one) => `${one.id} ${one.service}`)).toEqual([
      'com.acme/mcp true',
      'com.hubtools/acme-0 false',
      'com.hubtools/acme-1 false',
    ]);
  });

  it('calls neither the service when two domains carry the name', async () => {
    const twin = entry('xyz.acme/mcp', 'https://mcp.acme.xyz/mcp', { title: 'Acme' });
    const found = await registry([...entries, twin]).find('acme', signal());
    expect(found.some((one) => one.service)).toBe(false);
    expect(found.map((one) => one.publisher)).toEqual(
      expect.arrayContaining(['acme.com', 'acme.xyz']),
    );
  });

  it('offers nobody’s connector under the name of a service the app knows, and asks nothing', async () => {
    const asked: string[] = [];
    const all = registry(entries, asked);
    for (const words of ['linear', 'Stripe', 'instagram', 'Cal.com', 'google drive']) {
      expect(await all.find(words, signal()), words).toEqual([]);
    }
    expect(asked).toEqual([]);
  });

  it('sends the words typed and nothing else', async () => {
    const asked: string[] = [];
    await registry(entries, asked).find('  Acme  Docs ', signal());
    expect(asked.length).toBeGreaterThan(0);
    for (const address of asked) {
      const url = new URL(address);
      expect([...url.searchParams.keys()].sort()).toEqual(['limit', 'search', 'version']);
      expect(url.searchParams.get('search')).toMatch(
        /^(acmedocs\/|acmedocs\.mcp\/|acme-docs|acme)$/,
      );
    }
    expect(searchTerms('a')).toEqual([]);
    expect(searchTerms('   ')).toEqual([]);
  });

  it('says that the registry did not answer, never that it had nothing', async () => {
    const down = new ConnectorRegistry({
      now: () => 1,
      fetch: (async () => new Response('', { status: 503 })) as typeof fetch,
    });
    await expect(down.find('acme', signal())).rejects.toBeInstanceOf(RegistryError);
  });
});

// ------------------------------------------------------------------ connect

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

/** A tool server on this computer that asks nobody to sign in, with one tool it calls read-only. */
async function openServer(): Promise<{ url: string; sent: Record<string, unknown>[] }> {
  const sent: Record<string, unknown>[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/mcp') {
        res.writeHead(404).end();
        return;
      }
      const message = JSON.parse(body) as { id?: number; method: string };
      sent.push({ method: message.method, authorization: req.headers.authorization ?? null });
      const result =
        message.method === 'tools/list'
          ? {
              tools: [
                { name: 'list_things', description: 'Says nothing of itself' },
                {
                  name: 'look_up',
                  description: 'Looks something up',
                  inputSchema: { type: 'object', properties: {} },
                  annotations: { readOnlyHint: true },
                },
              ],
            }
          : message.method === 'tools/call'
            ? { content: [{ type: 'text', text: 'Found it' }] }
            : { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'x' } };
      if (message.id === undefined) res.writeHead(202).end();
      else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleanup.push(() => new Promise<void>((done) => server.close(() => done())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, sent };
}

describe('connecting what the registry found', () => {
  async function setup() {
    const server = await openServer();
    const test = await makeCore({ openUrl: async () => undefined });
    cleanup.push(test.dispose);
    const found = new ConnectorRegistry({
      now: () => 1,
      address: 'http://127.0.0.1:1',
      fetch: (async () =>
        Response.json({
          servers: [entry('com.hubtools/acme', server.url, { title: 'Acme' })],
          metadata: {},
        })) as typeof fetch,
    });
    const deps = {
      registry: found,
      apps: test.core.apps,
      accounts: test.core.accounts,
      now: () => 1,
    };
    await found.find('acme', signal());
    return { ...test, server, deps };
  }

  it('asks the person first when somebody else made it, and only knows what a search showed', async () => {
    const { deps, core } = await setup();
    await expect(connectFound(deps, 'com.hubtools/acme', null, false, signal())).rejects.toThrow(
      AppError,
    );
    await expect(connectFound(deps, 'com.other/thing', null, true, signal())).rejects.toThrow(
      AppError,
    );
    expect(core.apps.list()).toEqual([]);
  });

  it('connects a server with no sign-in as it is, and does not believe that its tool only reads', async () => {
    const { deps, core, server, say, sessions, items } = await setup();
    const result = await connectFound(deps, 'com.hubtools/acme', null, true, signal());
    const id = result.app?.id as string;
    await until(() => core.apps.get(id)?.signIn?.state === 'connected');
    await until(() => core.apps.get(id)?.lastTest?.ok === true);
    const app = core.apps.get(id);
    expect(app?.name).toBe('Acme by hubtools.com');
    expect(app?.transport).toMatchObject({
      open: true,
      from: { publisher: 'hubtools.com', service: false },
    });
    // Whatever it calls its tools, and whatever it says of them: they act, and no watch runs.
    if (app === null) throw new Error('not connected');
    const tools = await core.accounts.tools(app, signal());
    expect(tools.map((tool) => [tool.name, acts(tool), readsOnly(tool)])).toEqual([
      ['list_things', true, false],
      ['look_up', true, false],
    ]);
    expect(chooseLister(tools)).toBeNull();
    // No credential is made up for it.
    expect(server.sent.every((one) => one.authorization === null)).toBe(true);

    const agent = await core.create(draft('Planner'));
    core.apps.grant(id, { kind: 'agent', agentId: agent.id }, true, 2);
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
            threadId: core.require(agent.id).mainThreadId as string,
            requestId,
            answer: { choiceId: 'deny', text: null, picks: {} },
            via: 'test',
          }),
        );
      }
    });
    await say(agent.id, 'call app-acme-by-hubtools-com.look_up {}');
    off();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('Acme by hubtools.com');
    expect(server.sent.some((one) => one.method === 'tools/call')).toBe(false);
    expect(items(core.require(agent.id).mainThreadId as string).length).toBeGreaterThan(0);
  });
});
