import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import { RpcClient } from '../../shared/rpc/client';
import { RpcError } from '../../shared/rpc/errors';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { silent } from '../git/testing/sandbox';
import { startKernel } from '../kernel/kernel';

/*
 * The device domain against the stand-in dev server (`scripts/lib/standin-expo.mjs`):
 * what makes a folder an app, when a server counts as the project's own, the
 * link the phone app opens, and what the tab did by itself in a project.
 */

const STAND_IN = resolve(__dirname, '../../../scripts/lib/standin-expo.mjs');

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-device-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

async function boot() {
  const dataDir = join(tempDir(), 'data');
  mkdirSync(dataDir);
  const kernel = await startKernel({ dataDir, log: silent });
  cleanup.push(() => kernel.stop());
  const client = new RpcClient<Contract>({ timeoutMs: 30_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  return client;
}

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcError) return error.code;
    throw error;
  }
  throw new Error('expected the call to fail');
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => done(port));
    });
  });
}

/** A folder with an Expo app whose own start script names a port. */
function appFolder(port: number, extra: Record<string, unknown> = {}): string {
  const dir = tempDir();
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'standin-app',
      scripts: { start: `expo start --port ${port}` },
      dependencies: { expo: '~54.0.0', 'react-dom': '19.1.0', 'react-native-web': '~0.21.0' },
      ...extra,
    }),
  );
  writeFileSync(join(dir, 'app.json'), JSON.stringify({ expo: { name: 'Stand-in app' } }));
  return dir;
}

/** Starts the stand-in and waits for its announcement; stopped by its own PID after the test. */
function standIn(port: number, root: string): Promise<{ child: ChildProcess; lines: string[] }> {
  const child = spawn(process.execPath, [STAND_IN, '--port', String(port), '--root', root], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  cleanup.push(
    () =>
      new Promise<void>((done) => {
        if (child.exitCode !== null) return done();
        child.once('exit', () => done());
        child.kill();
      }),
  );
  const lines: string[] = [];
  return new Promise((done, fail) => {
    const timer = setTimeout(
      () => fail(new Error(`no announcement: ${lines.join(' | ')}`)),
      15_000,
    );
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      lines.push(...chunk.split('\n'));
      if (lines.some((line) => line.includes('Metro waiting on exp://'))) {
        clearTimeout(timer);
        done({ child, lines });
      }
    });
    child.once('exit', (code) => fail(new Error(`stand-in exited ${code}`)));
  });
}

describe('device domain', () => {
  it('knows an Expo app by the expo package and an app config, and nothing else', async () => {
    const client = await boot();
    const app = appFolder(8090);
    expect(await client.call('device.detect', { cwd: app })).toMatchObject({
      name: 'Stand-in app',
      web: true,
      ports: [8090, 8081, 8082, 8083, 8084],
      start: { kind: 'script', name: 'start' },
    });
    const plain = tempDir();
    writeFileSync(join(plain, 'package.json'), JSON.stringify({ dependencies: { expo: '54' } }));
    expect(await client.call('device.detect', { cwd: plain })).toBeNull();
    expect(await client.call('device.detect', { cwd: tempDir() })).toBeNull();
    expect(await failure(client.call('device.detect', { cwd: 'relative/path' }))).toBe(
      'invalid_params',
    );
  });

  it("finds the project's own server, and not another project's on the same port", async () => {
    const client = await boot();
    const port = await freePort();
    const app = appFolder(port);
    expect(await client.call('device.status', { cwd: app, sessionId: null })).toEqual({
      state: 'stopped',
      port: null,
      url: null,
      words: [],
    });

    const other = appFolder(port);
    const server = await standIn(port, other);
    // Running, but for another folder: not this project's.
    expect((await client.call('device.status', { cwd: app, sessionId: null })).state).toBe(
      'stopped',
    );
    expect(await client.call('device.status', { cwd: other, sessionId: null })).toEqual({
      state: 'running',
      port,
      url: `http://localhost:${port}/`,
      words: [],
    });

    // The link the phone app opens: the address the server announces, as it printed it. Its
    // manifest takes a while to build: a first look may come back empty, a later one has it.
    let link: string | null = null;
    const asked = Date.now();
    while (link === null && Date.now() - asked < 15_000) {
      link = await client.call('device.link', { cwd: other, port, sessionId: null });
      if (link === null) await new Promise((done) => setTimeout(done, 500));
    }
    const printed = server.lines
      .find((line) => line.includes('exp://'))
      ?.split('on ')[1]
      ?.trim();
    expect(link).toBe(printed);
    expect(link).toMatch(new RegExp(`^exp://[\\d.]+:${port}$`));
    // Asked for a project the server is not: nothing.
    expect(await client.call('device.link', { cwd: app, port, sessionId: null })).toBeNull();
  });

  it('keeps a server it started as running while it is too busy to answer', async () => {
    const client = await boot();
    const port = await freePort();
    const app = appFolder(port, {
      scripts: {
        start: `node "${STAND_IN}" --port ${port} --stall-status 5000`,
        serve: `expo start --port ${port}`,
      },
    });
    const run = await client.call('terminal.runScript', { root: app, name: 'start', owner: 't1' });
    cleanup.push(() => client.call('terminal.close', { id: run.id }).catch(() => undefined));
    const look = () => client.call('device.status', { cwd: app, sessionId: run.id });
    const started = Date.now();
    while ((await look()).state !== 'running') {
      if (Date.now() - started > 30_000) throw new Error('the stand-in never answered');
      await new Promise((done) => setTimeout(done, 300));
    }
    // The link it printed in its terminal, at once: a phone's address, never this computer's.
    const link = await client.call('device.link', { cwd: app, port, sessionId: run.id });
    expect(link).toMatch(new RegExp(`^exp://[\\d.]+:${port}$`));
    expect(link?.startsWith('exp://127.')).toBe(false);
    // It answered once; now it bundles and does not answer. Its command still runs: it is not dead.
    const until = Date.now() + 3500;
    while (Date.now() < until) {
      expect(await look()).toMatchObject({ state: 'running', port });
      await new Promise((done) => setTimeout(done, 250));
    }
    // Stopped in its terminal: not running, at once, not after a grace.
    await client.call('terminal.write', { id: run.id, data: '\u0003' });
    const stopping = Date.now();
    while ((await look()).state === 'running') {
      if (Date.now() - stopping > 10_000) throw new Error('still running after its command ended');
      await new Promise((done) => setTimeout(done, 250));
    }
    expect((await look()).state).toBe('stopped');
  }, 60_000);

  it("says, in the server's own words, why a start in a terminal failed", async () => {
    const client = await boot();
    const app = appFolder(await freePort(), {
      scripts: { start: `node "${STAND_IN}" --crash` },
    });
    const run = await client.call('terminal.runScript', { root: app, name: 'start', owner: 't1' });
    cleanup.push(() => client.call('terminal.close', { id: run.id }).catch(() => undefined));
    // Starting while the script runs; once it has ended, stopped, with what it said.
    const states: string[] = [];
    let status = await client.call('device.status', { cwd: app, sessionId: run.id });
    const started = Date.now();
    while (Date.now() - started < 45_000) {
      status = await client.call('device.status', { cwd: app, sessionId: run.id });
      if (states.at(-1) !== status.state) states.push(status.state);
      if (status.state === 'stopped' && status.words.length > 0) break;
      await new Promise((done) => setTimeout(done, 300));
    }
    expect(states[0]).toBe('starting');
    expect(status.state, status.words.join(' | ')).toBe('stopped');
    expect(status.words.some((line) => line.startsWith('Error: Cannot find module'))).toBe(true);
  }, 60_000);

  it('knows a project that runs in its own build, and what its build said when it stopped', async () => {
    const client = await boot();
    const app = appFolder(await freePort(), {
      scripts: { start: 'expo start', android: 'expo run:android' },
    });
    writeFileSync(
      join(app, 'app.config.ts'),
      "export default { name: 'Shop', slug: 'shop', android: { package: 'com.example.shop' } };\n",
    );
    const ask = (sessionId: string | null, buildId: string | null) =>
      client.call('device.androidBuild', { cwd: app, sessionId, buildId, serial: null });
    // Nothing certain yet: an app Expo Go may run.
    const before = await ask(null, null);
    expect(before.reason).toBeNull();
    expect(before.build).toEqual({ kind: 'script', name: 'android', command: 'expo run:android' });

    // The server's terminal prints the app's own complaint, as Metro forwards it, then a long
    // stack that pushes it out of the recent lines: it is heard as it is printed.
    const said = "ERROR  Error: The package 'react-native-compressor' doesn't seem to be linked.";
    const server = await client.call('terminal.create', {
      cwd: app,
      command: `node -e "console.log(process.argv[1]); for (let i = 0; i < 120; i++) console.log('    at frame ' + i)" "${said}"`,
      owner: 't1',
    });
    cleanup.push(() => client.call('terminal.close', { id: server.id }).catch(() => undefined));
    let info = await ask(server.id, null);
    const started = Date.now();
    while (info.reason === null && Date.now() - started < 30_000) {
      await new Promise((done) => setTimeout(done, 300));
      info = await ask(server.id, null);
    }
    expect(info.reason).toBe('native-module');
    expect(info.package).toBe('com.example.shop');
    // Kept once seen: the line scrolls away, the project still needs its own build.
    expect((await ask(null, null)).reason).toBe('native-module');

    // A build that fails: building while its command runs, then the tool's words.
    const build = await client.call('terminal.create', {
      cwd: app,
      command:
        "node -e \"setTimeout(() => { console.log('FAILURE: Build failed with an exception.'); console.log('BUILD FAILED in 2s'); process.exit(1); }, 2500)\"",
      owner: 't1',
    });
    cleanup.push(() => client.call('terminal.close', { id: build.id }).catch(() => undefined));
    const seen: boolean[] = [];
    let last = await ask(server.id, build.id);
    const since = Date.now();
    while (Date.now() - since < 40_000) {
      last = await ask(server.id, build.id);
      if (seen.at(-1) !== last.building) seen.push(last.building);
      if (!last.building && last.words.length > 0) break;
      await new Promise((done) => setTimeout(done, 300));
    }
    expect(seen[0]).toBe(true);
    expect(last.building).toBe(false);
    expect(last.exitCode).toBe(1);
    expect(last.words).toEqual(['FAILURE: Build failed with an exception.', 'BUILD FAILED in 2s']);
  }, 90_000);

  it('remembers, per project, that the tab opened by itself or was closed', async () => {
    const client = await boot();
    expect(await client.call('device.seen', { project: 'p1' })).toBeNull();
    await client.call('device.markSeen', { project: 'p1', state: 'opened' });
    expect(await client.call('device.seen', { project: 'p1' })).toBe('opened');
    await client.call('device.markSeen', { project: 'p1', state: 'closed' });
    expect(await client.call('device.seen', { project: 'p1' })).toBe('closed');
    expect(await client.call('device.seen', { project: 'p2' })).toBeNull();
    expect(
      await failure(
        client.call('device.markSeen', { project: 'p1', state: 'forgotten' as 'closed' }),
      ),
    ).toBe('invalid_params');
  });

  it('tells only a page of the device what it runs on', async () => {
    const client = await boot();
    const spec = {
      model: 'pixel-10',
      orientation: 'portrait',
      appearance: 'light',
      scale: 1,
    } as const;
    expect(await failure(client.call('device.show', { tabId: 'nope', spec }))).toBe(
      'invalid_params',
    );
    expect(
      await failure(
        client.call('device.show', { tabId: 'nope', spec: { ...spec, model: 'unknown' } }),
      ),
    ).toBe('invalid_params');
  });
});
