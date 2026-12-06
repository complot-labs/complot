/**
 * Signing in to a service's own tool server the way the tool-server
 * authorization standard (revision 2026-07-28) asks of a desktop app:
 *
 *   1. discovery: the server's 401 names its protected-resource metadata (or
 *      the well-known address holds it), which names the authorization
 *      server, whose own metadata says how to sign in;
 *   2. registration: the app registers itself (dynamic client registration,
 *      a native client with a loopback redirect). A client-ID metadata
 *      document needs an HTTPS address the app would serve, which a desktop
 *      app has none of, so it is not used;
 *   3. the person signs in on the service's own page in the system browser:
 *      PKCE S256, `state`, `resource`; the code comes back to a loopback
 *      address on 127.0.0.1 that takes one request and closes;
 *   4. the code becomes tokens; tokens are refreshed with `resource` again.
 *
 * Nothing here logs or returns a token to anything but its caller.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppSignReason } from '../../shared/agents';

export type Fetch = typeof fetch;

const STEP_MS = 15_000;
/** How long the person has to finish signing in on the service's page. */
export const SIGN_IN_MS = 5 * 60_000;

export class SignInError extends Error {
  override readonly name = 'SignInError';
  readonly reason: AppSignReason;

  constructor(reason: AppSignReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

export interface AuthServer {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string;
  /** The server sends `iss` with its answer (RFC 9207): an answer without it is refused. */
  readonly issParameter: boolean;
}

export interface Discovery {
  /** What `resource` says in every request: the server's own identifier. */
  readonly resource: string;
  readonly server: AuthServer;
  /** The scopes to ask for (`null`: none named). */
  readonly scope: string | null;
  /** Every host the sign-in and the calls reach. */
  readonly hosts: readonly string[];
}

export interface Client {
  readonly clientId: string;
  readonly clientSecret: string | null;
  readonly authMethod: 'none' | 'client_secret_post' | 'client_secret_basic';
}

export interface Tokens {
  readonly access: string;
  readonly refresh: string | null;
  /** When the access token ends (ms), `null` when the service did not say. */
  readonly expiresAt: number | null;
}

// ----------------------------------------------------------------- addresses

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** HTTPS, or plain HTTP on this computer only (a server running here). */
export function trustedAddress(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '') return null;
  if (url.protocol === 'https:') return url;
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname) ? url : null;
}

/** An address compared the way the standard compares resources: no fragment, no trailing slash. */
export function canonical(value: string): string {
  const url = new URL(value);
  url.hash = '';
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}${url.search}`;
}

/** The server's address lies under the resource its metadata names (same origin, path prefix). */
function covers(resource: string, server: string): boolean {
  const r = canonical(resource);
  const s = canonical(server);
  return s === r || s.startsWith(`${r}/`);
}

// ----------------------------------------------------------------- discovery

async function getJson(
  url: string,
  fetcher: Fetch,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetcher(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(STEP_MS)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const json = (await response.json()) as unknown;
    return typeof json === 'object' && json !== null && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : null;
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
}

/** The parameters of a `Bearer` challenge (`resource_metadata`, `scope`). */
export function challenge(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (header === null) return out;
  const pattern = /([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g;
  for (const match of header.matchAll(pattern)) {
    const name = match[1]?.toLowerCase();
    if (name !== undefined) out[name] = (match[2] ?? match[3] ?? '').replace(/\\(.)/g, '$1');
  }
  return out;
}

/** The candidates for an authorization server's metadata, in the standard's order. */
export function metadataCandidates(issuer: string): string[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '') {
    return [
      `${url.origin}/.well-known/oauth-authorization-server`,
      `${url.origin}/.well-known/openid-configuration`,
    ];
  }
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ];
}

const sameIssuer = (a: string, b: string): boolean =>
  a === b || a.replace(/\/$/, '') === b.replace(/\/$/, '');

/** Finds how to sign in to a tool server, from what it and its authorization server publish. */
export async function discover(
  serverUrl: string,
  options: { readonly fetch?: Fetch; readonly signal: AbortSignal },
): Promise<Discovery> {
  const fetcher = options.fetch ?? fetch;
  const { signal } = options;
  const server = trustedAddress(serverUrl);
  if (server === null) throw new SignInError('refused', 'The address must use https');

  // An unauthenticated request: a server that wants a sign-in answers 401 and says where to look.
  let params: Record<string, string> = {};
  try {
    const response = await fetcher(server, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'complot', version: '1' },
        },
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(STEP_MS)]),
    });
    await response.body?.cancel();
    if (response.ok) throw new SignInError('noSignIn', 'The server answers without a sign-in');
    if (response.status === 401) params = challenge(response.headers.get('www-authenticate'));
  } catch (error) {
    if (error instanceof SignInError || signal.aborted) throw error;
    throw new SignInError('unreachable', 'The server did not answer');
  }

  const fromHeader = params.resource_metadata;
  const candidates: string[] = [];
  if (fromHeader !== undefined) {
    if (trustedAddress(fromHeader) === null) {
      throw new SignInError('refused', 'The server named metadata at an address that is not https');
    }
    candidates.push(fromHeader);
  } else {
    const path = server.pathname.replace(/\/+$/, '');
    if (path !== '')
      candidates.push(`${server.origin}/.well-known/oauth-protected-resource${path}`);
    candidates.push(`${server.origin}/.well-known/oauth-protected-resource`);
  }
  let resourceDoc: Record<string, unknown> | null = null;
  let resourceUrl = '';
  for (const candidate of candidates) {
    resourceDoc = await getJson(candidate, fetcher, signal);
    if (resourceDoc !== null) {
      resourceUrl = candidate;
      break;
    }
  }
  if (resourceDoc === null) {
    throw new SignInError('noSignIn', 'The server publishes no sign-in information');
  }
  const declared = typeof resourceDoc.resource === 'string' ? resourceDoc.resource : null;
  if (declared !== null && (trustedAddress(declared) === null || !covers(declared, server.href))) {
    throw new SignInError('refused', 'The server’s metadata names a different server');
  }
  const issuers = Array.isArray(resourceDoc.authorization_servers)
    ? resourceDoc.authorization_servers.filter((v): v is string => typeof v === 'string')
    : [];
  const issuer = issuers[0];
  if (issuer === undefined || trustedAddress(issuer) === null) {
    throw new SignInError('noSignIn', 'The server names no authorization server');
  }

  let meta: Record<string, unknown> | null = null;
  let metaUrl = '';
  for (const candidate of metadataCandidates(issuer)) {
    meta = await getJson(candidate, fetcher, signal);
    if (meta !== null) {
      metaUrl = candidate;
      break;
    }
  }
  if (meta === null)
    throw new SignInError('unreachable', 'The authorization server did not answer');
  // The document must speak for the issuer it was fetched for, or nothing in it is used.
  if (typeof meta.issuer !== 'string' || !sameIssuer(meta.issuer, issuer)) {
    throw new SignInError('refused', 'The authorization server’s metadata names another issuer');
  }
  const authorization = trustedAddress(meta.authorization_endpoint);
  const token = trustedAddress(meta.token_endpoint);
  if (authorization === null || token === null) {
    throw new SignInError('refused', 'The authorization server’s addresses are not https');
  }
  const methods = Array.isArray(meta.code_challenge_methods_supported)
    ? meta.code_challenge_methods_supported
    : [];
  if (!methods.includes('S256')) {
    throw new SignInError('unsupported', 'The service does not offer PKCE with S256');
  }
  const registration = trustedAddress(meta.registration_endpoint);
  if (registration === null) {
    throw new SignInError('unsupported', 'The service lets no new app register itself');
  }

  const resourceScopes = Array.isArray(resourceDoc.scopes_supported)
    ? resourceDoc.scopes_supported.filter((v): v is string => typeof v === 'string')
    : [];
  const serverScopes = Array.isArray(meta.scopes_supported)
    ? meta.scopes_supported.filter((v): v is string => typeof v === 'string')
    : [];
  const scopes = (params.scope ?? resourceScopes.join(' ')).split(/\s+/).filter((s) => s !== '');
  // Asked for only where the service lists it: a refresh token is never assumed.
  if (serverScopes.includes('offline_access') && !scopes.includes('offline_access')) {
    scopes.push('offline_access');
  }
  const hosts = new Set(
    [server.href, resourceUrl, metaUrl, authorization.href, token.href, registration.href].map(
      (href) => new URL(href).host,
    ),
  );
  return {
    resource: declared ?? canonical(server.href),
    server: {
      issuer: meta.issuer,
      authorizationEndpoint: authorization.href,
      tokenEndpoint: token.href,
      registrationEndpoint: registration.href,
      issParameter: meta.authorization_response_iss_parameter_supported === true,
    },
    scope: scopes.length === 0 ? null : scopes.join(' '),
    hosts: [...hosts],
  };
}

// -------------------------------------------------------------- registration

/** Registers this app with the authorization server as a native client of one loopback address. */
export async function register(
  server: AuthServer,
  redirectUri: string,
  options: { readonly fetch?: Fetch; readonly signal: AbortSignal; readonly name: string },
): Promise<Client> {
  const fetcher = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetcher(server.registrationEndpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: options.name,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: 'native',
      }),
      signal: AbortSignal.any([options.signal, AbortSignal.timeout(STEP_MS)]),
    });
  } catch (error) {
    if (options.signal.aborted) throw error;
    throw new SignInError('unreachable', 'The authorization server did not answer');
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || typeof body?.client_id !== 'string') {
    throw new SignInError('refused', serviceWords(body, response.status));
  }
  const method = body.token_endpoint_auth_method;
  const secret = typeof body.client_secret === 'string' ? body.client_secret : null;
  return {
    clientId: body.client_id,
    clientSecret: secret,
    authMethod:
      secret !== null && (method === 'client_secret_basic' || method === 'client_secret_post')
        ? method
        : secret !== null
          ? 'client_secret_basic'
          : 'none',
  };
}

// --------------------------------------------------------------------- PKCE

export function pkce(): { readonly verifier: string; readonly challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authorizationUrl(
  discovery: Discovery,
  client: Client,
  request: { readonly redirectUri: string; readonly challenge: string; readonly state: string },
): string {
  const url = new URL(discovery.server.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', client.clientId);
  url.searchParams.set('redirect_uri', request.redirectUri);
  url.searchParams.set('code_challenge', request.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', request.state);
  url.searchParams.set('resource', discovery.resource);
  if (discovery.scope !== null) url.searchParams.set('scope', discovery.scope);
  return url.href;
}

// ------------------------------------------------------------------ loopback

export interface ClosingWords {
  readonly done: string;
  readonly failed: string;
  readonly close: string;
}

/**
 * The address the service sends the person back to: 127.0.0.1 on a port the
 * system picks, one request, then it closes. The answer must carry the
 * `state` this sign-in sent (and the issuer, when the server says it sends it).
 */
export class Loopback {
  readonly redirectUri: string;
  readonly #server: ReturnType<typeof createServer>;
  #settle: ((outcome: { code: string } | { error: SignInError }) => void) | null = null;
  #expect: { state: string; issuer: string; issRequired: boolean } | null = null;
  #used = false;
  readonly #words: ClosingWords;

  private constructor(server: ReturnType<typeof createServer>, words: ClosingWords) {
    this.#server = server;
    this.#words = words;
    this.redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
  }

  static open(words: ClosingWords): Promise<Loopback> {
    return new Promise((resolve, reject) => {
      let instance: Loopback | null = null;
      const server = createServer((req, res) => {
        if (instance === null) res.writeHead(503).end();
        else instance.#handle(req, res);
      });
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        instance = new Loopback(server, words);
        resolve(instance);
      });
    });
  }

  /** Waits for the one answer: the code, or why the sign-in did not finish. */
  wait(
    expect: { readonly state: string; readonly issuer: string; readonly issRequired: boolean },
    ms: number,
    signal: AbortSignal,
  ): Promise<string> {
    this.#expect = expect;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => finish({ error: new SignInError('timeout', 'Nobody finished the sign-in in time') }),
        ms,
      );
      const abort = (): void =>
        finish({ error: new SignInError('cancelled', 'The sign-in was stopped') });
      signal.addEventListener('abort', abort, { once: true });
      const finish = (outcome: { code: string } | { error: SignInError }): void => {
        if (this.#settle === null) return;
        this.#settle = null;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        this.close();
        if ('code' in outcome) resolve(outcome.code);
        else reject(outcome.error);
      };
      this.#settle = finish;
      if (signal.aborted) abort();
    });
  }

  close(): void {
    this.#used = true;
    this.#server.close();
    this.#server.closeAllConnections();
  }

  #handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (
      req.method !== 'GET' ||
      url.pathname !== '/callback' ||
      this.#used ||
      this.#expect === null
    ) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end();
      return;
    }
    this.#used = true;
    const outcome = this.#check(url.searchParams, this.#expect);
    res
      .writeHead('code' in outcome ? 200 : 400, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      })
      .end(
        closingPage('code' in outcome ? this.#words.done : this.#words.failed, this.#words.close),
      );
    this.#settle?.(outcome);
  }

  #check(
    query: URLSearchParams,
    expect: { state: string; issuer: string; issRequired: boolean },
  ): { code: string } | { error: SignInError } {
    const iss = query.get('iss');
    // The issuer is checked before anything else in the answer is believed (RFC 9207).
    if (iss !== null ? !sameIssuer(iss, expect.issuer) : expect.issRequired) {
      return { error: new SignInError('refused', 'The answer came from another issuer') };
    }
    if (query.get('state') !== expect.state) {
      return { error: new SignInError('refused', 'The answer did not belong to this sign-in') };
    }
    const error = query.get('error');
    if (error !== null) {
      return {
        error: new SignInError(
          error === 'access_denied' ? 'denied' : 'refused',
          error === 'access_denied'
            ? 'The sign-in was declined'
            : `The service said ${error.slice(0, 60)}`,
        ),
      };
    }
    const code = query.get('code');
    if (code === null || code === '') {
      return { error: new SignInError('refused', 'The answer carried no code') };
    }
    return { code };
  }
}

function closingPage(title: string, line: string): string {
  const html = (text: string): string =>
    text.replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
    );
  return `<!doctype html><html><head><meta charset="utf-8"><title>${html(title)}</title><style>body{font:15px system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#111;color:#eee}main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.25rem;font-weight:600;margin:0 0 .5rem}p{margin:0;color:#bbb}@media (prefers-color-scheme:light){body{background:#fafafa;color:#111}p{color:#444}}</style></head><body><main><h1>${html(title)}</h1><p>${html(line)}</p></main></body></html>`;
}

// ------------------------------------------------------------------- tokens

/** The service's own short words for a refusal (an error code), never a body of text. */
function serviceWords(body: Record<string, unknown> | null, status: number): string {
  const code = typeof body?.error === 'string' ? body.error.slice(0, 60) : null;
  return code === null ? `The service answered ${status}` : `The service said ${code}`;
}

const LAPSED = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client']);

async function tokenRequest(
  server: AuthServer,
  client: Client,
  form: Record<string, string>,
  options: { readonly fetch?: Fetch; readonly signal: AbortSignal; readonly now: number },
  previousRefresh: string | null,
): Promise<Tokens> {
  const fetcher = options.fetch ?? fetch;
  const body = new URLSearchParams(form);
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    accept: 'application/json',
  };
  if (client.authMethod === 'client_secret_basic' && client.clientSecret !== null) {
    const pair = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`;
    headers.authorization = `Basic ${Buffer.from(pair).toString('base64')}`;
  } else {
    body.set('client_id', client.clientId);
    if (client.authMethod === 'client_secret_post' && client.clientSecret !== null) {
      body.set('client_secret', client.clientSecret);
    }
  }
  let response: Response;
  try {
    response = await fetcher(server.tokenEndpoint, {
      method: 'POST',
      redirect: 'error',
      headers,
      body,
      signal: AbortSignal.any([options.signal, AbortSignal.timeout(STEP_MS)]),
    });
  } catch (error) {
    if (options.signal.aborted) throw error;
    throw new SignInError('unreachable', 'The authorization server did not answer');
  }
  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || typeof json?.access_token !== 'string') {
    const code = typeof json?.error === 'string' ? json.error : '';
    throw new SignInError(
      response.status < 500 && LAPSED.has(code) ? 'expired' : 'refused',
      serviceWords(json, response.status),
    );
  }
  const type = typeof json.token_type === 'string' ? json.token_type.toLowerCase() : 'bearer';
  if (type !== 'bearer')
    throw new SignInError('refused', 'The service gave a token of another kind');
  const seconds = typeof json.expires_in === 'number' ? json.expires_in : null;
  return {
    access: json.access_token,
    // A service that does not rotate keeps the refresh token it gave before.
    refresh: typeof json.refresh_token === 'string' ? json.refresh_token : previousRefresh,
    expiresAt: seconds === null ? null : options.now + seconds * 1000,
  };
}

export function exchange(
  discovery: Pick<Discovery, 'server' | 'resource'>,
  client: Client,
  grant: { readonly code: string; readonly verifier: string; readonly redirectUri: string },
  options: { readonly fetch?: Fetch; readonly signal: AbortSignal; readonly now: number },
): Promise<Tokens> {
  return tokenRequest(
    discovery.server,
    client,
    {
      grant_type: 'authorization_code',
      code: grant.code,
      code_verifier: grant.verifier,
      redirect_uri: grant.redirectUri,
      resource: discovery.resource,
    },
    options,
    null,
  );
}

/** A new access token from the refresh token; `expired` when the service no longer takes it. */
export function refresh(
  discovery: Pick<Discovery, 'server' | 'resource'>,
  client: Client,
  refreshToken: string,
  options: { readonly fetch?: Fetch; readonly signal: AbortSignal; readonly now: number },
): Promise<Tokens> {
  return tokenRequest(
    discovery.server,
    client,
    { grant_type: 'refresh_token', refresh_token: refreshToken, resource: discovery.resource },
    options,
    refreshToken,
  );
}
