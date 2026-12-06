/**
 * The app's own updates, only when the build was given a feed
 * (`MAIN_VITE_UPDATE_FEED`): checked a little after start and every few
 * hours, downloaded in the background and verified against the feed's
 * SHA-512, then offered as "Restart to update". Without a feed nothing here
 * runs, nothing is contacted, and Settings › About says updates are not set up.
 *
 * The installer runs only when the person asks, and when something is still
 * working the app asks first. Development builds may point at a local feed
 * (`COMPLOT_TEST_UPDATE_FEED`, loopback `http://` allowed) and, with
 * `COMPLOT_TEST_UPDATE_DRY=1`, keep the installer they would run on
 * `globalThis.__complotUpdate` instead of running it.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type BrowserWindow, dialog, net } from 'electron';
import type { Logger } from '../../node/log';
import type { Contract } from '../../shared/contract';
import type { Language } from '../../shared/i18n';
import type { RpcClient } from '../../shared/rpc/client';
import { isNewer, type UpdateState } from '../../shared/updates';
import type { Question } from '../ask';
import { type FeedRelease, feedUrl, installerUrl, parseFeed } from './feed';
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
const FETCH_TIMEOUT_MS = 30_000;

export interface UpdaterOptions {
  readonly client: RpcClient<Contract>;
  readonly dataDir: string;
  readonly version: string;
  readonly packaged: boolean;
  readonly language: () => Language;
  readonly window: () => BrowserWindow | undefined;
  readonly log: Logger;
  /** Ends the app the clean way (the quit flow, without its own question). */
  readonly quit: () => Promise<void>;
  /**
   * Asks in the window's own dialog. `undefined`: it could not, and the system's box asks.
   */
  readonly ask?: (question: Question) => Promise<boolean | undefined>;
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
    if (configured !== undefined && configured !== '') log.warn('the update feed is not usable');
    return null;
  }
  const dry = !options.packaged && process.env.COMPLOT_TEST_UPDATE_DRY === '1';
  const record = dry ? { checks: 0, installs: [] as string[] } : null;
  if (record !== null) globalThis.__complotUpdate = record;
  const folder = join(options.dataDir, 'updates');
  const words = () => updateStrings[options.language()];

  let state: UpdateState = { kind: 'idle', checkedAt: null };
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

  const download = async (release: FeedRelease, checkedAt: number): Promise<void> => {
    mkdirSync(folder, { recursive: true });
    const target = join(folder, release.file);
    // Already here from an earlier run, and whole.
    try {
      const existing = await readFile(target);
      if (createHash('sha512').update(existing).digest('base64') === release.sha512) {
        installer = target;
        report({ kind: 'ready', version: release.version });
        return;
      }
    } catch {
      // Not downloaded yet.
    }
    for (const name of readdirSync(folder)) rmSync(join(folder, name), { force: true });
    report({ kind: 'downloading', version: release.version, percent: 0 });
    const response = await net.fetch(new URL(release.file, feed).href, { cache: 'no-store' });
    if (!response.ok || response.body === null) {
      throw new Error(words().unreachable(String(response.status)));
    }
    const total = release.size ?? Number(response.headers.get('content-length') ?? 0);
    const part = `${target}.part`;
    const file = await open(part, 'w');
    const hash = createHash('sha512');
    let received = 0;
    let shown = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (stopped) {
          await reader.cancel();
          throw new Error('stopped');
        }
        hash.update(value);
        await file.write(value);
        received += value.byteLength;
        const percent = total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : null;
        if (percent !== null && percent !== shown) {
          shown = percent;
          report({ kind: 'downloading', version: release.version, percent });
        }
      }
    } finally {
      await file.close();
    }
    if (
      hash.digest('base64') !== release.sha512 ||
      (release.size !== null && received !== release.size)
    ) {
      await rm(part, { force: true });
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

  const check = async (): Promise<void> => {
    if (stopped || state.kind === 'checking' || state.kind === 'downloading') return;
    if (state.kind === 'ready') return;
    if (record !== null) record.checks++;
    const checkedAt = Date.now();
    report({ kind: 'checking', checkedAt: state.kind === 'idle' ? state.checkedAt : null });
    // Once read, a failure can still say where the release's installer is, to be had by hand.
    let release: FeedRelease | null = null;
    try {
      const response = await net.fetch(new URL('latest.yml', feed).href, {
        cache: 'no-store',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(words().unreachable(String(response.status)));
      release = parseFeed(await response.text());
      if (release === null) {
        report({ kind: 'error', message: words().badFeed, checkedAt, installer: null });
        return;
      }
      if (!isNewer(release.version, options.version)) {
        report({ kind: 'idle', checkedAt });
        return;
      }
      await download(release, checkedAt);
    } catch (error) {
      if (stopped) return;
      const message = error instanceof Error ? error.message : String(error);
      log.warn('update check failed', { message });
      report({
        kind: 'error',
        message: message.slice(0, 300),
        checkedAt,
        installer: installerUrl(feed, release),
      });
    }
  };

  const schedule = (delay: number): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void check().finally(() => schedule(EVERY_MS));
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

  const install = async (): Promise<void> => {
    if (state.kind !== 'ready' || installer === null) return;
    const count = await busy();
    if (count > 0) {
      const s = words();
      const asked = await options.ask?.({
        title: s.title,
        body: s.body(count),
        confirm: s.confirm,
        cancel: s.cancel,
      });
      if (asked === false) return;
      if (asked === undefined) {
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
        if (response !== 0) return;
      }
    }
    if (record !== null) {
      record.installs.push(installer);
      log.info('update install recorded (dry run)');
      return;
    }
    log.info('installing the update', { version: state.version });
    const child = spawn(installer, ['--updated', '/S', '--force-run'], {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', (error) => log.error('the installer did not start', { error }));
    child.unref();
    await options.quit();
  };

  const offs = [
    client.onStatus((status) => {
      if (status === 'connected') report(state);
    }),
    client.on('updates.checkRequested', () => void check()),
    client.on('updates.installRequested', () => void install()),
  ];
  if (client.status === 'connected') report(state);
  schedule(FIRST_CHECK_MS);

  return {
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      for (const off of offs) off();
    },
  };
}
