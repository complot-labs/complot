import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DriverContext } from '../../driver';
import { recorder } from '../contract.test-suite';
import { createDemoDriver } from '.';
import { standInLoaders, standInsOf } from './stand-ins';

let cacheDir: string;
const context = (): DriverContext => ({
  cacheDir,
  log: { debug() {}, info() {}, warn() {}, error() {} },
  executableOverride: null,
  language: 'en',
});

beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), 'complot-stand-ins-'));
});
afterEach(() => {
  delete process.env.COMPLOT_DEMO_DRIVER;
  rmSync(cacheDir, { recursive: true, force: true });
});

const SPEC = JSON.stringify({
  codex: { name: 'Codex', used: 70 },
  cursor: { name: 'Cursor', usage: false },
  grok: { name: 'Grok', state: 'signedOut', reason: 'Grok is signed out' },
});

it('reads nothing unless a test names the tools the demo tool stands in for', () => {
  expect(standInsOf(undefined)).toEqual({});
  expect(standInsOf('')).toEqual({});
  expect(standInsOf('not json')).toEqual({});
  expect(standInsOf('{"codex": {"used": 70}}')).toEqual({});
  expect(Object.keys(standInLoaders(undefined))).toEqual([]);
  expect(Object.keys(standInLoaders(SPEC))).toEqual(['codex', 'cursor', 'grok']);
});

it('each stand-in is the demo tool under that id and name, ready or not, reporting usage or not', async () => {
  process.env.COMPLOT_DEMO_DRIVER = '1';
  const loaders = standInLoaders(SPEC);
  const build = async (id: string) => {
    const module = await loaders[id]?.();
    expect(module?.enabled?.()).toBe(true);
    const driver = await module?.default(context());
    if (driver === undefined) throw new Error(`no ${id}`);
    return driver;
  };

  const codex = await build('codex');
  expect([codex.id, codex.name]).toEqual(['codex', 'Codex']);
  const ready = await codex.probe();
  expect(ready.state).toBe('ready');
  expect(ready.capabilities).toContain('limits');
  const read = await codex.limits?.();
  expect(read?.providerId).toBe('codex');
  expect(read?.windows[0]?.usedPercent).toBe(70);

  const cursor = await build('cursor');
  const quiet = await cursor.probe();
  expect(quiet.state).toBe('ready');
  expect(quiet.capabilities).not.toContain('limits');

  const grok = await build('grok');
  const out = await grok.probe();
  expect([out.state, out.reason]).toEqual(['signedOut', 'Grok is signed out']);
  expect(out.capabilities).toEqual([]);

  for (const driver of [codex, cursor, grok]) await driver.dispose();
});

it('stands in only where the demo tool itself is switched on', async () => {
  const module = await standInLoaders(SPEC).codex?.();
  expect(module?.enabled?.()).toBe(false);
});

it('is signed out until its sign-in leaves an account, then names it', async () => {
  process.env.COMPLOT_DEMO_DRIVER = '1';
  const file = join(cacheDir, 'account.json');
  const spec = JSON.stringify({
    codex: { name: 'Codex', accountFile: file, reason: 'Codex is not signed in' },
  });
  const module = await standInLoaders(spec).codex?.();
  const driver = await module?.default(context());
  if (driver === undefined) throw new Error('no codex');
  expect(await driver.probe()).toMatchObject({
    state: 'signedOut',
    reason: 'Codex is not signed in',
    account: null,
  });
  writeFileSync(file, JSON.stringify({ label: 'ana.lopez@example.com', plan: 'Plus' }));
  expect(await driver.probe()).toMatchObject({
    state: 'ready',
    account: { label: 'ana.lopez@example.com', plan: 'Plus' },
  });
  await driver.dispose();
});

it('a stand-in with no figure refuses a turn on its limit in its own sentence, as OpenCode does', async () => {
  const driver = createDemoDriver(context(), {
    delayMs: 1,
    standIn: {
      id: 'opencode',
      name: 'OpenCode',
      usage: false,
      refuses: 'Free usage limit reached.',
    },
  });
  try {
    const rec = recorder(process.cwd());
    const session = await driver.open(rec.options());
    await session.send({ text: 'limit reached', attachments: [] });
    const ended = await rec.next('turnEnded');
    await session.close();
    expect(
      rec.events.flatMap((event) => (event.type === 'notice' ? [[event.code, event.text]] : [])),
    ).toEqual([['limitReached', 'Free usage limit reached.']]);
    // No figure goes with it, and the turn ends as a refused one does.
    expect(rec.events.some((event) => event.type === 'limits')).toBe(false);
    expect(ended).toMatchObject({ status: 'failed', error: 'Free usage limit reached.' });
  } finally {
    await driver.dispose();
  }
});
