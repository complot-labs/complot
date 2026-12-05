import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';

/** The processes a process started, by kind (read-only): what a stuck app is still holding. */
function childrenOf(pid: number): string {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object { $_.Name + ' ' + $_.CommandLine }`,
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    const kinds = out
      .split('\n')
      .filter((row) => row.trim() !== '')
      .map((row) => {
        const type = /--type=([a-z-]+)/.exec(row)?.[1] ?? row.trim().split(' ')[0] ?? 'other';
        const sub = /--utility-sub-type=([a-z_.]+)/i.exec(row)?.[1];
        return sub === undefined ? type : `${type}:${sub}`;
      });
    return kinds.length === 0 ? 'nothing' : kinds.join(', ');
  } catch {
    return 'unknown';
  }
}

/**
 * Quits an app a script launched on `#/dev/dock`.
 *
 * The app asks before it quits while a command runs in a shell, and in a
 * scripted run nobody is there to answer: the shells of the run are ended
 * first, through the terminal domain (the dev page's "End shells"). If the
 * app still has not left after a while, the one process this script started
 * (its own PID, never a name) is ended, so no instance outlives the script.
 */
export async function quitDockApp(
  app: ElectronApplication,
  page: Page,
  dataDir?: string,
): Promise<void> {
  try {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'End shells' }).click({ timeout: 5000 });
    await page.getByTestId('shells').getByText('0 left').waitFor({ timeout: 15_000 });
  } catch (error) {
    process.stderr.write(`could not end the shells: ${String(error).split('\n')[0]}\n`);
  }
  const pid = app.process().pid;
  let left = false;
  const closing = app
    .close()
    .catch(() => undefined)
    .then(() => {
      left = true;
    });
  await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 25_000))]);
  if (left || pid === undefined) return;
  process.stderr.write(`the app did not quit; ending the process this script started (${pid})\n`);
  process.stderr.write(`still running under it: ${childrenOf(pid)}\n`);
  if (dataDir !== undefined) {
    // Why it stayed: the last lines the app wrote.
    for (const name of ['main.log', 'host.log']) {
      try {
        const text = readFileSync(join(dataDir, 'logs', name), 'utf8')
          .trim()
          .split('\n');
        process.stderr.write(`${name}:\n${text.slice(-6).join('\n')}\n`);
      } catch {
        // no log to show
      }
    }
  }
  try {
    process.kill(pid);
  } catch {
    // it left in the meantime
  }
  await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 10_000))]);
}
