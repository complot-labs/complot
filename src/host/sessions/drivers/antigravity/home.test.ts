/**
 * Antigravity's added account: the person's own home with its sign-in in the second store
 * (`AGY_CLI_FORCE_FILE_TOKEN_STORAGE`). Who is signed in there and its usage are asked with the
 * tool's own commands in that environment, never mixed with the person's own account.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DriverContext } from '../../driver.ts';
import type { CommandResult, CommandRunner, ProcessSpec } from '../acp/process.ts';
import { AgyDriver } from './index.ts';
import { agyStrings } from './strings.ts';

const here = (name: string) => join(import.meta.dirname, 'fixtures', name);
const HELP = readFileSync(here('help-1.5.30.txt'), 'utf8');
const ANSWER = readFileSync(here('usage.hand-written.json'), 'utf8');
const STORE = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' };
const words = agyStrings.en;

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

/** `answer`: what `login --status` and `usage --json` say, by whether the second store is on. */
function setup(answer: (store: boolean, args: readonly string[]) => Partial<CommandResult>) {
  const asked: ProcessSpec[] = [];
  const run: CommandRunner = async (spec) => {
    asked.push(spec);
    const base = { code: 0, stdout: '', stderr: '', timedOut: false };
    if (spec.args[0] === '--version') return { ...base, stdout: '1.5.31\n' };
    if (spec.args[0] === '--help') return { ...base, stdout: HELP };
    const store = spec.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === '1';
    return { ...base, ...answer(store, spec.args) };
  };
  const cacheDir = mkdtempSync(join(tmpdir(), 'complot-agy-home-test-'));
  const context: DriverContext = {
    cacheDir,
    executableOverride: null,
    language: 'en',
    log: {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  };
  const driver = new AgyDriver(context, {
    run,
    start: () => {
      throw new Error('no process is started to read an account');
    },
    candidates: () => [process.execPath],
  });
  cleanup.push(async () => {
    await driver.dispose();
    rmSync(cacheDir, { recursive: true, force: true });
  });
  return { driver, asked };
}

describe('antigravity, an added account in the second store', () => {
  it('asks who is signed in there with the store on and its updater off', async () => {
    // 1.5.31: exit 0 and "Signed in as …" when someone is in, 1 and "Error: not signed in…" not.
    const { driver, asked } = setup((store, args) =>
      args[0] !== 'login'
        ? {}
        : store
          ? { code: 1, stderr: "Error: not signed in; run 'agy.exe login' to sign in\n" }
          : { stdout: 'Signed in as ana.lopez@example.com (Google OAuth).\n' },
    );
    expect(await driver.homeAccount(STORE)).toEqual({
      state: 'signedOut',
      reason: words.signedOut,
      account: null,
    });
    const status = asked.filter((spec) => spec.args[0] === 'login');
    expect(status.map((spec) => spec.args)).toEqual([['login', '--status']]);
    expect(status[0]?.env).toEqual({ ...STORE, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' });
    // The person's own account is asked without it, as before.
    expect(await driver.probe()).toMatchObject({
      state: 'ready',
      account: { label: 'ana.lopez@example.com', plan: null },
    });
    expect(asked.filter((spec) => spec.args[0] === 'login').at(-1)?.env).toEqual({
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    });
  });

  it('names the account signed in there, and says when the tool gives no answer', async () => {
    const signedIn = setup(() => ({
      stdout: 'Signed in as bruno.diaz@example.com (Google OAuth).',
    }));
    expect(await signedIn.driver.homeAccount(STORE)).toEqual({
      state: 'ready',
      reason: null,
      account: { label: 'bruno.diaz@example.com', plan: null },
    });
    const unclear = setup(() => ({ code: 3 }));
    expect(await unclear.driver.homeAccount(STORE)).toEqual({
      state: 'error',
      reason: words.probeExit(3),
      account: null,
    });
  });

  it('reads the added account’s usage there, apart from the person’s own', async () => {
    const { driver, asked } = setup((store, args) =>
      args[0] !== 'usage'
        ? {}
        : store
          ? { stdout: ANSWER }
          : {
              code: 1,
              stderr:
                'Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.',
            },
    );
    const added = await driver.homeLimits(STORE);
    expect(added?.windows.length).toBeGreaterThan(0);
    const usage = asked.filter((spec) => spec.args[0] === 'usage');
    expect(usage.map((spec) => spec.env)).toEqual([
      { ...STORE, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
    ]);
    // The own account's read is its own command, without the store, and fails on its own.
    await expect(driver.limits()).rejects.toThrow();
    expect(asked.filter((spec) => spec.args[0] === 'usage').at(-1)?.env).toEqual({
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    });
  });
});
