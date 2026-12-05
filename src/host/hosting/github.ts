import { RpcError } from '../../shared/rpc/errors';

/**
 * A small GitHub REST / GraphQL client. Conditional requests with ETags (a
 * `304` costs no rate limit), rate-limit aware (stops calling until the reset
 * instead of hammering), every failure mapped to a typed `hosting.*` error.
 * The token is asked for on each request and never logged.
 */

export const GITHUB_API = 'https://api.github.com';

export interface GitHubClientOptions {
  readonly apiUrl: string;
  /** The credential for this request; throws `hosting.not_connected` when there is none. */
  readonly token: () => Promise<string>;
  /** Called when GitHub refuses the credential (401). */
  readonly onAuthFailed: () => void;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface GitHubResponse<T> {
  readonly status: number;
  readonly data: T;
  readonly headers: Headers;
}

interface CacheEntry {
  readonly etag: string;
  readonly data: unknown;
  readonly headers: Headers;
}

const CACHE_LIMIT = 400;

export class GitHubClient {
  readonly #options: GitHubClientOptions;
  readonly #cache = new Map<string, CacheEntry>();
  #remaining: number | null = null;
  #resetAt: number | null = null;
  #requests = 0;

  constructor(options: GitHubClientOptions) {
    this.#options = options;
  }

  get apiUrl(): string {
    return this.#options.apiUrl.replace(/\/+$/, '');
  }

  /** Requests made (including conditional ones), for tests and diagnostics. */
  get requestCount(): number {
    return this.#requests;
  }

  get rateLimit(): { remaining: number | null; resetAt: number | null } {
    return { remaining: this.#remaining, resetAt: this.#resetAt };
  }

  clearCache(): void {
    this.#cache.clear();
  }

  async get<T>(
    path: string,
    options: { accept?: string; cache?: boolean } = {},
  ): Promise<GitHubResponse<T>> {
    return this.request<T>('GET', path, undefined, options);
  }

  async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    options: { accept?: string; cache?: boolean; redirect?: 'follow' | 'manual' } = {},
  ): Promise<GitHubResponse<T>> {
    if (this.#remaining === 0 && this.#resetAt !== null && Date.now() < this.#resetAt) {
      throw new RpcError('hosting.rate_limited', 'GitHub rate limit reached', {
        resetsAt: this.#resetAt,
      });
    }
    const token = await this.#options.token();
    const url = path.startsWith('http') ? path : `${this.apiUrl}${path}`;
    const useCache = method === 'GET' && options.cache !== false;
    const cached = useCache ? this.#cache.get(url) : undefined;
    const headers: Record<string, string> = {
      Accept: options.accept ?? 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'Complot',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (cached) headers['If-None-Match'] = cached.etag;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const send = (): Promise<Response> => {
      this.#requests++;
      return (this.#options.fetch ?? fetch)(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: options.redirect ?? 'follow',
        signal: AbortSignal.timeout(this.#options.timeoutMs ?? 20_000),
      });
    };
    let response: Response;
    try {
      try {
        response = await send();
      } catch (error) {
        // A kept-alive connection the server just closed fails before the request is
        // read; a request that cannot do harm twice is sent once more.
        if (method === 'POST' || isTimeout(error)) throw error;
        response = await send();
      }
    } catch (error) {
      throw new RpcError('hosting.network', 'GitHub could not be reached', {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    this.#readRateLimit(response.headers);

    if (response.status === 304 && cached) {
      return { status: 200, data: cached.data as T, headers: cached.headers };
    }
    if (response.status >= 200 && response.status < 400) {
      const text = await response.text();
      const data = (text === '' ? null : safeJson(text)) as T;
      const etag = response.headers.get('etag');
      if (useCache && etag) {
        if (this.#cache.size >= CACHE_LIMIT) {
          const oldest = this.#cache.keys().next().value;
          if (oldest !== undefined) this.#cache.delete(oldest);
        }
        this.#cache.set(url, { etag, data, headers: response.headers });
      }
      return { status: response.status, data, headers: response.headers };
    }
    throw await this.#error(response);
  }

  async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const response = await this.request<{
      data?: T;
      errors?: { message: string; type?: string }[];
    }>('POST', '/graphql', { query, variables });
    const errors = response.data?.errors;
    if (errors && errors.length > 0) {
      const first = errors[0];
      if (first?.type === 'NOT_FOUND') throw new RpcError('hosting.not_found', first.message);
      if (first?.type === 'FORBIDDEN')
        throw new RpcError('hosting.forbidden', first.message, { needed: [] });
      throw new RpcError('hosting.rejected', first?.message ?? 'GitHub refused the request', {
        status: 200,
      });
    }
    if (response.data?.data === undefined)
      throw new RpcError('hosting.rejected', 'GitHub sent no data');
    return response.data.data;
  }

  #readRateLimit(headers: Headers): void {
    const remaining = headers.get('x-ratelimit-remaining');
    const reset = headers.get('x-ratelimit-reset');
    if (remaining !== null && remaining !== '') this.#remaining = Number(remaining);
    if (reset !== null && reset !== '') this.#resetAt = Number(reset) * 1000;
  }

  async #error(response: Response): Promise<RpcError> {
    let message = '';
    let errors: unknown = null;
    try {
      const body = safeJson(await response.text()) as { message?: string; errors?: unknown } | null;
      message = typeof body?.message === 'string' ? body.message : '';
      errors = body?.errors ?? null;
    } catch {
      message = '';
    }
    const status = response.status;
    if (status === 401) {
      this.#options.onAuthFailed();
      return new RpcError('hosting.auth_failed', 'GitHub refused the credential', { status });
    }
    const retryAfter = response.headers.get('retry-after');
    if (
      status === 429 ||
      (status === 403 &&
        (this.#remaining === 0 || retryAfter !== null || /rate limit/i.test(message)))
    ) {
      const resetsAt = retryAfter !== null ? Date.now() + Number(retryAfter) * 1000 : this.#resetAt;
      if (retryAfter !== null) {
        this.#remaining = 0;
        this.#resetAt = resetsAt;
      }
      return new RpcError('hosting.rate_limited', 'GitHub rate limit reached', { resetsAt });
    }
    if (status === 403) {
      const accepted = response.headers.get('x-accepted-oauth-scopes');
      const needed = accepted
        ? accepted
            .split(',')
            .map((scope) => scope.trim())
            .filter(Boolean)
        : [];
      return new RpcError(
        'hosting.forbidden',
        message || 'The GitHub credential is not allowed to do this',
        { needed },
      );
    }
    if (status === 404)
      return new RpcError('hosting.not_found', message || 'Not found on GitHub', { status });
    if (status === 405 || status === 409) {
      return new RpcError('hosting.not_mergeable', message || 'GitHub refused to merge', {
        reason:
          status === 409
            ? 'headChanged'
            : /not allowed/i.test(message)
              ? 'methodNotAllowed'
              : 'blocked',
        status,
      });
    }
    return new RpcError('hosting.rejected', message || `GitHub answered ${status}`, {
      status,
      message,
      errors,
    });
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
