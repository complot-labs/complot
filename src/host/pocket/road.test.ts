import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../node/log';
import { findTailscale, Road, runner, type Served, scrubbed } from './road';

// A host, its sockets and other programs: on a busy computer each step takes its time.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

/** The road against a stand-in of Tailscale's command line (`fixtures/tailscale.mjs`). */
const STAND_IN = join(__dirname, 'fixtures', 'tailscale.mjs');
let logged: string[] = [];
const write = (words: string, detail?: unknown): void => {
  logged.push(`${words} ${JSON.stringify(detail) ?? ''}`);
};
const silent: Logger = {
  debug: write,
  info: write,
  warn: write,
  error: write,
  child: () => silent,
};
const NAME = 'my-pc.tail1234.ts.net';

let dir = '';
let file = '';
let opened: string[] = [];
let served: Served | null = null;
let there = true;
let road: Road;

const set = (state: object): void => writeFileSync(file, JSON.stringify(state));
const state = (): { serve?: Record<string, unknown> } =>
  JSON.parse(readFileSync(file, 'utf8')) as { serve?: Record<string, unknown> };
const calls = (): string[] => {
  try {
    return readFileSync(`${file}.calls`, 'utf8').trim().split('\n');
  } catch {
    return [];
  }
};
const changes = (): string[] =>
  calls().filter((call) => !call.startsWith('status') && !call.startsWith('serve status'));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'complot-road-'));
  file = join(dir, 'state.json');
  opened = [];
  logged = [];
  served = null;
  there = true;
  road = new Road({
    run: runner(() => (there ? [process.execPath, STAND_IN, file] : null)),
    found: () => there,
    log: silent,
    open: async (url) => {
      opened.push(url);
    },
    served: () => served,
    keepServed: (next) => {
      served = next;
    },
  });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const running = { backend: 'Running', https: true, allowed: true };
const ours = (port = 4100): object => ({
  TCP: { 443: { HTTPS: true } },
  Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } },
});

describe('the road', () => {
  it('says each step that is missing, and opens only Tailscale’s own page for it', async () => {
    there = false;
    expect((await road.look(4100)).step).toBe('install');
    await road.open('install');
    there = true;
    set({ backend: 'NeedsLogin' });
    expect(await road.look(4100)).toEqual({ step: 'signIn', detail: null, address: null });
    await road.open('signIn');
    await expect.poll(() => opened.length, { timeout: 5000 }).toBe(2);
    set({ backend: 'Stopped' });
    expect((await road.look(4100)).step).toBe('start');
    set({ backend: 'Running' });
    expect((await road.look(4100)).step).toBe('https');
    await road.open('https');
    set({ backend: 'Running', names: false });
    expect((await road.look(4100)).step).toBe('https');
    await road.open('https');
    set({ ...running, allowed: false, waits: true });
    expect((await road.look(4100)).step).toBe('https');
    await road.open('https');
    expect(opened).toEqual([
      'https://tailscale.com/download/windows',
      'https://login.tailscale.com/a/0123456789abcdef',
      'https://login.tailscale.com/f/serve?node=nQ7rT2kW4x11CNTRL',
      'https://login.tailscale.com/admin/dns',
      'https://login.tailscale.com/f/serve?node=nQ7rT2kW4x11CNTRL',
    ]);
    // Nothing was served meanwhile, and nothing is remembered as if it had been.
    expect(state().serve).toBeUndefined();
    expect(served).toBeNull();
    set(running);
    expect(await road.look(4100)).toEqual({
      step: 'ready',
      detail: null,
      address: `https://${NAME}`,
    });
    expect(state().serve).toEqual(ours());
  });

  it('believes what is served, not that the command ended well', async () => {
    set({ ...running, allowed: false, waits: false });
    expect((await road.look(4100)).step).toBe('https');
    set({ stopped: true });
    expect((await road.look(4100)).step).toBe('closed');
    set({ backend: 'InUseOtherUser' });
    expect((await road.look(4100)).step).toBe('otherUser');
    set({ backend: 'NeedsMachineAuth' });
    expect((await road.look(4100)).step).toBe('approve');
    set({ backend: 'SomethingNew' });
    expect(await road.look(4100)).toMatchObject({ step: 'failed', detail: 'SomethingNew' });
    set({ ...running, names: false });
    expect((await road.look(4100)).step).toBe('https');
  });

  it('makes it once, and takes back exactly that', async () => {
    const his = { '3000': { HTTPS: true } };
    const web = { [`${NAME}:3000`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } };
    set({ ...running, serve: { TCP: his, Web: web } });
    expect((await road.look(4100)).address).toBe(`https://${NAME}`);
    await road.look(4100);
    expect(changes()).toEqual(['serve --bg --yes --https=443 http://127.0.0.1:4100']);
    await road.off();
    expect(state().serve).toEqual({ TCP: his, Web: web });
    expect(changes().at(-1)).toBe('serve --https=443 --set-path=/ off');
    expect(served).toBeNull();
    // Off again: there is nothing of ours to touch.
    const before = changes().length;
    await road.off();
    expect(changes()).toHaveLength(before);
  });

  it('takes the port back whole where the path alone is not taken, when all of it is ours', async () => {
    set({ ...running, wholeOnly: true });
    await road.look(4100);
    await road.off();
    expect(state().serve).toEqual({});
    expect(changes().slice(-2)).toEqual([
      'serve --https=443 --set-path=/ off',
      'serve --https=443 off',
    ]);
  });

  it('does not forget what it made while Tailscale is closed', async () => {
    set(running);
    await road.look(4100);
    const { serve } = state();
    set({ stopped: true, serve });
    await road.off();
    expect(served).not.toBeNull();
    set({ ...running, serve });
    await road.off();
    expect(state().serve).toEqual({});
    expect(served).toBeNull();
  });

  it('takes it back at a quit, also while something runs, and serves nothing after', async () => {
    set(running);
    await road.look(4100);
    const { serve } = state();
    // One more look on its way, for another port: what it would make is not made.
    const look = road.look(4200);
    await road.end();
    expect((await look).step).not.toBe('ready');
    expect(serve).toEqual(ours());
    expect(state().serve).toEqual({});
    expect(served).toBeNull();
    expect((await road.look(4100)).step).toBe('failed');
    expect(state().serve).toEqual({});
  });

  it('leaves what is served there already alone, and takes the next port', async () => {
    const other = {
      TCP: { 443: { HTTPS: true } },
      Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:8080' } } } },
    };
    set({ ...running, serve: other });
    expect((await road.look(4100)).address).toBe(`https://${NAME}:8443`);
    expect(state().serve).toMatchObject({ Web: other.Web });
    await road.off();
    expect(state().serve).toEqual(other);
    const both = { TCP: { 443: { HTTPS: true }, 8443: { TCPForward: '127.0.0.1:22' } } };
    set({ ...running, serve: both });
    expect((await road.look(4100)).step).toBe('busy');
    expect(state().serve).toEqual(both);
  });

  it('serves nothing where the address is open to the internet', async () => {
    const open = { ...ours(8080), AllowFunnel: { [`${NAME}:443`]: true } };
    set({ ...running, serve: open });
    expect((await road.look(4100)).step).toBe('public');
    expect(changes()).toEqual([]);
    // Turned on over ours, later: said, and not undone behind their back.
    set({ ...running, serve: { ...ours(), AllowFunnel: { [`${NAME}:443`]: true } } });
    expect((await road.look(4100)).step).toBe('public');
    expect(changes()).toEqual([]);
    const session = {
      Foreground: { abc: { ...ours(8080), AllowFunnel: { [`${NAME}:443`]: true } } },
    };
    set({ ...running, serve: session });
    expect((await road.look(4100)).step).toBe('public');
  });

  it('moves what it made when the port changes, and shares an address with nobody', async () => {
    set(running);
    await road.look(4100);
    await road.look(4200);
    expect(state().serve).toEqual(ours(4200));
    const shared = ours(4200) as { Web: Record<string, { Handlers: Record<string, unknown> }> };
    const handlers = shared.Web[`${NAME}:443`]?.Handlers ?? {};
    handlers['/api'] = { Proxy: 'http://127.0.0.1:9000' };
    set({ ...running, serve: shared });
    expect((await road.look(4200)).address).toBe(`https://${NAME}:8443`);
    const now = state().serve as unknown as typeof shared;
    expect(now.Web[`${NAME}:443`]?.Handlers).toEqual({
      '/api': { Proxy: 'http://127.0.0.1:9000' },
    });
  });

  it('says why a press did not work, and writes down what was answered with no name in it', async () => {
    set({ backend: 'Stopped', upFails: true });
    await road.look(4100);
    await expect(road.open('start')).rejects.toThrow(/requires mentioning all/);
    set(running);
    await road.look(4100);
    await road.off();
    const all = logged.join('\n');
    expect(all).toContain('"state":"Running"');
    expect(all).toContain('"https":true');
    expect(all).toContain('serve --bg --yes --https=443 http://127.0.0.1:4100');
    expect(all).not.toMatch(/tail1234|my-pc|example\.com|100\.101|0123456789abcdef/);
    expect(
      scrubbed(
        'a@b.com my-pc.tail1.ts.net 100.64.0.1 fd7a:115c:a1e0::1 https://x.y/z nodekey:abcdef12345',
      ),
    ).toBe('<account> <name> <address> <address> <link> <key>');
  });

  it('looks for the program only where a program can be named whole', () => {
    expect(findTailscale({ PATH: '.;tools;', ProgramFiles: dir })).toBeNull();
    writeFileSync(join(dir, 'tailscale.exe'), '');
    const found = findTailscale({ PATH: dir, ProgramFiles: join(dir, 'none') });
    expect(process.platform === 'win32' ? found : join(dir, 'tailscale.exe')).toBe(
      join(dir, 'tailscale.exe'),
    );
  });
});
