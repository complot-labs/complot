import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, type ElectronApplication, type Page } from '@playwright/test';

/** Helpers to drive the real built app (out/) with Playwright. Used by the smoke test and `pnpm shot`. */

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const HOST_SERVICE_NAME = 'Complot Host';

export function buildApp(): void {
  const cli = join(ROOT, 'node_modules/electron-vite/bin/electron-vite.js');
  const result = spawnSync(process.execPath, [cli, 'build'], { cwd: ROOT, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('electron-vite build failed');
}

export function tempDataDir(): string {
  return mkdtempSync(join(tmpdir(), 'complot-test-'));
}

/** What a folder still held by a process that is leaving fails with on Windows. */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'EMFILE', 'ENFILE']);

/**
 * Removes a run's folder once the app has let go of it. An app told to leave
 * at once holds its files a moment longer on a busy machine (and `rmSync`'s own
 * retries do not wait for a held folder), so a held folder is tried again with
 * a growing pause, up to `waitMs`; one still held after that is a real failure
 * and throws.
 */
export function removeDir(dir: string, waitMs = 20_000): void {
  const end = Date.now() + waitMs;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let delay = 100; ; delay = Math.min(delay * 2, 1000)) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!HELD.has(code) || Date.now() + delay > end) throw error;
      Atomics.wait(pause, 0, 0, delay);
    }
  }
}

export interface LaunchOptions {
  readonly dataDir: string;
  /** Initial settings, validated by the host (`COMPLOT_TEST_SETTINGS`). */
  readonly settings?: Readonly<Record<string, unknown>>;
  /** Extra environment, e.g. `COMPLOT_TEST_BUSY`. */
  readonly env?: Readonly<Record<string, string>>;
  /** Another build of the app (a folder with its package.json and out/), to compare against. */
  readonly appDir?: string;
  /** Chromium switches before the app's folder, e.g. `--force-device-scale-factor=1.5`. */
  readonly switches?: readonly string[];
}

export interface RunningApp {
  readonly app: ElectronApplication;
  readonly page: Page;
}

/**
 * Two runs share one screen, so one run's window is often covered by the other's. Chromium
 * stops drawing a covered window, and everything that follows a frame stands still with it:
 * the thread does not keep its place, a card does not make room, a sampled animation has no
 * frames. A step then fails for where its window happened to be. These keep a covered window
 * drawing; hiding to the tray and minimizing are untouched.
 */
const STAY_DRAWN = [
  '--disable-features=CalculateNativeWinOcclusion',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
] as const;

/** Launches the built app against an isolated data folder and waits until it is shown and connected. */
export async function launchApp(options: LaunchOptions): Promise<RunningApp> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL' && key !== 'ELECTRON_RUN_AS_NODE') {
      env[key] = value;
    }
  }
  env.COMPLOT_DATA_DIR = options.dataDir;
  // Scripted runs use the scripted tool unless the caller asks for real ones.
  env.COMPLOT_PROVIDERS ??= 'demo';
  env.COMPLOT_DEMO_DRIVER ??= '1';
  // Desktop notifications, the badge and the flash are kept for the run to read, not shown;
  // a run that means to raise one passes `COMPLOT_TEST_NOTIFY: 'show'`.
  env.COMPLOT_TEST_NOTIFY ??= 'record';
  // The first-run welcome would cover the app; a run about it passes `'onboarding.done': false`.
  env.COMPLOT_TEST_SETTINGS = JSON.stringify({ 'onboarding.done': true, ...options.settings });
  Object.assign(env, options.env);
  // `COMPLOT_APP_DIR` points every script at another build (a folder with its package.json and
  // out/): pictures of an earlier build can be taken while this one is being rebuilt.
  const dir = options.appDir ?? process.env.COMPLOT_APP_DIR ?? ROOT;
  const app = await _electron.launch({
    args: [...STAY_DRAWN, ...(options.switches ?? []), dir],
    cwd: dir,
    env,
    timeout: 60_000,
  });
  // The end of a run is never a question: one that failed with something still at work would
  // raise "Quit anyway?" on the person's screen and wait there, its own error never said.
  const close = app.close.bind(app);
  app.close = async () => {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBox = (async () => ({
          response: 0,
          checkboxChecked: false,
        })) as typeof dialog.showMessageBox;
      })
      .catch(() => undefined);
    await close();
  };
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('html[data-host="connected"][data-window="visible"]', {
      timeout: 30_000,
    });
    // A run kept behind the person's own windows is never the active one: its page still counts
    // as focused, as it would for whoever works in it.
    if (process.env.COMPLOT_LOW !== undefined) {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      // It shows off the screen and is put in its place a moment later: sized before that, its
      // page comes out wider than the window.
      for (let waited = 0; waited < 30_000; waited += 250) {
        if (await app.evaluate(() => (globalThis as { __low?: boolean }).__low === true)) break;
        await new Promise((done) => setTimeout(done, 250));
      }
    }
    return { app, page };
  } catch (error) {
    // A start that never got there is closed, so the caller can clear its data folder.
    await app.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Hides the window to the tray, or shows it again. A run kept behind the person's windows shows
 * it without activating it.
 */
export async function showWindow(app: ElectronApplication, shown: boolean): Promise<void> {
  await app.evaluate(({ BrowserWindow }, show) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!show) win?.hide();
    else if (process.env.COMPLOT_LOW !== undefined) win?.showInactive();
    else win?.show();
  }, shown);
}

export async function windowVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false,
  );
}

export interface ProcessMemory {
  readonly type: string;
  readonly name: string;
  readonly pid: number;
  /** Working set, in MB: what Windows keeps in memory for it now, trimmed when memory is short. */
  readonly workingSetMB: number;
  /** Private memory, in MB: what the process itself holds, whatever Windows trims. */
  readonly privateMB: number;
}

export async function processMemory(app: ElectronApplication): Promise<ProcessMemory[]> {
  return app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      type: metric.type,
      name: metric.name ?? metric.serviceName ?? '',
      pid: metric.pid,
      workingSetMB: Math.round((metric.memory.workingSetSize / 1024) * 10) / 10,
      privateMB: Math.round(((metric.memory.privateBytes ?? 0) / 1024) * 10) / 10,
    })),
  );
}

export async function hostPid(app: ElectronApplication): Promise<number | undefined> {
  const metrics = await processMemory(app);
  return metrics.find((m) => m.type === 'Utility' && m.name === HOST_SERVICE_NAME)?.pid;
}

/**
 * Waits until a process is gone (at most `ms`), so what follows (a restart, deleting its
 * folders) never cuts off something it is still writing. A host's pid comes from `hostPid`,
 * taken before the app is closed.
 */
export async function untilGone(pid: number | undefined, ms = 30_000): Promise<void> {
  for (let waited = 0; pid !== undefined && waited < ms; waited += 250) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
}
