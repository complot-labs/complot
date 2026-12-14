import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import { chooseDataDir } from './data-dir';

export const APP_ID = 'ai.complot.app';
export const PRODUCT_NAME = 'Complot';

/**
 * The data folder: `COMPLOT_DATA_DIR` when set, else `%APPDATA%\ComplotDesktop` when
 * packaged. A development start with no folder of its own is refused here, before anything
 * else exists, unless it asks for `%APPDATA%\ComplotDesktop-dev` on purpose (`data-dir.ts`).
 */
export function resolveDataDir(): string {
  const choice = chooseDataDir(process.env, app.isPackaged);
  if (choice.kind === 'refused') {
    process.stderr.write(`${choice.why}\n`);
    process.exit(1);
  }
  if (choice.kind === 'given') return resolve(choice.dir);
  return join(app.getPath('appData'), choice.name);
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
