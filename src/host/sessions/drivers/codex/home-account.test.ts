/**
 * An added account of Codex is read on a server of its own, started with `CODEX_HOME` moved to
 * that account's home and closed after: never on the shared connection, which runs in the
 * person's own home. The conversation below is written by hand in the shape of the recorded ones
 * (`fixtures/one-word.jsonl`: `initialize`, then `account/read`); the address is invented.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Recorded } from './replay';
import { replayDriver } from './test-support';

const HOME = { CODEX_HOME: 'C:\\data\\accounts\\codex\\a1b2c3d4' };

function conversation(account: unknown): Recorded[] {
  return [
    { conn: 1, dir: 'out', msg: { id: 1, method: 'initialize', params: {} } },
    {
      conn: 1,
      dir: 'in',
      msg: { id: 1, result: { userAgent: 'complot/0.177.4', codexHome: HOME.CODEX_HOME } },
    },
    { conn: 1, dir: 'out', msg: { method: 'initialized' } },
    {
      conn: 1,
      dir: 'out',
      msg: { id: 2, method: 'account/read', params: { refreshToken: false } },
    },
    { conn: 1, dir: 'in', msg: { id: 2, result: account } },
  ] as Recorded[];
}

const drivers: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  for (const driver of drivers.splice(0)) await driver.dispose();
});

describe('codex driver, an added account', () => {
  it('is read in its own home, on a server started for it alone', async () => {
    const { driver, replay } = replayDriver(
      conversation({
        account: { type: 'chatgpt', email: 'ana.lopez@example.com', planType: 'plus' },
        requiresOpenaiAuth: true,
      }),
    );
    drivers.push(driver);
    const read = await driver.homeAccount(HOME);
    expect(read).toMatchObject({
      state: 'ready',
      reason: null,
      account: { label: 'ana.lopez@example.com' },
    });
    expect(read.account?.plan).not.toBeNull();
    expect(replay.starts.map((start) => start.env)).toEqual([HOME]);
  });

  it('says signed out when that home holds no sign-in', async () => {
    const { driver, replay } = replayDriver(
      conversation({ account: null, requiresOpenaiAuth: true }),
    );
    drivers.push(driver);
    expect(await driver.homeAccount(HOME)).toMatchObject({ state: 'signedOut', account: null });
    expect(replay.starts).toHaveLength(1);
  });

  it("reads its usage in its own home, apart from the tool's own figure", async () => {
    const limits = {
      limitId: 'codex',
      limitName: null,
      primary: { usedPercent: 41, windowDurationMins: 300, resetsAt: 1_799_041_766 },
      secondary: null,
      credits: { hasCredits: false, unlimited: false, balance: null },
      planType: 'plus',
      rateLimitReachedType: null,
    };
    const { driver, replay } = replayDriver([
      ...conversation({
        account: { type: 'chatgpt', email: 'ana.lopez@example.com', planType: 'plus' },
        requiresOpenaiAuth: true,
      }),
      { conn: 1, dir: 'out', msg: { id: 3, method: 'account/rateLimits/read', params: null } },
      { conn: 1, dir: 'in', msg: { id: 3, result: { rateLimits: limits } } },
    ] as Recorded[]);
    drivers.push(driver);
    const read = await driver.homeLimits(HOME);
    expect(read?.account).toBe('ana.lopez@example.com');
    expect(read?.windows.map((window) => window.usedPercent)).toEqual([41]);
    expect(replay.starts.map((start) => start.env)).toEqual([HOME]);
  });
});
