import { createReadStream } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { type WebSocket, WebSocketServer } from 'ws';
import type { Logger } from '../../node/log';
import { rangeOf } from '../../node/range';
import {
  DOOR,
  HOME_KEY,
  POCKET_LIMITS,
  type PocketMe,
  type PocketPhoneKind,
  SOCKET_PROTOCOL,
} from '../../shared/pocket';
import { RpcError } from '../../shared/rpc/errors';
import { hashOf, isSecret, newCode } from './keys';
import { MAX_FRAME } from './line';
import { MANIFEST, type Pages } from './pages';
import { Tries } from './tries';

/**
 * The door: one HTTP server on this computer alone (127.0.0.1), which the person's private
 * network carries to the phone. It serves the page's own files by a list, lets a phone pair, and
 * opens the socket the page works over. Everything that comes in is read as sent by a stranger:
 *
 * - it answers only at its own address (`Host`), and a request that changes something, or the
 *   socket, only from its own page (`Origin`), so no other site reaches it through a browser;
 * - only a key opens anything under `/door/`; it is a cookie no script and no other site can read;
 * - a wrong code always gets the same answer after the same time, and few of them are read;
 * - nothing of the person's is in an address or in the log.
 */

export interface KeyOwner {
  readonly phoneId: string;
  readonly keyHash: string;
}

export interface ServedFile {
  readonly path: string;
  readonly mime: string;
  readonly bytes: number;
  /** In place of the file: a small picture of it. */
  readonly small?: Buffer;
  /** Not something a page draws: it is kept as a file. */
  readonly keep?: string;
}

/** A picture made small. */
export interface SmallPicture {
  readonly bytes: Buffer;
  readonly mime: string;
}

/** What stands behind the door. */
export interface Behind {
  owner(secret: string): KeyOwner | null;
  /** Its key and its phone are still there. */
  stillIn(owner: KeyOwner): boolean;
  me(owner: KeyOwner): PocketMe;
  /** Null: a wrong code, an old one, or another phone waits. */
  pair(code: string, name: string, kind: PocketPhoneKind): Pairing | null;
  /** Waits until the person answers, or `signal`. Null: turned down, or too late. */
  wait(ticket: string, signal: AbortSignal): Promise<Waited | null>;
  /** The first start of an icon; null: used before, or too old. */
  home(code: string, from: string): string | null;
  /** A code for the icon of this phone's Home Screen; null when it needs none. */
  homeCode(owner: KeyOwner, from: string): string | null;
  leave(owner: KeyOwner): void;
  keepPicture(
    bytes: Buffer,
    name: string,
  ): Promise<{ readonly path: string; readonly name: string }>;
  file(owner: KeyOwner, id: string): Promise<ServedFile | null>;
  connect(owner: KeyOwner, socket: WebSocket): void;
  /** A request says that it came from the whole internet. */
  exposed(): void;
}
export interface Pairing {
  readonly ticket: string;
  readonly number: string;
}
export type Waited = { readonly state: 'asking' } | { readonly state: 'in'; readonly key: string };

export interface DoorOptions {
  readonly behind: Behind;
  readonly pages: Pages;
  readonly log: Logger;
  /** `https://name.network.ts.net`, with a port when it is not 443. */
  readonly address: () => string | null;
  readonly now?: () => number;
  /** A wrong answer takes this long, whatever was wrong. */
  readonly wrongMs?: number;
}

const WRONG_MS = 600;
/** Less than what a phone's network keeps a silent request for. */
const WAIT_MS = 25_000;
const KEY_DAYS = Math.round(POCKET_LIMITS.idleMs / 86_400_000);
const SMALL_BODY = 4096;
/** A pass is used at once, or not at all. */
const PASS_MS = 15_000;
const PASSES = 20;
/** What a socket is given to hear that it ends. */
const GOODBYE_MS = 250;
/** A small question is sent whole within this. */
const ASKED_MS = 8000;

const ALWAYS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy':
    'geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), midi=(), display-capture=()',
};

/** What the page may do. No inline script and nothing from elsewhere, whatever a message holds. */
export function policyOf(address: string): string {
  const socket = address.replace(/^http/, 'ws');
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "font-src 'self'",
    `connect-src 'self' ${socket}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** What the phone calls itself, as text to show: one line, no more than fits a row. */
export function phoneName(agent: string, model: unknown): { name: string; kind: PocketPhoneKind } {
  if (/\biPhone\b|\biPod\b/.test(agent)) return { name: 'iPhone', kind: 'iphone' };
  if (/\biPad\b/.test(agent)) return { name: 'iPad', kind: 'iphone' };
  if (!/\bAndroid\b/.test(agent)) return { name: 'Browser', kind: 'other' };
  const said = typeof model === 'string' ? model.replace(/[^\p{L}\p{N} ().+_-]/gu, '').trim() : '';
  return { name: said === '' ? 'Android' : said.slice(0, 40), kind: 'android' };
}

type Headers = Record<string, string | readonly string[]>;

export class Door {
  readonly #o: DoorOptions;
  readonly #now: () => number;
  readonly #tries: Tries;
  readonly #server: Server;
  readonly #sockets: WebSocketServer;
  /** By hash: whose socket it opens, once. */
  readonly #upgraded = new Set<Duplex>();
  readonly #passes = new Map<string, { readonly owner: KeyOwner; readonly until: number }>();

  constructor(options: DoorOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#tries = new Tries(this.#now);
    this.#server = createServer(
      {
        maxHeaderSize: 8192,
        headersTimeout: 10_000,
        requestTimeout: 180_000,
        // Longer than the proxy in front keeps one: it must never write to one that just closed.
        keepAliveTimeout: 120_000,
        connectionsCheckingInterval: 5000,
      },
      (request, response) => {
        this.#answer(request, response).catch((error) => {
          options.log.warn('a request of the phone failed', { error: String(error) });
          if (response.headersSent) response.destroy();
          else this.#end(response, 500);
        });
      },
    );
    this.#server.maxConnections = 64;
    this.#server.maxRequestsPerSocket = 1000;
    this.#sockets = new WebSocketServer({
      noServer: true,
      clientTracking: false,
      maxPayload: MAX_FRAME,
      perMessageDeflate: {
        threshold: 512,
        concurrencyLimit: 2,
        zlibDeflateOptions: { level: 5, memLevel: 7 },
      },
    });
    this.#server.on('upgrade', (request, socket, head) => this.#upgrade(request, socket, head));
    this.#server.on('clientError', (_error, socket) => socket.destroy());
  }

  /** Opens it on `port`, or on a free one when that is 0. Rejects when the port is taken. */
  async open(port: number): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject);
      // This computer alone. Never another address: the private network comes through its own program.
      this.#server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
        this.#server.off('error', reject);
        resolve();
      });
    });
    this.#server.on('error', (error) =>
      this.#o.log.warn('the door of the phone', { error: String(error) }),
    );
    return (this.#server.address() as AddressInfo).port;
  }

  /** Nobody is waited for: a phone that sleeps would answer its goodbye half a minute later. */
  async close(): Promise<void> {
    if (!this.#server.listening) return;
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
      setTimeout(() => {
        for (const socket of this.#upgraded) socket.destroy();
      }, GOODBYE_MS);
    });
  }

  // -------------------------------------------------------------- who asks

  /** Whether it was asked at this address; the reason it was not is nobody's business. */
  #here(request: IncomingMessage): boolean {
    const address = this.#o.address();
    if (address === null || request.headers.host !== new URL(address).host) return false;
    if (request.headers['tailscale-funnel-request'] === undefined) return true;
    this.#o.behind.exposed();
    return false;
  }

  /** Whether our own page asked. `needed`: it must say so; otherwise it must not say another. */
  #ours(request: IncomingMessage, needed: boolean): boolean {
    const { origin } = request.headers;
    if (origin === undefined ? needed : origin !== this.#o.address()) return false;
    const site = request.headers['sec-fetch-site'];
    return site === undefined || site === 'same-origin' || (!needed && site === 'none');
  }

  get #cookie(): string {
    // The prefix holds the browser to it: secure, this name of the network alone, the whole of it.
    return this.#o.address()?.startsWith('https:') === false ? 'complot-key' : '__Host-complot-key';
  }

  #secret(request: IncomingMessage): string | null {
    for (const part of (request.headers.cookie ?? '').split(';')) {
      const at = part.indexOf('=');
      if (part.slice(0, at).trim() !== this.#cookie) continue;
      const value = part.slice(at + 1).trim();
      return isSecret(value) ? value : null;
    }
    return null;
  }

  #given(secret: string | null): Headers {
    const age = secret === null ? 0 : KEY_DAYS * 86_400;
    return {
      'set-cookie': `${this.#cookie}=${secret ?? ''}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Strict`,
    };
  }

  /** The address on the private network, as its own program says it; alone, this computer's. */
  #from(request: IncomingMessage): string {
    const said = request.headers['x-forwarded-for'];
    return (typeof said === 'string' ? said : (request.socket.remoteAddress ?? '')).slice(0, 80);
  }

  // --------------------------------------------------------------- requests

  async #answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!this.#here(request)) {
      response.setHeader('connection', 'close');
      return this.#end(response, 421);
    }
    const url = request.url ?? '/';
    const cut = url.indexOf('?');
    const path = cut === -1 ? url : url.slice(0, cut);
    if (path.startsWith('/door/')) return this.#door(request, response, path);
    if (request.method !== 'GET' && request.method !== 'HEAD') return this.#end(response, 405);
    if (path === MANIFEST) return this.#manifest(request, response);
    return this.#page(request, response, path);
  }

  async #page(request: IncomingMessage, response: ServerResponse, path: string): Promise<void> {
    const page = this.#o.pages.at(path);
    if (page === null) return this.#end(response, 404);
    const headers: Headers = {
      'content-type': page.type,
      etag: page.tag,
      vary: 'accept-encoding',
      'cache-control': page.forever ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    if (path === '/' || path === '/worker.js') {
      headers['content-security-policy'] = policyOf(this.#o.address() ?? '');
    }
    if (path === '/') {
      const secret = this.#secret(request);
      // Used, the key lasts from now on again.
      if (secret !== null && this.#o.behind.owner(secret) !== null) {
        Object.assign(headers, this.#given(secret));
      }
    }
    if (request.headers['if-none-match'] === page.tag) return this.#end(response, 304, headers);
    const { bytes, encoding } = await page.body(String(request.headers['accept-encoding'] ?? ''));
    if (encoding !== null) headers['content-encoding'] = encoding;
    headers['content-length'] = String(bytes.length);
    this.#end(response, 200, headers, request.method === 'HEAD' ? undefined : bytes);
  }

  #manifest(request: IncomingMessage, response: ServerResponse): void {
    if (!this.#ours(request, false)) {
      this.#end(response, 403);
      return;
    }
    const secret = this.#secret(request);
    const owner = secret === null ? null : this.#o.behind.owner(secret);
    // Only to the browser itself, as it reads the manifest for the Home Screen: a script of the page
    // cannot ask in that name, nor can someone who opens this address with the phone in hand.
    const read = request.headers['sec-fetch-dest'];
    const code =
      owner === null || read !== 'manifest'
        ? null
        : this.#o.behind.homeCode(owner, this.#from(request));
    if (owner !== null) {
      this.#o.log.info('the manifest was read', {
        as: String(read ?? 'unsaid').slice(0, 20),
        code: code !== null,
      });
    }
    const start = code === null ? '/' : `/?${HOME_KEY}=${code}`;
    this.#end(
      response,
      200,
      { 'content-type': 'application/manifest+json', 'cache-control': 'no-store' },
      this.#o.pages.manifest(start),
    );
  }

  async #door(request: IncomingMessage, response: ServerResponse, path: string): Promise<void> {
    const { behind } = this.#o;
    const asks = request.method === 'POST';
    if (!asks && request.method !== 'GET' && request.method !== 'HEAD') {
      return this.#end(response, 405);
    }
    if (!this.#ours(request, asks)) return this.#end(response, 403);
    if (asks) {
      if (path === DOOR.pair) return this.#pair(request, response);
      if (path === DOOR.wait) return this.#wait(request, response);
      if (path === DOOR.home) return this.#home(request, response);
    }
    const secret = this.#secret(request);
    const owner = secret === null ? null : behind.owner(secret);
    // Said in the same words to everyone without a key, whatever became of the one they had.
    if (!asks && path === DOOR.me && owner === null) return this.#json(response, 200, null);
    if (owner === null) return this.#end(response, 401);
    if (asks && path === DOOR.leave) {
      behind.leave(owner);
      return this.#end(response, 204, this.#given(null));
    }
    if (asks && path === DOOR.pass) return this.#json(response, 200, { pass: this.#pass(owner) });
    if (asks && path === DOOR.picture) return this.#picture(request, response);
    if (!asks && path === DOOR.me) {
      return this.#json(response, 200, behind.me(owner), this.#given(secret));
    }
    if (!asks && path.startsWith(DOOR.file)) {
      return this.#file(request, response, owner, path.slice(DOOR.file.length));
    }
    this.#end(response, 404);
  }

  /** Every wrong one, for whatever reason, ends here. */
  async #wrong(response: ServerResponse, since: number, who: string | null): Promise<void> {
    if (who !== null) {
      const spent = this.#tries.spent();
      this.#tries.wrong(who);
      if (!spent && this.#tries.spent()) this.#o.log.warn('too many wrong codes');
    }
    const left = (this.#o.wrongMs ?? WRONG_MS) - (performance.now() - since);
    await new Promise((done) => setTimeout(done, Math.max(0, left)));
    this.#json(response, 403, { state: 'refused' });
  }

  async #pair(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const since = performance.now();
    const who = this.#from(request);
    const body = await this.#body(request);
    const code = isSecret(body.code) ? body.code : '';
    const { name, kind } = phoneName(request.headers['user-agent'] ?? '', body.model);
    const heard = this.#tries.allows(who);
    const paired = heard ? this.#o.behind.pair(code, name, kind) : null;
    // One that was not even read does not count: a single device cannot use up everyone's tries.
    if (paired === null) return this.#wrong(response, since, heard ? who : null);
    this.#tries.right(who);
    this.#json(response, 200, paired);
  }

  async #wait(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const since = performance.now();
    const body = await this.#body(request);
    const signal = AbortSignal.timeout(WAIT_MS);
    const waited = isSecret(body.ticket) ? await this.#o.behind.wait(body.ticket, signal) : null;
    if (waited === null) return this.#wrong(response, since, null);
    if (waited.state === 'asking') return this.#json(response, 200, waited);
    this.#json(response, 200, { state: 'in' }, this.#given(waited.key));
  }

  async #home(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const since = performance.now();
    const secret = this.#secret(request);
    const body = await this.#body(request);
    // It has a key already (the phone brought it along with the icon): the code is left alone.
    if (secret !== null && this.#o.behind.owner(secret) !== null) {
      return this.#json(response, 200, { state: 'in' }, this.#given(secret));
    }
    const who = this.#from(request);
    const heard = this.#tries.allows(who);
    const key = heard && isSecret(body.code) ? this.#o.behind.home(body.code, who) : null;
    if (key === null) return this.#wrong(response, since, heard ? who : null);
    this.#o.log.info('an icon came in by its own code');
    this.#json(response, 200, { state: 'in' }, this.#given(key));
  }

  async #picture(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const bytes = await read(request, POCKET_LIMITS.pictureBytes);
    if (bytes === null) {
      return this.#json(response, 413, { message: 'The picture is too large' });
    }
    const said = request.headers['x-name'];
    let name = '';
    try {
      name = decodeURIComponent(typeof said === 'string' ? said : '').slice(0, 120);
    } catch {
      // A name is only a name.
    }
    try {
      this.#json(response, 200, await this.#o.behind.keepPicture(bytes, name));
    } catch (error) {
      if (!(error instanceof RpcError)) throw error;
      this.#json(response, 415, { message: error.message });
    }
  }

  async #file(
    request: IncomingMessage,
    response: ServerResponse,
    owner: KeyOwner,
    id: string,
  ): Promise<void> {
    const file = /^[0-9a-f]{32}$/.test(id) ? await this.#o.behind.file(owner, id) : null;
    if (file === null) return this.#end(response, 404);
    // Whoever asked may be gone by now: nothing is opened for them.
    if (response.destroyed) return;
    const headers: Headers = {
      'content-type': file.mime,
      // Whatever the file holds, it is never a page: no script, no frame, no form.
      'content-security-policy':
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
      'cache-control': 'private, max-age=3600',
      ...(file.keep === undefined
        ? {}
        : {
            'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.keep)}`,
          }),
    };
    if (file.small !== undefined) {
      headers['content-length'] = String(file.small.length);
      return this.#end(response, 200, headers, request.method === 'HEAD' ? undefined : file.small);
    }
    const asked = request.headers.range;
    const range = rangeOf(asked ?? null, file.bytes);
    if (asked?.startsWith('bytes=') === true && range === null) {
      return this.#end(response, 416, { 'content-range': `bytes */${file.bytes}` });
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? file.bytes - 1;
    headers['accept-ranges'] = 'bytes';
    headers['content-length'] = String(file.bytes === 0 ? 0 : end - start + 1);
    if (range !== null) headers['content-range'] = `bytes ${start}-${end}/${file.bytes}`;
    response.writeHead(range === null ? 200 : 206, { ...ALWAYS, ...headers } as Record<
      string,
      string
    >);
    if (request.method === 'HEAD' || file.bytes === 0) {
      response.end();
      return;
    }
    const stream = createReadStream(file.path, { start, end });
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  }

  // ----------------------------------------------------------------- the socket

  #upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    const asker = this.#mayOpen(request);
    if (typeof asker === 'string') {
      socket.end(`HTTP/1.1 ${asker}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    this.#upgraded.add(socket);
    socket.on('close', () => this.#upgraded.delete(socket));
    this.#sockets.handleUpgrade(request, socket, head, (open) =>
      this.#o.behind.connect(asker, open),
    );
  }

  /** Whose socket it is, or the status it is refused with. */
  #mayOpen(request: IncomingMessage): KeyOwner | string {
    if (request.url !== DOOR.socket || !this.#here(request)) return '404 Not Found';
    if (!this.#ours(request, true)) return '403 Forbidden';
    const secret = this.#secret(request);
    const owner = secret === null ? null : this.#o.behind.owner(secret);
    const asker = owner ?? this.#passed(request);
    if (asker === null) return '401 Unauthorized';
    this.#o.log.info('a phone is here', { by: owner === null ? 'pass' : 'cookie' });
    return asker;
  }

  #pass(owner: KeyOwner): string {
    const pass = newCode();
    this.#passes.set(hashOf(pass), { owner, until: this.#now() + PASS_MS });
    if (this.#passes.size > PASSES) this.#passes.delete(this.#passes.keys().next().value as string);
    return pass;
  }

  /** The phone whose pass this is, and it is over; the phone must still be in. */
  #passed(request: IncomingMessage): KeyOwner | null {
    const [protocol, pass] = (request.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((part) => part.trim());
    if (protocol !== SOCKET_PROTOCOL || !isSecret(pass)) return null;
    const hash = hashOf(pass);
    const found = this.#passes.get(hash);
    this.#passes.delete(hash);
    if (found === undefined || found.until < this.#now()) return null;
    return this.#o.behind.stillIn(found.owner) ? found.owner : null;
  }

  // --------------------------------------------------------------------- rest

  /** A small question's fields; anything else reads as none, and is then a wrong one. */
  async #body(request: IncomingMessage): Promise<Record<string, unknown>> {
    if (!(request.headers['content-type'] ?? '').startsWith('application/json')) {
      request.resume();
      return {};
    }
    const late = setTimeout(() => request.destroy(), ASKED_MS);
    const bytes = await read(request, SMALL_BODY).finally(() => clearTimeout(late));
    try {
      const value = JSON.parse(bytes?.toString('utf8') ?? '') as unknown;
      return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  #json(response: ServerResponse, status: number, body: unknown, headers: Headers = {}): void {
    this.#end(
      response,
      status,
      { ...headers, 'content-type': 'application/json', 'cache-control': 'no-store' },
      JSON.stringify(body),
    );
  }

  #end(
    response: ServerResponse,
    status: number,
    headers: Headers = {},
    body?: string | Buffer,
  ): void {
    if (response.destroyed) return;
    response.writeHead(status, { ...ALWAYS, ...headers } as Record<string, string>);
    response.end(body);
  }
}

/** A request's body, or null when it is larger than `limit`: the rest is not read. */
async function read(request: IncomingMessage, limit: number): Promise<Buffer | null> {
  if (Number(request.headers['content-length'] ?? 0) > limit) {
    request.resume();
    return null;
  }
  const parts: Buffer[] = [];
  let length = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    length += part.length;
    if (length > limit) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}
