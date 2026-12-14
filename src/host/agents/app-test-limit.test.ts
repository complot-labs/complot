import { describe, expect, it } from 'vitest';
import { openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { silent } from '../sessions/engine/testing';
import { AppStore } from './apps';
import { agentsMigrations } from './migrations';
import type { Fetch } from './oauth';
import { RemoteClient } from './remote-client';
import { testBox } from './testing';

/**
 * A person's Test of a connected app always comes back: whatever it waits on
 * (the service, a start or a renewal another call began), it ends at its own
 * limit and says so, and its button is given back.
 */

/** A fetch that answers nothing until its caller gives up. */
const silentFetch: Fetch = (_url, init) =>
  new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (signal === undefined || signal === null) return;
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

function signedIn(): { apps: AppStore; id: string } {
  const db = openDatabase(':memory:');
  runMigrations(db, [{ domain: 'agents', migrations: agentsMigrations }], silent);
  const apps = new AppStore(db, testBox);
  const app = apps.addAccount('Mail', 'https://mail.example/mcp', null, 1);
  apps.setSignIn(app.id, { state: 'connected', reason: null, detail: null, at: 1, hosts: [] }, 1);
  return { apps, id: app.id };
}

describe('the Test of a connected app', () => {
  it('ends at its limit when the app never answers, and says it had no answer in time', async () => {
    const { apps, id } = signedIn();
    let told: AbortSignal | null = null;
    const started = Date.now();
    const result = await apps.test(
      id,
      Date.now,
      (_app, signal) => {
        told = signal;
        return new Promise<string[]>(() => undefined);
      },
      50,
    );
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(result).toMatchObject({
      ok: false,
      tools: [],
      error: 'The app did not answer in time',
      reason: 'timeout',
    });
    // What it kept is what the page says, and the work it started was told to stop.
    expect(apps.get(id)?.lastTest).toMatchObject({ ok: false, reason: 'timeout' });
    expect((told as AbortSignal | null)?.aborted).toBe(true);
  });

  it('keeps what the app answered within its limit', async () => {
    const { apps, id } = signedIn();
    const result = await apps.test(id, Date.now, async () => ['list_mail'], 1_000);
    expect(result).toMatchObject({ ok: true, tools: ['list_mail'], error: null });
  });
});

describe('a call to a service’s tool server', () => {
  it('that joins a start another call began stops at its own limit', async () => {
    const client = new RemoteClient(
      'https://mail.example/mcp',
      { token: async () => 'token', renew: async () => 'token' },
      { fetch: silentFetch, timeoutMs: 60_000 },
    );
    // Another call (an agent's, with no limit of its own) began the start, which never answers.
    const other = new AbortController();
    const first = client.tools(other.signal).catch(() => 'stopped');
    const started = Date.now();
    await expect(client.tools(AbortSignal.timeout(50), true)).rejects.toBeDefined();
    expect(Date.now() - started).toBeLessThan(2_000);
    other.abort();
    expect(await first).toBe('stopped');
  });

  it('that waits for a renewal another call began stops at its own limit', async () => {
    // The keeper shares one renewal per app: this one never ends.
    const client = new RemoteClient(
      'https://mail.example/mcp',
      { token: () => new Promise<string>(() => undefined), renew: async () => 'token' },
      { fetch: silentFetch, timeoutMs: 60_000 },
    );
    const started = Date.now();
    await expect(client.tools(AbortSignal.timeout(50), true)).rejects.toBeDefined();
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
