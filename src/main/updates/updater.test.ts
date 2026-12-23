import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type StandInReleases,
  startStandInReleases,
} from '../../../scripts/lib/standin-releases.ts';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import type { RpcClient } from '../../shared/rpc/client';
import type { UpdateState } from '../../shared/updates';

/**
 * The updater against a stand-in of the repository's releases, redirects and
 * all: what it says on screen (the states it reports), what it keeps on disk
 * and when it asks again. The installer is bytes; it is recorded, never run.
 */
vi.mock('electron', () => ({
  app: { relaunch: () => undefined },
  dialog: {},
  net: { fetch: (url: string, init?: RequestInit) => fetch(url, init) },
}));

const { startUpdater } = await import('./index');

const VERSION = '1.2.0';
const NEWER = '1.3.0';
const FILE = `ComplotDesktop-Setup-${NEWER}.exe`;
const installer = Buffer.from('an installer '.repeat(9000));

let releases: StandInReleases;
let dataDir: string;
let stop: (() => void) | undefined;

beforeEach(async () => {
  releases = await startStandInReleases();
  dataDir = mkdtempSync(join(tmpdir(), 'complot-updater-'));
});

afterEach(async () => {
  stop?.();
  stop = undefined;
  vi.unstubAllEnvs();
  await releases.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

interface Run {
  /** Every state the window was told, in order. */
  readonly said: UpdateState[];
  readonly log: string[];
  /** The person's press on "Check now". */
  check(): void;
  install(asked?: { readonly at: number; readonly from?: 'phone' }): void;
}

function run(
  waits: { first?: number; every?: number; nothing?: number } = {},
  { busy = 0, ask }: { busy?: number; ask?: () => Promise<boolean> } = {},
): Run {
  vi.stubEnv('COMPLOT_TEST_UPDATE_FEED', `${releases.repository}/releases/latest/download/`);
  vi.stubEnv('COMPLOT_TEST_UPDATE_DRY', '1');
  const said: UpdateState[] = [];
  const log: string[] = [];
  const heard = new Map<string, (payload?: unknown) => void>();
  const client = {
    status: 'connected',
    onStatus: () => () => undefined,
    on: (name: string, act: (payload?: unknown) => void) => {
      heard.set(name, act);
      return () => heard.delete(name);
    },
    call: async (name: string, value: unknown) => {
      if (name === 'updates.report') said.push(value as UpdateState);
      return name === 'system.busy' ? { count: busy } : undefined;
    },
  } as unknown as RpcClient<Contract>;
  const line = (level: string) => (message: string) => void log.push(`${level} ${message}`);
  const updater = startUpdater({
    client,
    dataDir,
    version: VERSION,
    packaged: false,
    language: () => 'en',
    window: () => undefined,
    log: { info: line('info'), warn: line('warn'), error: line('error') } as unknown as Logger,
    quit: async () => undefined,
    ...(ask === undefined ? {} : { ask }),
    waits: { first: 5, every: 60_000, nothing: 60_000, ...waits },
  });
  if (updater === null) throw new Error('no updater');
  stop = () => updater.stop();
  return {
    said,
    log,
    check: () => heard.get('updates.checkRequested')?.(),
    install: (asked) => heard.get('updates.installRequested')?.(asked),
  };
}

const last = (run: Run): UpdateState | undefined => run.said.at(-1);
const until = (what: () => boolean) => vi.waitFor(() => expect(what()).toBe(true), 5000);
const quietFor = (ms: number) => new Promise((done) => setTimeout(done, ms));
const updatesFolder = (): string[] => {
  try {
    return readdirSync(join(dataDir, 'updates'));
  } catch {
    return [];
  }
};
const publish = (more: Partial<StandInReleases['release'] & object> = {}): void => {
  releases.release = { version: NEWER, file: FILE, installer, ...more };
};
/** A person whose app has already been told of a release by this address. */
const answeredBefore = (checkedAt: number | null = 1000): void =>
  writeFileSync(
    join(dataDir, 'update-feed.json'),
    JSON.stringify({ feed: `${releases.repository}/releases/latest/download/`, checkedAt }),
  );

describe('the updater', () => {
  it('is silent while the repository is private, and works by itself once it is public', async () => {
    releases.isPrivate = true;
    publish();
    const app = run({ nothing: 40 });
    await until(() => releases.asked.length >= 2);
    expect(app.said.every((state) => state.kind === 'none')).toBe(true);
    expect(app.log.every((line) => line === 'info no release at the update feed yet')).toBe(true);
    expect(updatesFolder()).toEqual([]);

    releases.isPrivate = false;
    await until(() => last(app)?.kind === 'ready');
    expect(last(app)).toEqual({ kind: 'ready', version: NEWER });
  });

  it('asks a silent address rarely, not every few hours', async () => {
    releases.isPrivate = true;
    run({ every: 10 });
    await until(() => releases.asked.length === 1);
    await quietFor(120);
    expect(releases.asked).toEqual([
      { path: '/someone/app/releases/latest/download/latest.yml', status: 404 },
    ]);
  });

  it('downloads a newer version through the redirects, and hands over its installer', async () => {
    publish();
    const app = run();
    await until(() => last(app)?.kind === 'ready');
    expect(readFileSync(join(dataDir, 'updates', FILE)).equals(installer)).toBe(true);
    // Each of the two files: the newest release, its tag, the storage.
    expect(releases.asked.map((one) => one.status)).toEqual([302, 302, 200, 302, 302, 200]);
    app.install();
    await until(() => globalThis.__complotUpdate?.installs.length === 1);
    expect(globalThis.__complotUpdate?.installs).toEqual([join(dataDir, 'updates', FILE)]);
  });

  it('asks at the computer when something runs, and not again when a phone was asked', async () => {
    publish();
    const ask = vi.fn(async () => false);
    const app = run({}, { busy: 2, ask });
    await until(() => last(app)?.kind === 'ready');
    app.install({ at: 1 });
    await until(() => ask.mock.calls.length === 1 && last(app)?.kind === 'ready');
    expect(globalThis.__complotUpdate?.installs).toEqual([]);
    app.install({ at: 2, from: 'phone' });
    await until(() => globalThis.__complotUpdate?.installs.length === 1);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('does not download again what is already here and whole', async () => {
    publish();
    const first = run();
    await until(() => last(first)?.kind === 'ready');
    stop?.();
    releases.asked.length = 0;
    const second = run();
    await until(() => last(second)?.kind === 'ready');
    expect(releases.asked.map((one) => one.status)).toEqual([302, 302, 200]);
  });

  it('refuses an installer with another checksum, and removes it', async () => {
    publish({ wrongSum: true });
    const app = run();
    await until(() => last(app)?.kind === 'error');
    expect(last(app)).toMatchObject({
      message: 'The downloaded update did not match its checksum and was removed',
      installer: `${releases.repository}/releases/latest/download/${FILE}`,
    });
    expect(updatesFolder()).toEqual([]);
    app.install();
    await quietFor(50);
    expect(globalThis.__complotUpdate?.installs).toEqual([]);
  });

  it('offers no installer by hand when the release does not carry it', async () => {
    publish({ withoutFile: true });
    const app = run();
    await until(() => last(app)?.kind === 'error');
    expect(last(app)).toMatchObject({
      message: 'The new version has no installer yet',
      installer: null,
    });
    expect(updatesFolder()).toEqual([]);
  });

  it('leaves an equal or an older version alone', async () => {
    for (const version of [VERSION, '1.1.9']) {
      publish({ version, file: `ComplotDesktop-Setup-${version}.exe` });
      const app = run();
      await until(() => last(app)?.kind === 'idle');
      expect((last(app) as { checkedAt: number }).checkedAt).toBeGreaterThan(0);
      expect(app.said.some((state) => state.kind === 'downloading')).toBe(false);
      expect(updatesFolder()).toEqual([]);
      stop?.();
    }
  });

  it('says nothing by itself without a network, and says why when asked', async () => {
    answeredBefore();
    releases.offline = true;
    const app = run();
    expect(last(app)).toEqual({ kind: 'idle', checkedAt: 1000 });
    await until(() => app.log.length === 1);
    expect(last(app)).toEqual({ kind: 'idle', checkedAt: 1000 });
    expect(app.log).toEqual(['warn update check failed']);
    app.check();
    await until(() => last(app)?.kind === 'error');
    expect(last(app)).toMatchObject({
      message: 'There is no connection to the update server',
      installer: null,
    });
  });

  it('stays as it was when an address that answered before stops answering', async () => {
    answeredBefore();
    releases.isPrivate = true;
    const app = run();
    await until(() => app.log.length === 1);
    app.check();
    await until(() => app.log.length === 2);
    expect(app.said.some((state) => state.kind === 'error')).toBe(false);
    expect(last(app)).toEqual({ kind: 'idle', checkedAt: 1000 });
  });
});
