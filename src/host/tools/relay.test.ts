import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { ToolServerRef } from '../sessions/driver';
import { STDIO_APP, type TestHub, testHub } from './testing';
import type { ToolsetDefinition } from './types';

/**
 * Connected apps started by a local command reach the coding tools through
 * the hub: one loopback address per app, behind the grant's token, relayed to
 * a process the hub starts on first use and stops by its PID with the grant.
 */

const SECRET = 'kiwi-1234';

const noop: ToolsetDefinition<null> = {
  id: 'noop',
  instructions: 'Nothing.',
  parseOptions: () => null,
  tools: [
    {
      name: 'nothing',
      description: 'Does nothing.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => 'ok',
    },
  ],
};

const hubs: TestHub[] = [];
const clients: Client[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined);
  for (const hub of hubs.splice(0)) await hub.stop();
  delete process.env.COMPLOT_TEST_MARKER;
});

function setup(): TestHub {
  const hub = testHub();
  hub.hub.register(noop);
  hubs.push(hub);
  return hub;
}

async function connect(server: ToolServerRef): Promise<Client> {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: { ...server.headers } },
    }),
  );
  clients.push(client);
  return client;
}

async function whoami(client: Client): Promise<{
  pid: number;
  secretLength: number;
  leaked: string[];
  initialized: number;
  args: string[];
}> {
  const result = await client.callTool({ name: 'whoami', arguments: {} });
  const [part] = result.content as { type: string; text: string }[];
  return JSON.parse(part?.text ?? '{}');
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const relay = (name = 'app-notes') => ({
  name,
  command: process.execPath,
  args: [STDIO_APP, '--flag'],
  cwd: null,
  env: { FIXTURE_SECRET: SECRET },
});

describe('relayed command apps', { timeout: 30_000 }, () => {
  it('offers the app behind the grant’s token, starts it on first use, stops it by PID', async () => {
    const { hub } = setup();
    process.env.COMPLOT_TEST_MARKER = 'host only';
    const grant = await hub.grant({
      sessionKey: 'thread:a',
      toolsets: ['noop'],
      relays: [relay()],
      label: 'A',
    });
    expect(grant.servers.map((server) => [server.name, server.own === true])).toEqual([
      ['complot-noop', true],
      // Someone else's server: it follows the access mode.
      ['app-notes', false],
    ]);
    const server = grant.servers[1] as ToolServerRef;
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/relay-0$/);
    // The secret stays in the host: never in what the session is handed.
    expect(JSON.stringify(grant.servers)).not.toContain(SECRET);

    const client = await connect(server);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['whoami', 'wait']);
    const first = await whoami(client);
    expect(first).toMatchObject({
      secretLength: SECRET.length,
      leaked: [],
      initialized: 1,
      args: ['--flag'],
    });
    expect(alive(first.pid)).toBe(true);

    // A second connection (the tool reconnects) reaches the same process.
    const again = await connect(server);
    expect(await whoami(again)).toMatchObject({ pid: first.pid, initialized: 1 });

    // Another grant's token does not open it.
    const other = await hub.grant({ sessionKey: 'thread:b', toolsets: ['noop'], label: 'B' });
    const borrowed = await fetch(server.url, {
      method: 'POST',
      headers: { ...other.servers[0]?.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(borrowed.status).toBe(403);

    grant.revoke();
    await expect.poll(() => alive(first.pid), { timeout: 10_000 }).toBe(false);
  });

  it('carries a call without a handshake, gives up a cancelled one, and needs no toolset', async () => {
    const { hub } = setup();
    const grant = await hub.grant({
      sessionKey: 'apps:thread:c',
      toolsets: [],
      relays: [relay('app-one')],
      label: 'C',
    });
    const server = grant.servers[0] as ToolServerRef;
    // The demo tool and some tools call without initializing first.
    const plain = await fetch(server.url, {
      method: 'POST',
      headers: { ...server.headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'whoami', arguments: {} },
      }),
    });
    const answer = (await plain.json()) as {
      id: number;
      result: { content: { text: string }[] };
    };
    expect(answer.id).toBe(7);
    const { pid } = JSON.parse(answer.result.content[0]?.text ?? '{}') as { pid: number };

    const client = await connect(server);
    const controller = new AbortController();
    const waiting = client.callTool({ name: 'wait', arguments: {} }, undefined, {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);
    await expect(waiting).rejects.toThrow();
    // Still serving after the cancel.
    expect((await whoami(client)).pid).toBe(pid);

    await hub.stop();
    hubs.splice(0);
    await expect.poll(() => alive(pid), { timeout: 10_000 }).toBe(false);
  });

  it('says why when the app does not start', async () => {
    const { hub } = setup();
    const grant = await hub.grant({
      sessionKey: 'thread:d',
      toolsets: [],
      relays: [{ ...relay(), command: join(import.meta.dirname, 'no-such-app.exe') }],
      label: 'D',
    });
    const server = grant.servers[0] as ToolServerRef;
    const response = await fetch(server.url, {
      method: 'POST',
      headers: { ...server.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    const body = (await response.json()) as { error?: { message: string } };
    expect(body.error?.message).toMatch(/^The app app-notes did not start/);
  });
});
