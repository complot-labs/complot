/**
 * The app's own updates, only when the build was given a feed
 * (`MAIN_VITE_UPDATE_FEED`; a release build takes it from `.env.package`):
 * checked a little after start and every few hours, downloaded in the
 * background and verified against the feed's SHA-512, then offered as Update
 * in the title bar. Without a feed nothing here runs, nothing is contacted,
 * and no update control exists.
 *
 * Until the feed has answered with a release once, there is nothing on screen
 * either: an address that says "not found" (a repository that is not public,
 * or has no release yet) is a line in the log, and is asked again at the next
 * start or a day later. The day it answers, the controls appear by themselves
 * and stay (`kept.ts`). From then on a check the app made by itself and could
 * not finish reading changes nothing on screen; one the person asked for says
 * why it failed.
 *
 * The installer runs only when the person asks, and when something is still
 * working the app asks first. It runs silently, per person, with no
 * elevation, and only after the host has stopped (its terminals and agents
 * ended): no file of the app is in use when the installer replaces it, and
 * the app's own last process is gone a moment later, before the installer
 * would close it. The installer starts the new version itself
 * (`--force-run`); one that could not be started brings this version back.
 *
 * Development builds may point at a local feed (`COMPLOT_TEST_UPDATE_FEED`,
 * loopback `http://` allowed) and, with `COMPLOT_TEST_UPDATE_DRY=1`, keep the
 * installer they would run on `globalThis.__complotUpdate` instead of running it.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { app, type BrowserWindow, dialog, net } from 'electron';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import type { Language } from '../../shared/i18n';
import type { RpcClient } from '../../shared/rpc/client';
import { isNewer, type UpdateState } from '../../shared/updates';
import type { Question } from '../ask';
import { type FeedRelease, feedUrl, installerUrl, parseFeed } from './feed';
import { readKept, writeKept } from './kept';
import { updateStrings } from './strings';

declare global {
  interface ImportMetaEnv {
    /** The update feed, given at build time. Absent: the build has no updates. */
    readonly MAIN_VITE_UPDATE_FEED?: string;
  }
  var __complotUpdate: { checks: number; installs: string[] } | undefined;
}

/** The first check waits for the app to settle. */
const FIRST_CHECK_MS = 30_000;
const EVERY_MS = 4 * 60 * 60_000;
/** After the feed said there is nothing at its address. */
const NOTHING_THERE_MS = 24 * 60 * 60_000;
const FETCH_TIMEOUT_MS = 30_000;
/** A download that receives nothing for this long is dropped, so it never hangs unseen. */
const STALL_MS = 60_000;
/** How long Windows may take to start the installer before it counts as not started. */
const LAUNCH_MS = 15_000;

/** Nothing of this computer's is sent along, and nothing of the answer is kept. */
const REQUEST = { cache: 'no-store', credentials: 'omit' } as const;

/** The address holds nothing: said by a repository that is private, or that has no such file. */
const nothingThere = (status: number): boolean => status === 404 || status === 410;

/** The request itself failed (no network, no such host, out of time), before any answer. */
const noConnection = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message.startsWith('net::') ||
    error.name === 'TimeoutError' ||
    error instanceof TypeError);

/** `null` when the file is not there or cannot be read. */
async function sha512Of(file: string): Promise<string | null> {
  const hash = createHash('sha512');
  try {
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest('base64');
  } catch {
    return null;
  }
}

export interface UpdaterOptions {
  readonly client: RpcClient<Contract>;
  readonly dataDir: string;
  readonly version: string;
  readonly packaged: boolean;
  readonly language: () => Language;
  readonly window: () => BrowserWindow | undefined;
  readonly log: Logger;
  /**
   * Ends the app the clean way (the quit flow, without its own question), running `then` once
   * the host has stopped and before the app exits.
   */
  readonly quit: (then: () => Promise<void>) => Promise<void>;
  /**
   * Asks in the window's own dialog. `undefined`: it could not, and the system's box asks.
   */
  readonly ask?: (question: Question) => Promise<boolean | undefined>;
  /** Other waits, for the tests. */
  readonly waits?: { readonly first: number; readonly every: number; readonly nothing: number };
}

export interface Updater {
  stop(): void;
}

export function startUpdater(options: UpdaterOptions): Updater | null {
  const { client, log } = options;
  const configured =
    (!options.packaged ? process.env.COMPLOT_TEST_UPDATE_FEED : undefined) ||
    import.meta.env.MAIN_VITE_UPDATE_FEED;
  const feed = feedUrl(configured, options.packaged);
  if (feed === null) {
    if (configured !== undefined && configured !== '' && configured !== 'none') {
      log.warn('the update feed is not usable');
    }
    return null;
  }
  const dry = !options.packaged && process.env.COMPLOT_TEST_UPDATE_DRY === '1';
  const record = dry ? { checks: 0, installs: [] as string[] } : null;
  if (record !== null) globalThis.__complotUpdate = record;
  const folder = join(options.dataDir, 'updates');
  const words = () => updateStrings[options.language()];

  const waits = options.waits ?? {
    first: FIRST_CHECK_MS,
    every: EVERY_MS,
    nothing: NOTHING_THERE_MS,
  };
  const kept = readKept(options.dataDir, feed.href);
  // `none`: this address never answered, so there is nothing to show or to press yet.
  let state: UpdateState =
    kept === null ? { kind: 'none' } : { kind: 'idle', checkedAt: kept.checkedAt };
  let installer: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const report = (next: UpdateState): void => {
    state = next;
    if (stopped) return;
    client.call('updates.report', state).catch(() => {
      // Sent again when the host is back.
    });
  };

  /** Installers of earlier downloads, and a part left by one that stopped. */
  const clear = (): void => {
    try {
      for (const name of readdirSync(folder)) rmSync(join(folder, name), { force: true });
    } catch {
      // No folder yet.
    }
  };

  const download = async (release: FeedRelease, checkedAt: number): Promise<void> => {
    mkdirSync(folder, { recursive: true });
    const target = join(folder, release.file);
    // Already here from an earlier run, and whole.
    if ((await sha512Of(target)) === release.sha512) {
      installer = target;
      report({ kind: 'ready', version: release.version });
      return;
    }
    clear();
    report({ kind: 'downloading', version: release.version, percent: 0 });
    // Nothing received for a minute (a connection that hangs, a host that stops answering):
    // dropped, said as a failure, and looked for again later.
    const abort = new AbortController();
    let stall: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      clearTimeout(stall);
      stall = setTimeout(() => abort.abort(new Error(words().stalled)), STALL_MS);
    };
    const aborted = new Promise<never>((_, reject) => {
      abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true });
    });
    aborted.catch(() => undefined);
    arm();
    const part = `${target}.part`;
    const hash = createHash('sha512');
    let received = 0;
    try {
      const response = await Promise.race([
        net.fetch(new URL(release.file, feed).href, { ...REQUEST, signal: abort.signal }),
        aborted,
      ]);
      if (nothingThere(response.status)) {
        // Named by the feed and not beside it: there is nothing to get by hand either.
        report({ kind: 'error', message: words().noFile, checkedAt, installer: null });
        log.warn('the release has no installer', { version: release.version, file: release.file });
        return;
      }
      if (!response.ok || response.body === null) {
        throw new Error(words().unreachable(String(response.status)));
      }
      const total = release.size ?? Number(response.headers.get('content-length') ?? 0);
      const file = await open(part, 'w');
      let shown = 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await Promise.race([reader.read(), aborted]);
          if (done) break;
          arm();
          if (stopped) throw new Error('stopped');
          hash.update(value);
          await file.write(value);
          received += value.byteLength;
          const percent = total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : null;
          if (percent !== null && percent !== shown) {
            shown = percent;
            report({ kind: 'downloading', version: release.version, percent });
          }
        }
      } catch (error) {
        reader.cancel().catch(() => undefined);
        throw error;
      } finally {
        await file.close();
      }
    } catch (error) {
      await rm(part, { force: true });
      throw error;
    } finally {
      clearTimeout(stall);
    }
    if (
      hash.digest('base64') !== release.sha512 ||
      (release.size !== null && received !== release.size)
    ) {
      await rm(part, { force: true });
      log.warn('the downloaded update did not match its checksum', { version: release.version });
      report({
        kind: 'error',
        message: words().badFile,
        checkedAt,
        installer: installerUrl(feed, release),
      });
      return;
    }
    await rename(part, target);
    installer = target;
    log.info('update ready', { version: release.version });
    report({ kind: 'ready', version: release.version });
  };

  /** One look at the feed; answers how long to leave it alone after it. */
  const check = async (asked: boolean): Promise<number> => {
    if (stopped || state.kind === 'checking' || state.kind === 'downloading') return waits.every;
    if (state.kind === 'ready' || state.kind === 'restarting') return waits.every;
    if (record !== null) record.checks++;
    const before = state;
    const checkedAt = Date.now();
    if (before.kind !== 'none') {
      report({ kind: 'checking', checkedAt: before.kind === 'idle' ? before.checkedAt : null });
    }
    // Once read, a failure can still say where the release's installer is, to be had by hand.
    let release: FeedRelease | null = null;
    try {
      const response = await net.fetch(new URL('latest.yml', feed).href, {
        ...REQUEST,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (nothingThere(response.status)) {
        log.info('no release at the update feed yet', { status: response.status });
        if (before.kind !== 'none') report(before);
        return waits.nothing;
      }
      if (!response.ok) throw new Error(words().unreachable(String(response.status)));
      release = parseFeed(await response.text());
      if (release === null) throw new Error(words().badFeed);
      const newer = isNewer(release.version, options.version);
      writeKept(options.dataDir, feed.href, { checkedAt: newer ? null : checkedAt });
      if (newer) {
        await download(release, checkedAt);
        return waits.every;
      }
      // Up to date: the installer that brought this version is not needed any more.
      clear();
      report({ kind: 'idle', checkedAt });
    } catch (error) {
      if (stopped) return waits.every;
      const message = error instanceof Error ? error.message : String(error);
      log.warn('update check failed', { message });
      if (release === null && (before.kind === 'none' || !asked)) {
        // Nobody asked and nothing is known to be waiting: the screen stays as it was.
        if (before.kind !== 'none') report(before);
        return waits.every;
      }
      report({
        kind: 'error',
        message: (noConnection(error) ? words().offline : message).slice(0, 300),
        checkedAt,
        installer: installerUrl(feed, release),
      });
    }
    return waits.every;
  };

  const schedule = (delay: number): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void check(false).then(schedule);
    }, delay);
    timer.unref();
  };

  const busy = async (): Promise<number> => {
    try {
      return (await client.call('system.busy', undefined, { timeoutMs: 1500 })).count;
    } catch {
      return 0;
    }
  };

  /** `true` when nothing is running, or the person said to restart anyway. */
  const mayRestart = async (): Promise<boolean> => {
    const count = await busy();
    if (count === 0) return true;
    const s = words();
    const asked = await options.ask?.({
      title: s.title,
      body: s.body(count),
      confirm: s.confirm,
      cancel: s.cancel,
    });
    if (asked !== undefined) return asked;
    const parent = options.window();
    const box = {
      type: 'question' as const,
      title: s.title,
      message: s.busy(count),
      detail: s.detail,
      buttons: [s.confirm, s.cancel],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const { response } =
      parent?.isVisible() === true
        ? await dialog.showMessageBox(parent, box)
        : await dialog.showMessageBox(box);
    return response === 0;
  };

  /**
   * Starts the installer, silent and detached, and waits until Windows has started it (or
   * refused to). `false`: it is not running.
   */
  const launch = (file: string): Promise<boolean> =>
    new Promise((resolve) => {
      let settled = false;
      const done = (started: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(late);
        resolve(started);
      };
      const late = setTimeout(() => {
        log.error('the installer did not start in time');
        done(false);
      }, LAUNCH_MS);
      try {
        const child = spawn(file, ['--updated', '/S', '--force-run'], {
          detached: true,
          stdio: 'ignore',
        });
        child.once('spawn', () => {
          child.unref();
          done(true);
        });
        child.once('error', (error) => {
          log.error('the installer did not start', { error });
          done(false);
        });
      } catch (error) {
        log.error('the installer did not start', { error });
        done(false);
      }
    });

  let installing = false;
  /** `asked`: the person said yes elsewhere (their phone); nobody may be at the computer to ask. */
  const install = async (asked = false): Promise<void> => {
    if (state.kind !== 'ready' || installer === null || installing) return;
    installing = true;
    const { version } = state;
    const file = installer;
    // The control in the title bar shows the restart at once, also while the question is open.
    report({ kind: 'restarting', version });
    try {
      if (!asked && !(await mayRestart())) {
        report({ kind: 'ready', version });
        return;
      }
      if (record !== null) {
        record.installs.push(file);
        log.info('update install recorded (dry run)');
        report({ kind: 'ready', version });
        return;
      }
      log.info('installing the update', { version });
      await options.quit(async () => {
        // The host is stopped: nothing of the app holds a file the installer replaces.
        if (await launch(file)) return;
        // Not started: this version opens again, and offers the update again.
        app.relaunch();
      });
    } finally {
      installing = false;
    }
  };

  const offs = [
    client.onStatus((status) => {
      if (status === 'connected') report(state);
    }),
    client.on('updates.checkRequested', () => void check(true)),
    client.on('updates.installRequested', (asked) => void install(asked?.from === 'phone')),
  ];
  if (client.status === 'connected') report(state);
  schedule(waits.first);

  return {
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      for (const off of offs) off();
    },
  };
}
