import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Logger } from '../../node/log';
import type { GrantRecord, ToolHub } from './hub';
import { PROTOCOL_VERSIONS } from './hub';

/** Largest request body accepted. */
const MAX_BODY = 1024 * 1024;
const LOOPBACK = new Set(['127.0.0.1', '::ffff:127.0.0.1', '::1']);
const PATH = /^\/mcp\/([a-z][a-z0-9-]{0,31})\/?$/;
const BEARER = /^Bearer ([A-Za-z0-9_-]{20,200})$/;

/**
 * The tool hub's HTTP face: the streamable HTTP transport of the Model Context
 * Protocol, JSON responses only, no protocol sessions. Bound to 127.0.0.1 on a
 * random port. A request is refused unless it comes from loopback, names this
 * server as its host, carries no browser `Origin`, and holds a live token for
 * the toolset in its path.
 */
export class HubServer {
  readonly #server: Server;
  readonly #hub: ToolHub;
  readonly #log: Logger;
  readonly #port: number;

  private constructor(server: Server, hub: ToolHub, log: Logger) {
    this.#server = server;
    this.#hub = hub;
    this.#log = log;
    this.#port = (server.address() as AddressInfo).port;
  }

  static async start(options: { hub: ToolHub; log: Logger }): Promise<HubServer> {
    let instance: HubServer | null = null;
    const server = createServer((req, res) => {
      if (instance === null) {
        res.writeHead(503).end();
        return;
      }
      void instance.#handle(req, res);
    });
    // Receiving a request must be quick. Answering it may wait on the person,
    // so there is no response timeout.
    server.requestTimeout = 60_000;
    server.headersTimeout = 30_000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    instance = new HubServer(server, options.hub, options.log);
    options.log.info('listening', { port: instance.#port });
    return instance;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.#port}`;
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const refuse = (status: number, reason: string, headers: Record<string, string> = {}) => {
      this.#log.warn('refused', { status, reason, method: req.method });
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', ...headers });
      res.end(reason);
    };

    if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return refuse(403, 'Loopback only');
    const host = req.headers.host ?? '';
    if (host !== `127.0.0.1:${this.#port}` && host !== `localhost:${this.#port}`) {
      return refuse(403, 'Unexpected host');
    }
    if (req.headers.origin !== undefined) return refuse(403, 'Browser requests are refused');

    const match = PATH.exec((req.url ?? '').split('?')[0] ?? '');
    const toolset = match?.[1];
    if (toolset === undefined) return refuse(404, 'Not found');

    const bearer = BEARER.exec(req.headers.authorization ?? '');
    const token = bearer?.[1];
    if (token === undefined) {
      return refuse(401, 'A bearer token is required', { 'www-authenticate': 'Bearer' });
    }
    const grant = this.#hub.authorize(token, toolset);
    if (grant === 'unknown') {
      return refuse(401, 'The token is not valid', { 'www-authenticate': 'Bearer' });
    }
    if (grant === 'forbidden') return refuse(403, 'The token does not grant this toolset');

    if (req.method === 'GET' || req.method === 'DELETE') {
      // No server-initiated stream and no protocol sessions.
      return refuse(405, 'Method not allowed', { allow: 'POST' });
    }
    if (req.method !== 'POST') return refuse(405, 'Method not allowed', { allow: 'POST' });

    const type = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') return refuse(415, 'Expected application/json');

    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch (error) {
      if (error instanceof BodyTooLarge) return refuse(413, 'The request is too large');
      return this.#json(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
    }

    // A dropped connection (the tool interrupted its turn) cancels the calls.
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort(new Error('The caller went away'));
    });

    const messages = Array.isArray(body) ? body : [body];
    if (messages.length === 0) {
      return this.#json(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Empty batch' },
      });
    }
    // The version header names the negotiated version, so it is checked after
    // initialize only: a newer client may send its own on the initialize itself.
    const version = req.headers['mcp-protocol-version'];
    const initializing = messages.some(
      (message) => (message as { method?: unknown } | null)?.method === 'initialize',
    );
    if (!initializing && typeof version === 'string' && !PROTOCOL_VERSIONS.includes(version)) {
      return refuse(400, `Unsupported protocol version ${version}`);
    }
    const answers = (
      await Promise.all(
        messages.map((message) => this.#dispatch(grant, toolset, message, controller.signal)),
      )
    ).filter((answer) => answer !== null);
    if (answers.length === 0) {
      res.writeHead(202).end();
      return;
    }
    this.#json(res, 200, Array.isArray(body) ? answers : answers[0]);
  }

  async #dispatch(
    grant: GrantRecord,
    toolset: string,
    message: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    try {
      return await this.#hub.dispatch(grant, toolset, message, signal);
    } catch (error) {
      this.#log.error('dispatch failed', { error });
      const id = (message as { id?: unknown } | null)?.id;
      return {
        jsonrpc: '2.0',
        id: typeof id === 'string' || typeof id === 'number' ? id : null,
        error: { code: -32603, message: 'Internal error' },
      };
    }
  }

  #json(res: ServerResponse, status: number, value: unknown): void {
    if (res.destroyed) return;
    const text = JSON.stringify(value);
    res.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(text),
    });
    res.end(text);
  }
}

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new BodyTooLarge());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
