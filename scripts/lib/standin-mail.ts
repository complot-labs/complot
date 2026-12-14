/**
 * TEST ONLY, never packaged: a stand-in for a mail service that publishes its
 * own tool server behind its own sign-in, on 127.0.0.1. One HTTP server holds
 * both halves:
 *
 *   - an authorization server: metadata, dynamic client registration, a
 *     sign-in page with Allow and Deny (the test plays the person there),
 *     PKCE S256, `resource` checked, rotated refresh tokens; or, for a
 *     service that lets in only apps registered with it, the apps a person
 *     registered beforehand (`ownApps`): an unknown client ID or a return
 *     address the app does not list is refused on the sign-in page, a wrong
 *     secret at the token endpoint;
 *   - a tool server over streamable HTTP with a bearer token: a mailbox the
 *     test drops messages into, tools to list, read, send and move mail.
 *
 * Unit tests, the smoke test and the picture scripts start it; the app is
 * pointed at it through test hooks that a packaged build never reads.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StandInMessage {
  readonly id: string;
  readonly from: string;
  readonly subject: string;
  readonly body: string;
  readonly receivedAt: number;
}

export interface StandInOptions {
  /** Seconds an access token lasts (default 3600). */
  readonly accessSeconds?: number;
  /** Registration offered (default true): without it a client cannot sign in. */
  readonly registration?: boolean;
  /** Messages already in the mailbox. */
  readonly seed?: readonly Pick<StandInMessage, 'from' | 'subject' | 'body'>[];
  readonly name?: string;
  /** Apps a person registered with the service beforehand (with `registration: false`). */
  readonly ownApps?: readonly {
    readonly clientId: string;
    readonly secret: string | null;
    readonly redirectUri: string;
  }[];
  /** How its token endpoint takes a secret (default `['none']`). */
  readonly authMethods?: readonly string[];
  /** More tools beside the mail tools: each answers with what `answer` returns, as JSON. */
  readonly tools?: readonly StandInTool[];
}

export interface StandInTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations?: Record<string, unknown>;
  answer(args: Record<string, unknown>): unknown;
}

export interface StandIn {
  readonly origin: string;
  /** The tool server's address. */
  readonly url: string;
  readonly mailbox: readonly StandInMessage[];
  readonly sent: readonly {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
  }[];
  readonly moved: readonly { readonly id: string; readonly folder: string }[];
  readonly registrations: readonly Record<string, unknown>[];
  /** Tool calls in order, by name. */
  readonly calls: readonly string[];
  /** Every token it ever gave out (to check a session never carried one). */
  readonly issued: () => readonly string[];
  drop(message: Pick<StandInMessage, 'from' | 'subject' | 'body'>): StandInMessage;
  /**
   * Plays the person on the sign-in page: opens the authorization address,
   * presses Allow (or Deny) and returns where the browser would be sent.
   */
  approve(authorizeUrl: string, decision?: 'allow' | 'deny'): Promise<string>;
  /** Every access token stops working; refresh tokens still do. */
  expireAccess(): void;
  /** Every token stops working: the sign-in lapsed. */
  revoke(): void;
  /** The tool server takes requests and answers none of them, until `release`. */
  stall(): void;
  /** The tool server answers again; the requests it held are dropped unanswered. */
  release(): void;
  /** The network is gone: connections are refused until `mend` (same address, same sign-ins). */
  cut(): Promise<void>;
  mend(): Promise<void>;
  close(): Promise<void>;
}

interface Pending {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly state: string;
  readonly resource: string;
}

const TOOLS = [
  {
    name: 'list_mail',
    description: 'Lists the newest messages in the inbox.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'read_mail',
    description: 'Reads one message.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'send_mail',
    description: 'Sends a message.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'move_mail',
    description: 'Moves a message to a folder.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, folder: { type: 'string' } },
      required: ['id', 'folder'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
];

const token = (prefix: string): string => `${prefix}_${randomBytes(18).toString('base64url')}`;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      text += chunk;
    });
    req.on('end', () => resolve(text));
    req.on('error', reject);
  });
}

function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res
    .writeHead(status, { 'content-type': 'application/json', ...headers })
    .end(JSON.stringify(body));
}

const loopbackRedirect = (uri: string): boolean => {
  try {
    const url = new URL(uri);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
};

export async function startStandIn(options: StandInOptions = {}): Promise<StandIn> {
  const accessSeconds = options.accessSeconds ?? 3600;
  const mailbox: StandInMessage[] = [];
  const sent: { to: string; subject: string; body: string }[] = [];
  const moved: { id: string; folder: string }[] = [];
  const registrations: Record<string, unknown>[] = [];
  const calls: string[] = [];
  const ever: string[] = [];
  const clients = new Map<string, readonly string[]>();
  const secrets = new Map<string, string | null>();
  for (const app of options.ownApps ?? []) {
    clients.set(app.clientId, [app.redirectUri]);
    secrets.set(app.clientId, app.secret);
  }
  const pending = new Map<string, Pending>();
  const codes = new Map<string, Pending>();
  const access = new Set<string>();
  const refreshes = new Map<string, { clientId: string; resource: string }>();
  /** Requests to the tool server held unanswered while it stalls; `null` while it answers. */
  let held: ServerResponse[] | null = null;
  let next = 1;
  let origin = '';

  const drop = (message: Pick<StandInMessage, 'from' | 'subject' | 'body'>): StandInMessage => {
    const item = { ...message, id: `m${next++}`, receivedAt: Date.now() };
    mailbox.unshift(item);
    return item;
  };
  for (const message of options.seed ?? []) drop(message);

  const resource = (): string => `${origin}/mcp`;
  const metadataUrl = (): string => `${origin}/.well-known/oauth-protected-resource/mcp`;

  const issue = (clientId: string, res: ServerResponse): void => {
    const accessToken = token('acc');
    const refreshToken = token('ref');
    access.add(accessToken);
    refreshes.set(refreshToken, { clientId, resource: resource() });
    ever.push(accessToken, refreshToken);
    json(res, 200, {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: accessSeconds,
      refresh_token: refreshToken,
      scope: 'mail',
    });
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', origin);
    const path = url.pathname;
    if (req.method === 'GET' && path === '/.well-known/oauth-protected-resource/mcp') {
      json(res, 200, {
        resource: resource(),
        authorization_servers: [origin],
        scopes_supported: ['mail'],
        bearer_methods_supported: ['header'],
      });
      return;
    }
    if (req.method === 'GET' && path === '/.well-known/oauth-authorization-server') {
      json(res, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        ...(options.registration === false ? {} : { registration_endpoint: `${origin}/register` }),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: options.authMethods ?? ['none'],
        authorization_response_iss_parameter_supported: true,
        scopes_supported: ['mail', 'offline_access'],
      });
      return;
    }
    if (req.method === 'POST' && path === '/register' && options.registration !== false) {
      const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
      registrations.push(body);
      const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
      if (uris.length === 0 || !uris.every(loopbackRedirect)) {
        json(res, 400, { error: 'invalid_redirect_uri' });
        return;
      }
      const clientId = token('client');
      clients.set(clientId, uris);
      json(res, 201, {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris: uris,
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      });
      return;
    }
    if (req.method === 'GET' && path === '/authorize') {
      const q = url.searchParams;
      const clientId = q.get('client_id') ?? '';
      const redirectUri = q.get('redirect_uri') ?? '';
      // As a real service does, an unknown client or an unlisted return address is said on the
      // page itself, never by sending the browser to an address the app did not list.
      if (!clients.has(clientId)) {
        json(res, 400, { error: 'invalid_client', error_description: 'Unknown client' });
        return;
      }
      if (clients.get(clientId)?.includes(redirectUri) !== true) {
        json(res, 400, {
          error: 'invalid_request',
          error_description: 'redirect_uri does not match the app',
        });
        return;
      }
      const problems = [
        q.get('response_type') === 'code' ? null : 'response_type',
        q.get('code_challenge_method') === 'S256' ? null : 'S256 only',
        (q.get('code_challenge') ?? '').length >= 43 ? null : 'code_challenge',
        q.get('resource') === resource() ? null : 'resource',
        (q.get('state') ?? '') !== '' ? null : 'state',
      ].filter((p) => p !== null);
      if (problems.length > 0) {
        res.writeHead(400, { 'content-type': 'text/plain' }).end(problems.join(', '));
        return;
      }
      const rid = token('req');
      pending.set(rid, {
        clientId,
        redirectUri,
        challenge: q.get('code_challenge') ?? '',
        state: q.get('state') ?? '',
        resource: q.get('resource') ?? '',
      });
      res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(
          `<!doctype html><html><head><meta charset="utf-8"><title>Stand-in mail sign-in</title></head><body><main data-request="${rid}"><h1>${options.name ?? 'Stand-in mail'}</h1><p>A test page that plays a mail service's sign-in.</p><form method="post" action="/decide"><input type="hidden" name="rid" value="${rid}"><button name="decision" value="allow">Allow</button><button name="decision" value="deny">Deny</button></form></main></body></html>`,
        );
      return;
    }
    if (req.method === 'POST' && path === '/decide') {
      const form = new URLSearchParams(await readBody(req));
      const request = pending.get(form.get('rid') ?? '');
      if (request === undefined) {
        res.writeHead(400).end('unknown request');
        return;
      }
      pending.delete(form.get('rid') ?? '');
      const back = new URL(request.redirectUri);
      back.searchParams.set('state', request.state);
      back.searchParams.set('iss', origin);
      if (form.get('decision') === 'allow') {
        const code = token('code');
        codes.set(code, request);
        back.searchParams.set('code', code);
      } else {
        back.searchParams.set('error', 'access_denied');
      }
      res.writeHead(302, { location: back.href }).end();
      return;
    }
    if (req.method === 'POST' && path === '/token') {
      const form = new URLSearchParams(await readBody(req));
      // A secret comes in the Basic header or in the form; the client ID with it.
      const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      const [basicId, basicSecret] =
        basic === undefined
          ? [null, null]
          : Buffer.from(basic, 'base64')
              .toString('utf8')
              .split(':')
              .map((part) => decodeURIComponent(part));
      const clientId = basicId ?? form.get('client_id') ?? '';
      const given = basicSecret ?? form.get('client_secret');
      if (!clients.has(clientId)) {
        json(res, 401, { error: 'invalid_client' });
        return;
      }
      const secret = secrets.get(clientId) ?? null;
      if (secret !== null && given !== secret) {
        json(res, 401, {
          error: 'invalid_client',
          error_description: 'Client authentication failed',
        });
        return;
      }
      if (form.get('resource') !== resource()) {
        json(res, 400, { error: 'invalid_target' });
        return;
      }
      if (form.get('grant_type') === 'authorization_code') {
        const code = form.get('code') ?? '';
        const request = codes.get(code);
        codes.delete(code);
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (
          request === undefined ||
          request.clientId !== clientId ||
          request.redirectUri !== form.get('redirect_uri') ||
          request.challenge !== challenge
        ) {
          json(res, 400, { error: 'invalid_grant' });
          return;
        }
        issue(clientId, res);
        return;
      }
      if (form.get('grant_type') === 'refresh_token') {
        const old = form.get('refresh_token') ?? '';
        const known = refreshes.get(old);
        refreshes.delete(old);
        if (known === undefined || known.clientId !== clientId) {
          json(res, 400, { error: 'invalid_grant' });
          return;
        }
        issue(clientId, res);
        return;
      }
      json(res, 400, { error: 'unsupported_grant_type' });
      return;
    }
    if (path === '/mcp') {
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
      if (bearer === null || !access.has(bearer)) {
        await readBody(req);
        res
          .writeHead(401, {
            'www-authenticate': `Bearer resource_metadata="${metadataUrl()}", scope="mail"`,
          })
          .end();
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      if (held !== null) {
        await readBody(req);
        held.push(res);
        return;
      }
      const message = JSON.parse(await readBody(req)) as {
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
            serverInfo: { name: 'standin-mail', version: '1' },
          });
          return;
        case 'tools/list':
          reply({
            tools: [...TOOLS, ...(options.tools ?? []).map(({ answer: _answer, ...tool }) => tool)],
          });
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
          if (name === 'list_mail') {
            const limit = typeof args.limit === 'number' ? args.limit : 20;
            text({
              messages: mailbox.slice(0, limit).map((m) => ({
                id: m.id,
                from: m.from,
                subject: m.subject,
                receivedAt: new Date(m.receivedAt).toISOString(),
                preview: m.body.slice(0, 80),
              })),
            });
            return;
          }
          if (name === 'read_mail') {
            const found = mailbox.find((m) => m.id === args.id);
            if (found === undefined) {
              reply({ content: [{ type: 'text', text: 'No such message' }], isError: true });
              return;
            }
            text(found);
            return;
          }
          if (name === 'send_mail') {
            sent.push({
              to: String(args.to),
              subject: String(args.subject),
              body: String(args.body),
            });
            text({ sent: true });
            return;
          }
          const extra = options.tools?.find((tool) => tool.name === name);
          if (extra !== undefined) {
            text(extra.answer(args));
            return;
          }
          if (name === 'move_mail') {
            moved.push({ id: String(args.id), folder: String(args.folder) });
            text({ moved: true });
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
      return;
    }
    res.writeHead(404).end();
  };

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    url: resource(),
    mailbox,
    sent,
    moved,
    registrations,
    calls,
    issued: () => [...ever],
    drop,
    async approve(authorizeUrl, decision = 'allow') {
      const page = await fetch(authorizeUrl);
      const html = await page.text();
      const rid = /data-request="([^"]+)"/.exec(html)?.[1];
      if (rid === undefined) throw new Error(`The sign-in page refused: ${html.slice(0, 200)}`);
      const answer = await fetch(`${origin}/decide`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ rid, decision }),
      });
      const location = answer.headers.get('location');
      if (location === null) throw new Error('The sign-in page sent nobody back');
      return location;
    },
    expireAccess() {
      access.clear();
    },
    revoke() {
      access.clear();
      refreshes.clear();
    },
    stall() {
      held ??= [];
    },
    release() {
      for (const res of held ?? []) res.destroy();
      held = null;
    },
    cut() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
    mend() {
      const port = Number(new URL(origin).port);
      return new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    },
    close() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
