/**
 * TEST ONLY, never packaged: a stand-in for a service whose own tool server
 * takes a key the person made on the service's page, on 127.0.0.1. It speaks
 * streamable HTTP and reads the key from the header the service names (a
 * bearer token by default). How it behaves is chosen at start:
 *
 *   - `ok`: takes the one key it was given, and offers its tools;
 *   - `refuse`: answers every request 401, whatever the key;
 *   - `slow`: takes the key, but waits `delayMs` before every answer;
 *   - its tools: a small task list (`list_tasks`, `add_task`), or `tools`
 *     made-up read-only tools (200 for the many-tools case).
 *
 * The key it takes is invented by the test; it records every header value it
 * was sent, so a test can prove the key went there and nowhere else.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface KeyStandInOptions {
  readonly name?: string;
  /** The key it takes. */
  readonly key: string;
  /** The header the key travels in, lowercase (default `authorization`). */
  readonly header?: string;
  /** What comes before the key in that header (default `Bearer `). */
  readonly prefix?: string;
  readonly mode?: 'ok' | 'refuse' | 'slow';
  /** For `slow`: milliseconds before each answer (default 15 s). */
  readonly delayMs?: number;
  /** Made-up tools to offer instead of the task list. */
  readonly tools?: number;
}

export interface KeyStandIn {
  readonly origin: string;
  /** The tool server's address. */
  readonly url: string;
  /** Tool calls in order, by name. */
  readonly calls: readonly string[];
  /** Tasks added through `add_task`. */
  readonly tasks: readonly string[];
  /** Every value the key's header carried, in order (the test's own invented keys). */
  readonly seen: readonly string[];
  /** The key stops working: every later request is refused. */
  revoke(): void;
  /** From now on it takes this key (a new one the person made). */
  accept(key: string): void;
  close(): Promise<void>;
}

interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations?: Record<string, unknown>;
}

const TASK_TOOLS: readonly Tool[] = [
  {
    name: 'list_tasks',
    description: 'Lists the open tasks.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_task',
    description: 'Adds a task.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
    },
    annotations: { readOnlyHint: false },
  },
];

function madeUp(count: number): Tool[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `report_${String(i + 1).padStart(3, '0')}`,
    description: `Reads report number ${i + 1} of the stand-in.`,
    inputSchema: { type: 'object', properties: { since: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  }));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function json(res: ServerResponse, status: number, body: unknown, headers = {}): void {
  res
    .writeHead(status, { 'content-type': 'application/json', ...headers })
    .end(JSON.stringify(body));
}

export async function startKeyStandIn(options: KeyStandInOptions): Promise<KeyStandIn> {
  const header = options.header ?? 'authorization';
  const prefix = options.prefix ?? 'Bearer ';
  const mode = options.mode ?? 'ok';
  const tools = options.tools === undefined ? TASK_TOOLS : madeUp(options.tools);
  const calls: string[] = [];
  const tasks: string[] = ['Write the quarterly summary'];
  const seen: string[] = [];
  let revoked = false;
  let accepted = options.key;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (path !== '/mcp') {
      res.writeHead(404).end();
      return;
    }
    const raw = req.headers[header];
    const value = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
    seen.push(value);
    const body = await readBody(req);
    if (mode === 'slow')
      await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 15_000));
    if (mode === 'refuse' || revoked || value !== `${prefix}${accepted}`) {
      res.writeHead(401).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    const message = JSON.parse(body) as {
      id?: number | string;
      method?: string;
      params?: Record<string, unknown>;
    };
    if (message.id === undefined) {
      res.writeHead(202).end();
      return;
    }
    const reply = (result: unknown): void =>
      json(res, 200, { jsonrpc: '2.0', id: message.id, result }, { 'mcp-session-id': 'standin' });
    switch (message.method) {
      case 'initialize':
        reply({
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'standin-key', version: '1' },
        });
        return;
      case 'tools/list':
        reply({ tools });
        return;
      case 'tools/call': {
        const name = String(message.params?.name ?? '');
        const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
        calls.push(name);
        const text = (value: unknown) =>
          reply({
            content: [{ type: 'text', text: JSON.stringify(value) }],
            structuredContent: value,
          });
        if (name === 'list_tasks') {
          text({ tasks: tasks.map((title, i) => ({ id: `t${i + 1}`, title })) });
          return;
        }
        if (name === 'add_task') {
          tasks.push(String(args.title));
          text({ added: true });
          return;
        }
        if (/^report_\d{3}$/.test(name) && tools.some((tool) => tool.name === name)) {
          text({ report: name, rows: [] });
          return;
        }
        json(res, 200, {
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32602, message: 'Unknown tool' },
        });
        return;
      }
      default:
        json(res, 200, {
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32601, message: 'Method not found' },
        });
    }
  };

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    url: `${origin}/mcp`,
    calls,
    tasks,
    seen,
    revoke() {
      revoked = true;
    },
    accept(key) {
      accepted = key;
      revoked = false;
    },
    close() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
