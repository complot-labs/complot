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

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

export interface LaunchOptions {
  readonly dataDir: string;
  /** Initial settings, validated by the host (`COMPLOT_TEST_SETTINGS`). */
  readonly settings?: Readonly<Record<string, unknown>>;
  /** Extra environment, e.g. `COMPLOT_TEST_BUSY`. */
  readonly env?: Readonly<Record<string, string>>;
  /** Another build of the app (a folder with its package.json and out/), to compare against. */
  readonly appDir?: string;
}

export interface RunningApp {
  readonly app: ElectronApplication;
  readonly page: Page;
}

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
  const dir = options.appDir ?? ROOT;
  const app = await _electron.launch({ args: [dir], cwd: dir, env, timeout: 60_000 });
  const page = await app.firstWindow();
  await page.waitForSelector('html[data-host="connected"][data-window="visible"]', {
    timeout: 30_000,
  });
  return { app, page };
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
