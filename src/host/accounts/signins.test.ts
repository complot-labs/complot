/**
 * The sign-ins under way, with the stand-in sign-in program run for real: done only once the
 * tool, asked again, says someone is in; every other ending stays as a failure in words.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SignIn } from '../../shared/accounts';
import type { ProviderStatus } from '../../shared/sessions';
import type { SignInPlan } from './plans';
import { startSignIn } from './runner';
import { SignIns } from './signins';

const STAND_IN = resolve(__dirname, '../../../scripts/lib/standin-signin.mjs');
const folders: string[] = [];

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function status(dir: string): ProviderStatus {
  const file = join(dir, 'account.json');
  const account = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as { label: string; plan: string })
    : null;
  return {
    id: 'codex',
    name: 'Codex',
    state: account === null ? 'signedOut' : 'ready',
    reason: null,
    version: '1.0.0',
    path: null,
    account,
    capabilities: [],
    missing: {},
  };
}

function setUp(kind: string, options: { plan?: SignInPlan | null; alone?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'complot-signins-'));
  folders.push(dir);
  const changes: SignIn[] = [];
  const ended: { providerId: string; signedIn: boolean }[] = [];
  const opened: string[] = [];
  const plan: SignInPlan | null =
    options.plan === undefined
      ? {
          way: {
            providerId: 'codex',
            kind: 'app',
            why: null,
            command: 'codex login',
            signOut: 'codex logout',
          },
          launch: { file: process.execPath, args: [STAND_IN, kind, dir] },
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } as Record<string, string>,
          limitMs: 30_000,
          ...(options.alone === true ? { alone: true } : {}),
        }
      : options.plan;
  const signIns = new SignIns({
    plan: async () => plan,
    start: (chosen, onView) =>
      startSignIn(chosen.launch ?? { file: '', args: [] }, {
        env: chosen.env,
        limitMs: chosen.limitMs,
        quietMs: 150,
        onView,
      }),
    refresh: async () => status(dir),
    openUrl: async (url) => {
      opened.push(url);
    },
    emit: (signIn) => changes.push(signIn),
    ended: (providerId, _homeId, signedIn) => ended.push({ providerId, signedIn }),
    log: { warn: () => undefined },
  });
  return { dir, signIns, changes, ended, opened };
}

async function until<T>(read: () => T | null | undefined, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 50));
  }
}

describe('SignIns', () => {
  it('waits on the page, opens it on request, and ends once the tool says someone is in', async () => {
    const { dir, signIns, changes, ended, opened } = setUp('page');
    const first = await signIns.start('codex');
    expect(first.phase).toBe('starting');
    // Asked again while it runs: the same sign-in, not a second one.
    expect((await signIns.start('codex')).startedAt).toBe(first.startedAt);
    await until(() => changes.find((change) => change.phase === 'waiting' && change.url !== null));
    await signIns.openPage('codex');
    expect(opened).toEqual(['https://auth.example.com/authorize?client=standin&state=7f3a']);
    writeFileSync(join(dir, 'approve'), '');
    await until(() => ended[0]);
    expect(ended).toEqual([{ providerId: 'codex', signedIn: true }]);
    expect(changes.some((change) => change.phase === 'checking')).toBe(true);
    expect(signIns.list()).toEqual([]);
  }, 20_000);

  it('types the person’s answer to the tool’s question', async () => {
    const { dir, signIns, changes, ended } = setUp('choice');
    await signIns.start('codex');
    const asked = await until(() => changes.find((change) => change.phase === 'question'));
    expect(asked.question?.choices.map((choice) => choice.answer)).toEqual(['1', '2']);
    signIns.answer('codex', '1');
    await until(() => changes.find((change) => change.phase === 'waiting' && change.url !== null));
    writeFileSync(join(dir, 'approve'), '');
    await until(() => ended[0]);
    expect(ended[0]?.signedIn).toBe(true);
  }, 20_000);

  it('stays as a failure, in words, when the command ends well and nobody is in', async () => {
    const { signIns, changes, ended } = setUp('nobody');
    await signIns.start('codex');
    const failed = await until(() => changes.find((change) => change.phase === 'failed'));
    expect(failed).toMatchObject({ failure: 'notSignedIn', exitCode: 0 });
    expect(failed.detail).toContain('Login was not completed.');
    expect(ended).toEqual([]);
    signIns.dismiss('codex');
    expect(ended).toEqual([{ providerId: 'codex', signedIn: false }]);
    expect(signIns.list()).toEqual([]);
  }, 20_000);

  it('says a failure with its exit code, and a second start tries again', async () => {
    const { signIns, changes } = setUp('fail');
    await signIns.start('codex');
    const failed = await until(() => changes.find((change) => change.phase === 'failed'));
    expect(failed).toMatchObject({ failure: 'exit', exitCode: 1 });
    expect(failed.detail).toContain('Error: the sign-in service did not answer (503)');
    const again = await signIns.start('codex');
    expect(again.phase).toBe('starting');
    await until(() => changes.filter((change) => change.phase === 'failed').length > 1 || null);
  }, 20_000);

  it('a tool that needs a terminal fails as such', async () => {
    const { signIns, changes } = setUp('tty');
    await signIns.start('codex');
    const failed = await until(() => changes.find((change) => change.phase === 'failed'));
    expect(failed.failure).toBe('terminal');
  }, 20_000);

  it('Cancel stops the program and ends the sign-in, signed in to nothing', async () => {
    const { dir, signIns, ended } = setUp('hang');
    await signIns.start('codex');
    await until(() => (existsSync(join(dir, 'calls.txt')) ? true : null));
    await signIns.cancel('codex');
    expect(ended).toEqual([{ providerId: 'codex', signedIn: false }]);
    expect(signIns.list()).toEqual([]);
  }, 20_000);

  it('runs a sign-in in an added account’s home apart from the tool’s own', async () => {
    const { signIns } = setUp('hang');
    const own = await signIns.start('codex');
    const added = await signIns.start('codex', 'a1b2c3d4');
    expect(own.homeId).toBe('own');
    expect(added.homeId).toBe('a1b2c3d4');
    expect(signIns.busy('codex', 'a1b2c3d4')).toBe(true);
    expect(
      signIns
        .list()
        .map((signIn) => signIn.homeId)
        .sort(),
    ).toEqual(['a1b2c3d4', 'own']);
    await signIns.cancel('codex', 'a1b2c3d4');
    expect(signIns.list().map((signIn) => signIn.homeId)).toEqual(['own']);
    await signIns.cancel('codex');
    expect(signIns.list()).toEqual([]);
  }, 20_000);

  it('one sign-in at a time for a tool on a fixed port: the newer stops the other, quietly', async () => {
    // Codex listens on localhost:1455; a second `codex login` cancels the first ("Login
    // cancelled", exit 1), which the app showed as a failed sign-in.
    const { signIns, changes, ended } = setUp('hang', { alone: true });
    await signIns.start('codex');
    await until(() => changes.find((change) => change.phase === 'waiting'));
    const added = await signIns.start('codex', 'a1b2c3d4');
    expect(added.homeId).toBe('a1b2c3d4');
    expect(signIns.list().map((signIn) => signIn.homeId)).toEqual(['a1b2c3d4']);
    expect(ended).toEqual([{ providerId: 'codex', signedIn: false }]);
    await new Promise((done) => setTimeout(done, 400));
    expect(changes.filter((change) => change.phase === 'failed')).toEqual([]);
    await signIns.cancel('codex', 'a1b2c3d4');
  }, 20_000);

  it('refuses a tool with no way to sign in from the app, and anything after stop', async () => {
    const none = setUp('page', { plan: null });
    await expect(none.signIns.start('codex')).rejects.toMatchObject({ code: 'noWay' });
    const { signIns, changes } = setUp('hang');
    await signIns.start('codex');
    const before = changes.length;
    await signIns.stop();
    await expect(signIns.start('codex')).rejects.toMatchObject({ code: 'stopped' });
    expect(changes.length).toBe(before);
  }, 20_000);
});
