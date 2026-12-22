import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { type StandIn, startStandIn } from '../../../scripts/lib/standin-mail';
import {
  authorizationUrl,
  canonical,
  challenge,
  discover,
  exchange,
  Loopback,
  metadataCandidates,
  pkce,
  refresh,
  register,
  SignInError,
} from './oauth';

const words = { done: 'Signed in', failed: 'Not signed in', close: 'Close this tab' };
const signal = () => AbortSignal.timeout(20_000);
let stand: StandIn | null = null;

afterEach(async () => {
  await stand?.close();
  stand = null;
});

async function reasonOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof SignInError) return error.reason;
    throw error;
  }
  return 'resolved';
}

/** A fetch that answers from a table of address → JSON (404 for anything else). */
function table(
  entries: Record<string, { status?: number; body?: unknown; headers?: Record<string, string> }>,
) {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const entry = entries[url];
    if (entry === undefined) return new Response('', { status: 404 });
    return new Response(entry.body === undefined ? '' : JSON.stringify(entry.body), {
      status: entry.status ?? 200,
      headers: { 'content-type': 'application/json', ...entry.headers },
    });
  }) as typeof fetch;
}

describe('signing in to a tool server', () => {
  it('reads the challenge and the metadata addresses the standard names', () => {
    expect(
      challenge(
        'Bearer error="invalid_token", resource_metadata="https://a.example/.well-known/x", scope="mail offline_access"',
      ),
    ).toEqual({
      error: 'invalid_token',
      resource_metadata: 'https://a.example/.well-known/x',
      scope: 'mail offline_access',
    });
    expect(metadataCandidates('https://auth.example')).toEqual([
      'https://auth.example/.well-known/oauth-authorization-server',
      'https://auth.example/.well-known/openid-configuration',
    ]);
    expect(metadataCandidates('https://auth.example/tenant1/')).toEqual([
      'https://auth.example/.well-known/oauth-authorization-server/tenant1',
      'https://auth.example/.well-known/openid-configuration/tenant1',
      'https://auth.example/tenant1/.well-known/openid-configuration',
    ]);
    expect(canonical('HTTPS://Mail.Example/mcp/#x')).toBe('https://mail.example/mcp');
  });

  it('discovers the authorization server from the 401 and its metadata', async () => {
    stand = await startStandIn();
    const found = await discover(stand.url, { signal: signal() });
    expect(found.resource).toBe(stand.url);
    expect(found.server.issuer).toBe(stand.origin);
    expect(found.server.registrationEndpoint).toBe(`${stand.origin}/register`);
    expect(found.server.issParameter).toBe(true);
    expect(found.scope).toBe('mail offline_access');
    expect(found.hosts).toEqual([new URL(stand.origin).host]);
  });

  it('refuses what the standard says to refuse', async () => {
    const server = 'https://mail.example/mcp';
    const prm = 'https://mail.example/.well-known/oauth-protected-resource/mcp';
    const as = 'https://auth.example/.well-known/oauth-authorization-server';
    const good = {
      issuer: 'https://auth.example',
      authorization_endpoint: 'https://auth.example/authorize',
      token_endpoint: 'https://auth.example/token',
      registration_endpoint: 'https://auth.example/register',
      code_challenge_methods_supported: ['S256'],
    };
    const base = {
      [server]: {
        status: 401,
        headers: { 'www-authenticate': `Bearer resource_metadata="${prm}"` },
      },
      [prm]: { body: { resource: server, authorization_servers: ['https://auth.example'] } },
    };
    const run = (extra: Record<string, unknown>) =>
      reasonOf(
        discover(server, { signal: signal(), fetch: table({ ...base, ...extra }) as never }),
      );
    expect(await run({ [as]: { body: good } })).toBe('resolved');
    // No PKCE S256: the client must refuse.
    expect(
      await run({ [as]: { body: { ...good, code_challenge_methods_supported: ['plain'] } } }),
    ).toBe('unsupported');
    // Metadata that speaks for another issuer is not used.
    expect(await run({ [as]: { body: { ...good, issuer: 'https://evil.example' } } })).toBe(
      'refused',
    );
    // No registration: this app cannot get in.
    expect(await run({ [as]: { body: { ...good, registration_endpoint: undefined } } })).toBe(
      'unsupported',
    );
    // Endpoints that are not https.
    expect(
      await run({ [as]: { body: { ...good, token_endpoint: 'http://auth.example/token' } } }),
    ).toBe('refused');
    // Metadata that names another server.
    expect(
      await run({
        [prm]: {
          body: {
            resource: 'https://other.example/mcp',
            authorization_servers: ['https://auth.example'],
          },
        },
        [as]: { body: good },
      }),
    ).toBe('refused');
    // A server that answers without a sign-in.
    expect(
      await reasonOf(
        discover(server, { signal: signal(), fetch: table({ [server]: { body: {} } }) as never }),
      ),
    ).toBe('noSignIn');
    // Nothing answers.
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await reasonOf(discover(server, { signal: signal(), fetch: down }))).toBe('unreachable');
    // A plain http address off this computer.
    expect(await reasonOf(discover('http://mail.example/mcp', { signal: signal() }))).toBe(
      'refused',
    );
  });

  it('says when a service lets no app register itself', async () => {
    stand = await startStandIn({ registration: false });
    expect(await reasonOf(discover(stand.url, { signal: signal() }))).toBe('unsupported');
  });

  it('makes a PKCE pair the server can check', () => {
    const pair = pkce();
    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.challenge).toBe(createHash('sha256').update(pair.verifier).digest('base64url'));
    expect(pkce().verifier).not.toBe(pair.verifier);
  });

  it('registers as a native app, signs in through the loopback, exchanges and refreshes', async () => {
    stand = await startStandIn();
    const found = await discover(stand.url, { signal: signal() });
    const loopback = await Loopback.open(words);
    expect(loopback.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const client = await register(found.server, loopback.redirectUri, {
      signal: signal(),
      name: 'Complot',
    });
    expect(stand.registrations[0]).toMatchObject({
      application_type: 'native',
      token_endpoint_auth_method: 'none',
      redirect_uris: [loopback.redirectUri],
    });
    const pair = pkce();
    const address = authorizationUrl(found, client, {
      redirectUri: loopback.redirectUri,
      challenge: pair.challenge,
      state: 'state-1',
    });
    const query = new URL(address).searchParams;
    expect(query.get('code_challenge_method')).toBe('S256');
    expect(query.get('resource')).toBe(stand.url);
    const waiting = loopback.wait(
      { state: 'state-1', issuer: found.server.issuer, issRequired: true },
      10_000,
      signal(),
    );
    const back = await stand.approve(address);
    const page = await fetch(back);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Signed in');
    const code = await waiting;
    const tokens = await exchange(
      found,
      client,
      { code, verifier: pair.verifier, redirectUri: loopback.redirectUri },
      { signal: signal(), now: 1000 },
    );
    expect(tokens.access).toMatch(/^acc_/);
    expect(tokens.expiresAt).toBe(1000 + 3600 * 1000);
    // A code is used once.
    expect(
      await reasonOf(
        exchange(
          found,
          client,
          { code, verifier: pair.verifier, redirectUri: loopback.redirectUri },
          { signal: signal(), now: 1000 },
        ),
      ),
    ).toBe('expired');
    // Refresh rotates: the old refresh token no longer works.
    const renewed = await refresh(found, client, tokens.refresh as string, {
      signal: signal(),
      now: 2000,
    });
    expect(renewed.access).not.toBe(tokens.access);
    expect(renewed.refresh).not.toBe(tokens.refresh);
    expect(
      await reasonOf(
        refresh(found, client, tokens.refresh as string, { signal: signal(), now: 2000 }),
      ),
    ).toBe('expired');
    // A lapsed sign-in: every token revoked.
    stand.revoke();
    expect(
      await reasonOf(
        refresh(found, client, renewed.refresh as string, { signal: signal(), now: 3000 }),
      ),
    ).toBe('expired');
  });
});

describe('the loopback redirect', () => {
  const expect1 = { state: 'abc', issuer: 'https://auth.example', issRequired: true };

  it('refuses an answer with another state, and takes no second one', async () => {
    const loopback = await Loopback.open(words);
    const waiting = reasonOf(loopback.wait(expect1, 10_000, signal()));
    const first = await fetch(
      `${loopback.redirectUri}?code=x&state=wrong&iss=https://auth.example`,
    );
    expect(first.status).toBe(400);
    expect(await first.text()).toContain('Not signed in');
    expect(await waiting).toBe('refused');
    // Single use: it is closed now.
    await expect(fetch(`${loopback.redirectUri}?code=x&state=abc`)).rejects.toThrow();
  });

  it('refuses an answer from another issuer, or without one when the server sends it', async () => {
    for (const query of ['code=x&state=abc&iss=https://evil.example', 'code=x&state=abc']) {
      const loopback = await Loopback.open(words);
      const waiting = reasonOf(loopback.wait(expect1, 10_000, signal()));
      await fetch(`${loopback.redirectUri}?${query}`);
      expect(await waiting).toBe('refused');
    }
  });

  it('says the person declined, and gives up after its time', async () => {
    const loopback = await Loopback.open(words);
    const waiting = reasonOf(loopback.wait(expect1, 10_000, signal()));
    await fetch(`${loopback.redirectUri}?error=access_denied&state=abc&iss=https://auth.example`);
    expect(await waiting).toBe('denied');

    const late = await Loopback.open(words);
    expect(await reasonOf(late.wait(expect1, 50, signal()))).toBe('timeout');
    await expect(fetch(`${late.redirectUri}?code=x&state=abc`)).rejects.toThrow();
  });

  it('ignores other paths without using up the one answer', async () => {
    const loopback = await Loopback.open(words);
    const waiting = loopback.wait(expect1, 10_000, signal());
    expect(
      (await fetch(`${loopback.redirectUri.replace('/callback', '/favicon.ico')}`)).status,
    ).toBe(404);
    await fetch(`${loopback.redirectUri}?code=the-code&state=abc&iss=https://auth.example`);
    expect(await waiting).toBe('the-code');
  });
});

describe('what a server may say about itself', () => {
  const at = 'https://mcp.example.com/mcp';
  const prm = 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp';
  const meta = 'https://auth.example.com/.well-known/oauth-authorization-server';
  const good = {
    issuer: 'https://auth.example.com',
    authorization_endpoint: 'https://auth.example.com/authorize',
    token_endpoint: 'https://auth.example.com/token',
    registration_endpoint: 'https://auth.example.com/register',
    code_challenge_methods_supported: ['S256'],
  };
  const resource = {
    body: { resource: at, authorization_servers: ['https://auth.example.com'] },
  };

  it('signs in to a server that answers anyone but publishes a sign-in', async () => {
    const found = await discover(at, {
      signal: signal(),
      fetch: table({ [at]: { body: { result: {} } }, [prm]: resource, [meta]: { body: good } }),
    });
    expect(found.server.tokenEndpoint).toBe('https://auth.example.com/token');
  });

  it('tells a server with no sign-in from one that asks for it and does not say how', async () => {
    const openOf = async (status: number): Promise<unknown> => {
      try {
        await discover(at, { signal: signal(), fetch: table({ [at]: { status } }) });
      } catch (error) {
        return error instanceof SignInError ? [error.reason, error.open] : error;
      }
      return null;
    };
    expect(await openOf(200)).toEqual(['noSignIn', true]);
    expect(await openOf(401)).toEqual(['noSignIn', false]);
  });

  it('never lets a server out on the internet send the app to this computer', async () => {
    const named = (body: Record<string, unknown>) =>
      reasonOf(
        discover(at, {
          signal: signal(),
          fetch: table({ [at]: { status: 401 }, [prm]: resource, [meta]: { body } }),
        }),
      );
    expect(await named(good)).toBe('resolved');
    expect(await named({ ...good, token_endpoint: 'http://127.0.0.1:9/token' })).toBe('refused');
    expect(await named({ ...good, authorization_endpoint: 'http://localhost:9/a' })).toBe(
      'refused',
    );
    expect(await named({ ...good, registration_endpoint: 'http://[::1]:9/r' })).toBe('unsupported');
    const asked: string[] = [];
    const away = (async (input: string | URL | Request) => {
      asked.push(String(input));
      return new Response(null, {
        status: 307,
        headers: { location: 'http://127.0.0.1:9/mcp' },
      });
    }) as typeof fetch;
    expect(await reasonOf(discover(at, { signal: signal(), fetch: away }))).toBe('unreachable');
    expect(asked.some((address) => address.includes('127.0.0.1'))).toBe(false);
  });
});
