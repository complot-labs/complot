import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { DOOR } from '../../shared/pocket';
import { setDriverLoadersForTests } from '../sessions';
import { type Answer, ask, cookieOf, Way } from './testing';

// A host, its sockets and other programs: on a busy computer each step takes its time.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

/** The whole of it over the road, with a stand-in in Tailscale's place. */
const NAME = 'my-pc.tail1234.ts.net';
const FROM = { host: NAME, origin: `https://${NAME}` };
const cleanup: (() => Promise<void> | void)[] = [];
let file = '';

beforeAll(() => setDriverLoadersForTests({}));
afterAll(() => setDriverLoadersForTests(null));
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'complot-road-'));
  file = join(dir, 'state.json');
  process.env.COMPLOT_TEST_TAILSCALE = JSON.stringify([
    process.execPath,
    join(__dirname, 'fixtures', 'tailscale.mjs'),
    file,
  ]);
  vi.stubGlobal('fetch', async () => new Response('null'));
  cleanup.push(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    delete process.env.COMPLOT_TEST_TAILSCALE;
    vi.unstubAllGlobals();
  });
});
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const set = (state: object): void => writeFileSync(file, JSON.stringify(state));
const now = (): Record<string, unknown> =>
  JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
const running = { backend: 'Running', https: true, allowed: true };

const pair = async (way: Way): Promise<string> => {
  const code = await way.code();
  const asked = await ask(way.port, DOOR.pair, { headers: FROM, body: { code, model: '' } });
  const { ticket } = JSON.parse(asked.body) as { ticket: string };
  const { asking } = await way.window.call('pocket.state');
  await way.window.call('pocket.answer', { id: asking?.id ?? '', letIn: true });
  return cookieOf(await ask(way.port, DOOR.wait, { headers: FROM, body: { ticket } }));
};
const me = (way: Way, cookie: string): Promise<Answer> =>
  ask(way.port, DOOR.me, { headers: { host: NAME, cookie } });

it('serves nobody before the way is whole, and says what it lacks', async () => {
  set({ ...running, allowed: false });
  const way = await Way.open(cleanup, { road: true });
  await way.on();
  expect((await way.window.call('pocket.state')).road).toMatchObject({ step: 'https' });
  await expect(way.window.call('pocket.invite')).rejects.toMatchObject({
    code: 'pocket.not_ready',
  });
  for (const host of [NAME, `127.0.0.1:${way.port}`, 'localhost']) {
    expect((await ask(way.port, '/', { headers: { host } })).status).toBe(421);
  }
  set(running);
  const { road } = await way.window.call('pocket.refresh');
  expect(road).toEqual({ step: 'ready', detail: null, address: `https://${NAME}` });
  expect((await ask(way.port, '/', { headers: { host: NAME } })).status).toBe(200);
});

it('keeps a phone while Tailscale is away, and takes back what it made when turned off', async () => {
  set(running);
  const way = await (await Way.open(cleanup, { road: true })).on();
  const cookie = await pair(way);
  // Held by the browser to this one name, over HTTPS alone.
  expect(cookie).toMatch(/^__Host-complot-key=/);
  expect(JSON.parse((await me(way, cookie)).body)).toMatchObject({ phone: 'iPhone' });
  const served = now().serve;
  for (const away of [{ stopped: true }, { backend: 'Starting' }, { backend: 'NeedsLogin' }]) {
    set({ ...away, serve: served });
    await way.window.call('pocket.refresh');
    expect((await me(way, cookie)).body).not.toBe('null');
  }
  set({ ...running, serve: served });
  await way.window.call('pocket.refresh');
  await way.window.call('pocket.turnOff');
  expect(now().serve).toEqual({});
  await expect(me(way, cookie)).rejects.toThrow(/ECONNREFUSED/);
  expect(way.logged.join('\n')).not.toMatch(/tail1234|my-pc/);
});

it('takes its address away when the app quits, and serves it again when it is back', async () => {
  set(running);
  const way = await (await Way.open(cleanup, { road: true })).on();
  const cookie = await pair(way);
  const { port } = way;
  await way.quit();
  expect(now().serve).toEqual({});
  await expect(me(way, cookie)).rejects.toThrow(/ECONNREFUSED/);
  // The computer starts again, and Tailscale comes up after the app: the address is known already,
  // and is served by itself once it can be.
  set({ stopped: true });
  const again = await Way.open(cleanup, { road: true, dir: way.dir });
  await expect
    .poll(async () => (await again.window.call('pocket.state')).road?.step, { timeout: 20_000 })
    .toBe('closed');
  expect(again.atPort().port).toBe(port);
  expect(JSON.parse((await me(again, cookie)).body)).toMatchObject({ phone: 'iPhone' });
  set(running);
  await expect
    .poll(async () => (await again.window.call('pocket.state')).road?.step, { timeout: 40_000 })
    .toBe('ready');
  expect(now().serve).toMatchObject({
    Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } },
  });
  expect(JSON.parse((await me(again, cookie)).body)).toMatchObject({ phone: 'iPhone' });
});

it('leaves nothing behind while it is off, also what Tailscale could not take back then', async () => {
  set(running);
  const way = await (await Way.open(cleanup, { road: true })).on();
  const { serve } = now();
  set({ stopped: true, serve });
  await way.window.call('pocket.turnOff');
  expect(now().serve).toEqual(serve);
  set({ ...running, serve });
  await expect.poll(() => now().serve, { timeout: 40_000 }).toEqual({});
});

it('ends no phone for a request that only says it came from the internet', async () => {
  set(running);
  const way = await (await Way.open(cleanup, { road: true })).on();
  const cookie = await pair(way);
  const headers = { host: NAME, 'tailscale-funnel-request': '?1' };
  expect((await ask(way.port, '/', { headers })).status).toBe(421);
  await way.window.call('pocket.refresh');
  expect(JSON.parse((await me(way, cookie)).body)).toMatchObject({ phone: 'iPhone' });
});

it('stops serving the moment its address is open to the internet, and takes itself away', async () => {
  set(running);
  const way = await (await Way.open(cleanup, { road: true })).on();
  const cookie = await pair(way);
  const { serve } = now() as { serve: object };
  set({ ...running, serve: { ...serve, AllowFunnel: { [`${NAME}:443`]: true } } });
  const headers = { host: NAME, 'tailscale-funnel-request': '?1' };
  expect((await ask(way.port, '/', { headers })).status).toBe(421);
  await expect
    .poll(() => (now().serve as { Web?: unknown }).Web, { timeout: 10_000 })
    .toBe(undefined);
  await expect.poll(async () => (await me(way, cookie)).status, { timeout: 10_000 }).toBe(421);
  expect((await way.window.call('pocket.state')).road?.step).toBe('public');
});
