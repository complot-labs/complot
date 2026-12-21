/**
 * The host as the client of a service's own tool server (streamable HTTP,
 * bearer token, or a key in the header the service names): it starts the
 * session, lists the tools and calls them. The token comes from the
 * account's keeper on every request and goes nowhere else; a 401 asks the
 * keeper to renew once, and a second 401 is a lapsed sign-in.
 */
import type { RemoteResult, RemoteTool } from '../tools/remote';
import type { ToolContent } from '../tools/types';
import type { Fetch } from './oauth';

/** Where the bearer token comes from: the account's keeper (`accounts.ts`). */
export interface TokenSource {
  /** A token to use now (renewed first when it is about to end). */
  token(signal: AbortSignal): Promise<string>;
  /** The server refused the token: a new one, or a throw saying the sign-in lapsed. */
  renew(signal: AbortSignal): Promise<string>;
}

export type RemoteFailure = 'lapsed' | 'unreachable' | 'timeout' | 'status' | 'protocol';

export class RemoteError extends Error {
  override readonly name = 'RemoteError';
  readonly reason: RemoteFailure;
  /** The status the server answered, for `status`. */
  readonly status: number | null;

  constructor(reason: RemoteFailure, message: string, status: number | null = null) {
    super(message);
    this.reason = reason;
    this.status = status;
  }
}

/** Where the credential travels: a header the service names, after a prefix (`Bearer `). */
export interface CredentialHeader {
  readonly name: string;
  readonly prefix: string;
}

const BEARER: CredentialHeader = { name: 'authorization', prefix: 'Bearer ' };

/** The server forgot the session: start a new one. */
class SessionGone extends Error {}

/**
 * `work`, given up when `signal` aborts: a wait on something another call
 * began (a start, a renewal) ends at this caller's own limit, never at theirs.
 */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', stop);
        reject(error);
      },
    );
  });
}

const REQUEST_MS = 30_000;
/** A server's tool list is asked for again after this long. */
const TOOLS_MS = 10 * 60_000;
const TOOLS_LIMIT = 200;

export interface CallResult extends RemoteResult {
  /** The tool's `structuredContent`, when it gave one. */
  readonly structured: unknown;
}

export class RemoteClient {
  readonly #url: string;
  readonly #auth: TokenSource;
  readonly #fetch: Fetch;
  readonly #now: () => number;
  readonly #header: CredentialHeader;
  readonly #timeoutMs: number;
  #session: string | null = null;
  #initialized: Promise<void> | null = null;
  #tools: { at: number; list: readonly RemoteTool[] } | null = null;
  #nextId = 1;

  constructor(
    url: string,
    auth: TokenSource,
    options: {
      fetch?: Fetch;
      now?: () => number;
      /** The header the credential goes in (a bearer token when absent). */
      header?: CredentialHeader;
      /** How long one request may take. */
      timeoutMs?: number;
    } = {},
  ) {
    this.#url = url;
    this.#auth = auth;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
    this.#header = options.header ?? BEARER;
    this.#timeoutMs = options.timeoutMs ?? REQUEST_MS;
  }

  /** Forgets the session and the tool list (after a new sign-in). */
  reset(): void {
    this.#session = null;
    this.#initialized = null;
    this.#tools = null;
  }

  /** The server's tools, kept for a while; `fresh` asks the server again (a person's Test). */
  async tools(signal: AbortSignal, fresh = false): Promise<readonly RemoteTool[]> {
    if (!fresh && this.#tools !== null && this.#now() - this.#tools.at < TOOLS_MS) {
      return this.#tools.list;
    }
    const result = (await this.#request('tools/list', {}, signal)) as { tools?: unknown } | null;
    const list = (Array.isArray(result?.tools) ? result.tools : [])
      .map(toolOf)
      .filter((tool): tool is RemoteTool => tool !== null)
      .slice(0, TOOLS_LIMIT);
    this.#tools = { at: this.#now(), list };
    return list;
  }

  async call(name: string, input: unknown, signal: AbortSignal): Promise<CallResult> {
    const result = (await this.#request(
      'tools/call',
      { name, arguments: input ?? {} },
      signal,
    )) as Record<string, unknown> | null;
    const content = Array.isArray(result?.content) ? result.content.map(contentOf) : [];
    return {
      content,
      isError: result?.isError === true,
      structured: result?.structuredContent ?? null,
    };
  }

  async #request(
    method: string,
    params: unknown,
    signal: AbortSignal,
    again = false,
  ): Promise<unknown> {
    if (this.#initialized === null) {
      const starting = this.#initialize(signal);
      this.#initialized = starting;
      starting.catch(() => {
        if (this.#initialized === starting) this.#initialized = null;
      });
    }
    // A start another call began is waited for only as long as this call may wait.
    await untilAborted(this.#initialized, signal);
    try {
      return await this.#send({ jsonrpc: '2.0', id: this.#nextId++, method, params }, signal);
    } catch (error) {
      // A server that forgot the session (404 with one) gets one new start, then the request again.
      if (error instanceof SessionGone) {
        if (again) throw new RemoteError('status', 'The app’s server answered 404');
        this.reset();
        return this.#request(method, params, signal, true);
      }
      throw error;
    }
  }

  async #initialize(signal: AbortSignal): Promise<void> {
    this.#session = null;
    await this.#send(
      {
        jsonrpc: '2.0',
        id: this.#nextId++,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'complot', version: '1' },
        },
      },
      signal,
    );
    await this.#send({ jsonrpc: '2.0', method: 'notifications/initialized' }, signal);
  }

  /**
   * A request with the credential in it, sent to the app's own address and
   * nowhere else: a redirect is followed once, and only within that address's
   * own origin (a slash added at the end), never to another host with the key.
   */
  async #post(init: RequestInit): Promise<Response> {
    const response = await this.#fetch(this.#url, { ...init, redirect: 'manual' });
    if (response.status !== 307 && response.status !== 308) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    const from = new URL(this.#url);
    const next = location === null ? null : new URL(location, from);
    if (next === null || next.origin !== from.origin) {
      throw new Error('The app’s server sent the request elsewhere');
    }
    return this.#fetch(next.href, { ...init, redirect: 'error' });
  }

  /** One message; renews the token once on a 401. Returns the `result` of a request. */
  async #send(message: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    // The keeper shares one renewal per app: this call waits for it only as long as it may.
    let token = await untilAborted(this.#auth.token(signal), signal);
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      const timeout = AbortSignal.timeout(this.#timeoutMs);
      try {
        response = await this.#post({
          method: 'POST',
          headers: {
            // A server that asks for no sign-in gets no credential at all.
            ...(token === '' ? {} : { [this.#header.name]: `${this.#header.prefix}${token}` }),
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2025-06-18',
            ...(this.#session === null ? {} : { 'mcp-session-id': this.#session }),
          },
          body: JSON.stringify(message),
          signal: AbortSignal.any([signal, timeout]),
        });
      } catch (error) {
        if (signal.aborted) throw error;
        if (timeout.aborted)
          throw new RemoteError('timeout', 'The app’s server did not answer in time');
        throw new RemoteError('unreachable', 'The app’s server did not answer');
      }
      if (response.status === 401) {
        await response.body?.cancel();
        if (attempt > 0) throw new RemoteError('lapsed', 'The sign-in lapsed');
        token = await untilAborted(this.#auth.renew(signal), signal);
        continue;
      }
      if (response.status === 404 && this.#session !== null) {
        await response.body?.cancel();
        throw new SessionGone();
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new RemoteError(
          'status',
          `The app’s server answered ${response.status}`,
          response.status,
        );
      }
      this.#session = response.headers.get('mcp-session-id') ?? this.#session;
      if (message.id === undefined) {
        await response.body?.cancel();
        return null;
      }
      let reply: Awaited<ReturnType<typeof readReply>>;
      try {
        reply = await readReply(response, message.id);
      } catch (error) {
        if (signal.aborted || error instanceof RemoteError) throw error;
        if (timeout.aborted)
          throw new RemoteError('timeout', 'The app’s server did not answer in time');
        throw new RemoteError('unreachable', 'The app’s server stopped answering');
      }
      if (reply === null) throw new RemoteError('protocol', 'The app’s server gave no answer');
      if (reply.error !== undefined) {
        const said = (reply.error as { message?: unknown } | null)?.message;
        throw new RemoteError(
          'protocol',
          typeof said === 'string' ? said.slice(0, 300) : 'The app refused the request',
        );
      }
      return reply.result ?? null;
    }
  }
}

/** The answer to request `id`, from a JSON body or an event stream. */
async function readReply(
  response: Response,
  id: unknown,
): Promise<{ result?: unknown; error?: unknown } | null> {
  const text = await response.text();
  if (text.length > 4_000_000) throw new RemoteError('protocol', 'The app answered too much');
  const type = response.headers.get('content-type') ?? '';
  const messages: unknown[] = [];
  if (type.includes('text/event-stream')) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (data === '') continue;
      try {
        messages.push(JSON.parse(data));
      } catch {}
    }
  } else {
    try {
      const parsed = JSON.parse(text) as unknown;
      messages.push(...(Array.isArray(parsed) ? parsed : [parsed]));
    } catch {
      return null;
    }
  }
  const match = messages.find(
    (m) => typeof m === 'object' && m !== null && (m as { id?: unknown }).id === id,
  );
  return (match as { result?: unknown; error?: unknown } | undefined) ?? null;
}

function toolOf(value: unknown): RemoteTool | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.name !== 'string' || v.name.length > 128) return null;
  const hints = (
    typeof v.annotations === 'object' && v.annotations !== null ? v.annotations : {}
  ) as Record<string, unknown>;
  const annotations: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
  } = {};
  for (const key of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) {
    if (typeof hints[key] === 'boolean') annotations[key] = hints[key];
  }
  return {
    name: v.name,
    description: typeof v.description === 'string' ? v.description.slice(0, 4000) : '',
    inputSchema:
      typeof v.inputSchema === 'object' && v.inputSchema !== null
        ? v.inputSchema
        : { type: 'object', properties: {} },
    ...(Object.keys(annotations).length === 0 ? {} : { annotations }),
  };
}

/** A content block as the hub returns it: text, or an image; anything else as its text. */
function contentOf(value: unknown): ToolContent {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  if (v.type === 'text' && typeof v.text === 'string') return { type: 'text', text: v.text };
  if (v.type === 'image' && typeof v.data === 'string' && typeof v.mimeType === 'string') {
    return { type: 'image', data: v.data, mimeType: v.mimeType };
  }
  const resource = v.resource as { text?: unknown; uri?: unknown } | undefined;
  if (v.type === 'resource' && typeof resource?.text === 'string') {
    return { type: 'text', text: resource.text };
  }
  if (v.type === 'resource_link' && typeof v.uri === 'string') {
    return { type: 'text', text: v.uri };
  }
  return { type: 'text', text: JSON.stringify(value).slice(0, 2000) };
}
