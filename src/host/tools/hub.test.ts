import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { ToolServerRef } from '../sessions/driver';
import { PROTOCOL_VERSIONS, TEXT_LIMIT_BYTES } from './hub';
import { type TestHub, testHub } from './testing';
import { type ApprovalRequest, ToolError, type ToolsetDefinition } from './types';

/**
 * The hub against the official protocol client and against raw HTTP: the
 * protocol subset, the token, origin, host and peer checks, bounding, the
 * activity log and cancellation.
 */

interface EchoOptions {
  readonly secret: boolean;
}

let slowSaw: AbortSignal | null = null;

const echo: ToolsetDefinition<EchoOptions> = {
  id: 'echo',
  instructions: 'Echo tools for tests.',
  parseOptions: (raw) => {
    if (raw === null) return { secret: false };
    if (typeof raw !== 'object' || typeof (raw as { secret?: unknown }).secret !== 'boolean') {
      throw new Error('echo options must be { secret: boolean }');
    }
    return { secret: (raw as { secret: boolean }).secret };
  },
  tools: [
    {
      name: 'say',
      description: 'Says the text back.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', maxLength: 100 } },
        required: ['text'],
      },
      annotations: { readOnlyHint: true },
      run: async (input) => ({
        content: [{ type: 'text', text: `you said ${String(input.text)}` }],
        target: 'a word',
      }),
    },
    {
      name: 'big',
      description: 'Returns a long text.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => 'é'.repeat(30_000),
    },
    {
      name: 'ask',
      description: 'Asks the person.',
      inputSchema: { type: 'object', properties: {} },
      run: async (_input, context) => {
        if (context.requestApproval === null) {
          throw new ToolError('Nobody to ask', { denied: true });
        }
        const decision = await context.requestApproval(
          { title: 'May I?', detail: null, origin: 'https://example.test' },
          context.signal,
        );
        if (decision === 'deny') throw new ToolError('The person said no', { denied: true });
        return decision;
      },
    },
    {
      name: 'slow',
      description: 'Waits until cancelled.',
      inputSchema: { type: 'object', properties: {} },
      run: (_input, context) => {
        slowSaw = context.signal;
        return new Promise((_resolve, reject) => {
          context.signal.addEventListener('abort', () => reject(new Error('stopped')));
        });
      },
    },
    {
      name: 'hidden',
      description: 'Only when the grant enables it.',
      inputSchema: { type: 'object', properties: {} },
      available: (options) => options.secret,
      run: async () => 'hidden ran',
    },
  ],
};

const other: ToolsetDefinition<null> = {
  id: 'other',
  parseOptions: () => null,
  tools: [
    {
      name: 'noop',
      description: 'Nothing.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => 'ok',
    },
  ],
};

let current: TestHub | null = null;
afterEach(async () => {
  await current?.stop();
  current = null;
  slowSaw = null;
});

function setup(): TestHub {
  current = testHub();
  current.hub.register(echo);
  current.hub.register(other);
  return current;
}

async function connect(server: ToolServerRef): Promise<Client> {
  const client = new Client({ name: 'test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { headers: { ...server.headers } },
  });
  await client.connect(transport);
  return client;
}

interface Reply {
  readonly status: number;
  readonly body: string;
}

function raw(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string; host?: string },
): Promise<Reply> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: options.host ?? target.hostname,
        port: target.port,
        path: target.pathname,
        method: options.method ?? 'POST',
        headers: options.headers,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk: Buffer) => {
          body += chunk.toString('utf8');
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
const json = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

describe('tool hub', { timeout: 30_000 }, () => {
  it('serves the protocol to the official client: initialize, list, call, bounding', async () => {
    const { hub, activity } = setup();
    const grant = await hub.grant({
      sessionKey: 'thread:a',
      toolsets: ['echo'],
      label: 'Thread A',
    });
    expect(grant.servers).toHaveLength(1);
    const server = grant.servers[0] as ToolServerRef;
    // The app's servers carry its name, so they never clash with a person's own
    // `echo` (or `memory`) server, and are marked as the app's own.
    expect(server.name).toBe('complot-echo');
    expect(server.own).toBe(true);
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/echo$/);
    expect(server.headers.Authorization).toMatch(/^Bearer [A-Za-z0-9_-]{43}$/);

    const client = await connect(server);
    expect(client.getServerVersion()?.name).toBe('complot-echo');
    expect(client.getInstructions()).toBe('Echo tools for tests.');
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(['say', 'big', 'ask', 'slow']);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);

    const said = await client.callTool({ name: 'say', arguments: { text: 'hello' } });
    expect(said.isError).toBe(false);
    expect(said.content).toEqual([{ type: 'text', text: 'you said hello' }]);

    const wrong = await client.callTool({ name: 'say', arguments: { text: 3 } });
    expect(wrong.isError).toBe(true);
    expect(JSON.stringify(wrong.content)).toContain('input.text must be a string');
    const extra = await client.callTool({ name: 'say', arguments: { text: 'a', loud: true } });
    expect(JSON.stringify(extra.content)).toContain('input.loud is not a known argument');

    const big = await client.callTool({ name: 'big', arguments: {} });
    const text = (big.content as { type: string; text: string }[])
      .map((part) => part.text)
      .join('');
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(TEXT_LIMIT_BYTES + 200);
    expect(text).toContain(`Cut at ${TEXT_LIMIT_BYTES} bytes`);
    expect(text).not.toContain('�');

    await expect(client.callTool({ name: 'nope', arguments: {} })).rejects.toThrow(/Unknown tool/);

    // The activity log names the target, never the text that was sent.
    const sayEntry = activity.find((entry) => entry.tool === 'say' && entry.outcome === 'ok');
    expect(sayEntry).toMatchObject({
      sessionKey: 'thread:a',
      label: 'Thread A',
      toolset: 'echo',
      target: 'a word',
      error: null,
    });
    expect(JSON.stringify(activity)).not.toContain('hello');
    expect(hub.activity({ sessionKey: 'thread:a', limit: 10, beforeId: null }).length).toBe(
      activity.length,
    );
    await client.close();
  });

  it('names the tools a toolset that asks nothing itself lets through ahead of time', async () => {
    const { hub } = setup();
    hub.register({ ...other, id: 'looks', allowAhead: ['noop'] });
    const grant = await hub.grant({ sessionKey: 'thread:b', toolsets: ['looks'], label: 'B' });
    const server = grant.servers[0] as ToolServerRef;
    // Not the app's own server that asks for itself: its other tools follow the access mode.
    expect(server.own).toBeUndefined();
    expect(server.allowAhead).toEqual(['noop']);
  });

  it('refuses requests without a valid token, with a foreign origin or host, or for another toolset', async () => {
    const { hub } = setup();
    const grant = await hub.grant({ sessionKey: 'thread:b', toolsets: ['echo'], label: 'B' });
    const server = grant.servers[0] as ToolServerRef;
    const auth = server.headers.Authorization as string;

    expect((await raw(server.url, { headers: json, body: LIST })).status).toBe(401);
    const forged = `Bearer ${'A'.repeat(43)}`;
    expect(
      (await raw(server.url, { headers: { ...json, authorization: forged }, body: LIST })).status,
    ).toBe(401);
    expect(
      (
        await raw(server.url, {
          headers: { ...json, authorization: auth, origin: 'https://evil.example' },
          body: LIST,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw(server.url, {
          headers: { ...json, authorization: auth, host: 'evil.example' },
          body: LIST,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await raw(server.url.replace('/mcp/echo', '/mcp/other'), {
          headers: { ...json, authorization: auth },
          body: LIST,
        })
      ).status,
    ).toBe(403);
    expect(
      (await raw(server.url, { method: 'GET', headers: { authorization: auth } })).status,
    ).toBe(405);
    expect(
      (
        await raw(server.url, {
          headers: { 'content-type': 'text/plain', authorization: auth },
          body: LIST,
        })
      ).status,
    ).toBe(415);
    expect(
      (
        await raw(server.url, {
          headers: { ...json, authorization: auth, 'mcp-protocol-version': '1999-01-01' },
          body: LIST,
        })
      ).status,
    ).toBe(400);
    // A newer client may name its own version on initialize: it is answered with ours.
    const init = await raw(server.url, {
      headers: { ...json, authorization: auth, 'mcp-protocol-version': '2099-01-01' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 9,
        method: 'initialize',
        params: {
          protocolVersion: '2099-01-01',
          capabilities: {},
          clientInfo: { name: 't', version: '1' },
        },
      }),
    });
    expect(init.status).toBe(200);
    expect(JSON.parse(init.body).result.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);

    const ok = await raw(server.url, { headers: { ...json, authorization: auth }, body: LIST });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body).result.tools).toHaveLength(4);

    // Notifications are accepted without a body; a batch gets a batch.
    const note = await raw(server.url, {
      headers: { ...json, authorization: auth },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(note.status).toBe(202);
    const batch = await raw(server.url, {
      headers: { ...json, authorization: auth },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 'p', method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
      ]),
    });
    expect(JSON.parse(batch.body)).toEqual([{ jsonrpc: '2.0', id: 'p', result: {} }]);
    const bad = await raw(server.url, { headers: { ...json, authorization: auth }, body: '{' });
    expect(bad.status).toBe(400);

    // Revoking, or granting the same session again, kills the old token.
    const again = await hub.grant({ sessionKey: 'thread:b', toolsets: ['echo'], label: 'B' });
    expect(
      (await raw(server.url, { headers: { ...json, authorization: auth }, body: LIST })).status,
    ).toBe(401);
    const fresh = (again.servers[0] as ToolServerRef).headers.Authorization as string;
    expect(
      (await raw(server.url, { headers: { ...json, authorization: fresh }, body: LIST })).status,
    ).toBe(200);
    again.revoke();
    expect(
      (await raw(server.url, { headers: { ...json, authorization: fresh }, body: LIST })).status,
    ).toBe(401);
    expect(hub.grants()).toHaveLength(0);
  });

  it('listens on loopback only', async () => {
    const { hub } = setup();
    const grant = await hub.grant({ sessionKey: 'thread:c', toolsets: ['echo'], label: 'C' });
    const server = grant.servers[0] as ToolServerRef;
    const port = new URL(server.url).port;
    const external = Object.values(networkInterfaces())
      .flat()
      .find((entry) => entry !== undefined && entry.family === 'IPv4' && !entry.internal);
    if (external !== undefined) {
      await expect(
        raw(`http://${external.address}:${port}/mcp/echo`, { headers: json, body: LIST }),
      ).rejects.toThrow(/ECONNREFUSED/);
    }
    await expect(
      raw(`http://[::1]:${port}/mcp/echo`, { headers: json, body: LIST, host: '::1' }),
    ).rejects.toThrow();
  });

  it('asks through the caller, enables tools by option, and refuses without a way to ask', async () => {
    const { hub, activity } = setup();
    const asked: ApprovalRequest[] = [];
    const grant = await hub.grant({
      sessionKey: 'agent:x',
      toolsets: ['echo', 'other'],
      label: 'Agent X',
      agentId: 'x',
      options: { echo: { secret: true } },
      requestApproval: async (request) => {
        asked.push(request);
        return 'allowForSite';
      },
    });
    expect(grant.servers.map((server) => server.name)).toEqual(['complot-echo', 'complot-other']);
    const client = await connect(grant.servers[0] as ToolServerRef);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('hidden');
    const answer = await client.callTool({ name: 'ask', arguments: {} });
    expect(answer.content).toEqual([{ type: 'text', text: 'allowForSite' }]);
    expect(asked).toEqual([{ title: 'May I?', detail: null, origin: 'https://example.test' }]);
    await client.close();

    await hub.grant({ sessionKey: 'agent:y', toolsets: ['echo'], label: 'Y' });
    const refused = await hub.call('agent:y', 'echo', 'ask', {});
    expect(refused.isError).toBe(true);
    expect(activity.at(-1)).toMatchObject({ tool: 'ask', outcome: 'denied' });
    await expect(hub.call('agent:y', 'echo', 'hidden', {})).rejects.toThrow(/Unknown tool/);
    expect(hub.tools('agent:y').map((tool) => tool.name)).toEqual(['say', 'big', 'ask', 'slow']);

    await expect(
      hub.grant({ sessionKey: 'agent:z', toolsets: ['echo'], label: 'Z', options: { echo: 5 } }),
    ).rejects.toThrow(/echo options/);
    await expect(
      hub.grant({ sessionKey: 'agent:z', toolsets: ['missing'], label: 'Z' }),
    ).rejects.toThrow(/No toolset/);
  });

  it('cancels a running call when the caller goes away or the grant is revoked', async () => {
    const { hub, activity } = setup();
    const grant = await hub.grant({ sessionKey: 'thread:d', toolsets: ['echo'], label: 'D' });
    const server = grant.servers[0] as ToolServerRef;
    const controller = new AbortController();
    const pending = fetch(server.url, {
      method: 'POST',
      headers: { ...json, authorization: server.headers.Authorization as string },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'slow', arguments: {} },
      }),
      signal: controller.signal,
    });
    await expect.poll(() => slowSaw !== null).toBe(true);
    controller.abort();
    await expect(pending).rejects.toThrow();
    await expect.poll(() => slowSaw?.aborted).toBe(true);
    await expect.poll(() => activity.at(-1)?.outcome).toBe('cancelled');

    const inProcess = hub.call('thread:d', 'echo', 'slow', {});
    await expect.poll(() => slowSaw?.aborted === false).toBe(true);
    hub.revoke('thread:d');
    const ended = await inProcess;
    expect(ended.isError).toBe(true);
    expect(JSON.stringify(ended.content)).toContain('The session ended');
  });
});
