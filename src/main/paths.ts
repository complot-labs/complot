import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app } from 'electron';

export const APP_ID = 'ai.complot.app';
export const PRODUCT_NAME = 'Complot';

/**
 * The data folder: `%APPDATA%\ComplotDesktop` when packaged,
 * `%APPDATA%\ComplotDesktop-dev` otherwise, or `COMPLOT_DATA_DIR` when set.
 */
export function resolveDataDir(): string {
  const override = process.env.COMPLOT_DATA_DIR;
  if (override !== undefined && override !== '') return resolve(override);
  return join(app.getPath('appData'), app.isPackaged ? 'ComplotDesktop' : 'ComplotDesktop-dev');
}

/**
 * Points every Electron and Chromium path into the data folder. Must run
 * before `ready`, before anything reads `userData` (the single-instance lock
 * included), so nothing is ever written to a default location.
 */
export function configurePaths(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
  app.setPath('userData', dataDir);
  app.setPath('sessionData', join(dataDir, 'session'));
  app.setPath('crashDumps', join(dataDir, 'crashes'));
  app.setAppLogsPath(join(dataDir, 'logs'));
}
