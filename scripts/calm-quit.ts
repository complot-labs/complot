/**
 * How long quitting takes, and whether anything the app started outlives it.
 *
 * The built app, the scripted tool, a throwaway project and data folder in
 * `.tmp/`. Before quitting, the app is given real work: a thread that works
 * (it holds for ten minutes), a shell in the side panel's terminal and a
 * local page in its browser. Then Quit is chosen the way the tray does it;
 * the "agents are working" question is answered yes; the clock runs until
 * the app's main process has exited, and then until every process of its
 * tree (read by PID and creation time before the quit) is gone.
 *
 *   node scripts/calm-quit.ts [--no-build] [--rounds 2] [--idle] [--out file.json] [--app <folder>]
 *
 * `--idle` quits an app that was only opened (nothing started), for comparison.
 * Only processes of this app's own tree are ever looked at; nothing is ended
 * by name. A process left over is reported with its name and PID, and ended
 * by PID only when it belongs to the tree read before the quit.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { makeDockProject } from './lib/dock-project.ts';
import {
  machineLoad,
  type OsProcess,
  processTable,
  round,
  stillRunning,
  treeOf,
} from './lib/measure.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    rounds: { type: 'string', default: '2' },
    idle: { type: 'boolean', default: false },
    out: { type: 'string' },
    app: { type: 'string' },
  },
});
/** Another build to time (a folder with its own package.json and out/), e.g. the base's. */
const APP = values.app === undefined ? undefined : resolve(values.app);
const ROUNDS = Math.max(1, Number(values.rounds) || 2);
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

if (!values['no-build'] && APP === undefined) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });

interface Round {
  readonly work: string;
  /** From Quit to the main process's exit, ms. */
  readonly mainExitMs: number;
  /** From Quit until no process of the tree was left, ms (read by polling the table). */
  readonly allGoneMs: number | null;
  readonly processesBefore: number;
  readonly leftOver: readonly string[];
  readonly machine: number;
  /** What the logs say happened, ms after the first line of the quit. */
  readonly timeline: readonly string[];
}

/** The lines of the quit from both logs, as ms after its first line. */
function timeline(dataDir: string, since: number): string[] {
  const lines: { at: number; text: string }[] = [];
  for (const name of ['main.log', 'host.log']) {
    let text = '';
    try {
      text = readFileSync(join(dataDir, 'logs', name), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      try {
        const entry = JSON.parse(line) as {
          time?: string;
          t?: string;
          msg?: string;
          message?: string;
          scope?: string;
          fields?: Record<string, unknown>;
        };
        const when = Date.parse(entry.time ?? entry.t ?? '');
        if (!Number.isFinite(when) || when < since - 50) continue;
        // The fields that say which step and how long (never anything else from a line).
        const detail = ['domain', 'provider', 'ms']
          .filter((key) => entry.fields?.[key] !== undefined)
          .map((key) => `${key} ${String(entry.fields?.[key])}`)
          .join(', ');
        lines.push({
          at: when,
          text: `${name.replace('.log', '')} ${entry.scope ?? ''} ${entry.msg ?? entry.message ?? ''}${detail === '' ? '' : ` (${detail})`}`.trim(),
        });
      } catch {
        // not a line of ours
      }
    }
  }
  lines.sort((a, b) => a.at - b.at);
  return lines.map((line) => `+${line.at - since} ms ${line.text}`);
}

async function oneRound(index: number): Promise<Round> {
  const work = mkdtempSync(join(ROOT, '.tmp', 'calm-quit-'));
  const project = makeDockProject(join(work, 'project'), join(work, 'home'));
  const site = values.idle ? null : await serveTestSite();
  const dataDir = join(work, 'data');
  const { app, page } = await launchApp({
    dataDir,
    appDir: APP,
    settings: { 'appearance.theme': 'dark' },
    env: { GIT_CONFIG_GLOBAL: join(work, 'home', 'gitconfig') },
  });
  const mainPid = app.process().pid;
  if (mainPid === undefined) throw new Error('no main process');
  let label = 'nothing started';
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setSize(1440, 900);
      win?.center();
      win?.focus();
    });
    if (site !== null) {
      // The side panel's terminal and browser, through the panel's development page.
      await page.evaluate("window.location.hash = '#/dev/dock'");
      await page.getByLabel('Folder').fill(project);
      await page.getByRole('button', { name: 'Use', exact: true }).click();
      await page.getByText('Thread A ·').waitFor();
      await page.getByRole('button', { name: 'Open terminal' }).click();
      await page.locator('.dock-body .xterm').waitFor({ timeout: 30_000 });
      await page.getByLabel('Page request').fill(`${site.origin}/table.html`);
      await page.getByRole('button', { name: 'Open page' }).click();
      await page.locator('.dock-tab[data-kind="browser"]').first().waitFor({ timeout: 30_000 });
      // A thread that works: the Code section, the project, a turn that holds.
      await app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = (async () => ({
          canceled: false,
          filePaths: [folder],
        })) as typeof dialog.showOpenDialog;
      }, project);
      await page.evaluate("window.location.hash = '#/'");
      await page.locator('.code-side').waitFor();
      await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
      await page.locator('[data-project]').first().waitFor();
      await page.keyboard.press('Control+n');
      await page.locator('.code-main [role="textbox"]').click();
      await page.keyboard.type('Look at the pictures and hold');
      await page.keyboard.press('Enter');
      await page.locator('.code-main .motif-ind').first().waitFor({ timeout: 30_000 });
      label = 'a thread working, a shell, a page';
    }
    await page.waitForTimeout(3000);
    // The question "agents are working" is answered yes, as a person would.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    });
    const before = treeOf(await processTable(), mainPid);
    const machine = await machineLoad(2000);
    // What the main process goes through on its way out, written as it happens (it is gone after).
    const events = join(work, 'quit-events.log');
    await app.evaluate(({ app: electronApp, BrowserWindow, webContents }, file) => {
      const fs = process.getBuiltinModule('node:fs');
      const start = Date.now();
      const note = (what: string): void =>
        fs.appendFileSync(file, `${Date.now() - start} ${what}\n`);
      for (const name of ['before-quit', 'will-quit', 'quit'] as const) {
        electronApp.on(name as 'quit', () => note(`app ${name}`));
      }
      for (const win of BrowserWindow.getAllWindows()) {
        win.on('close', () => note(`window ${win.id} close`));
        win.on('closed', () => note(`window ${win.id} closed`));
      }
      for (const contents of webContents.getAllWebContents()) {
        const kind = contents.getType();
        contents.once('destroyed', () => note(`page ${contents.id} (${kind}) destroyed`));
      }
      process.once('exit', () => note('main process exit'));
      note('quit asked');
    }, events);

    const exited = new Promise<number>((done) => {
      app.process().once('exit', () => done(performance.now()));
    });
    const startedAt = performance.now();
    const wallStart = Date.now();
    // Quit, the way the tray's menu does it.
    void app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => undefined);
    const exitAt = await Promise.race([
      exited,
      new Promise<number>((done) => setTimeout(() => done(Number.NaN), 60_000)),
    ]);
    const mainExitMs = Math.round(exitAt - startedAt);

    let left: OsProcess[] = before;
    let allGoneMs: number | null = null;
    for (let look = 0; look < 15; look++) {
      left = stillRunning(await processTable(), before);
      if (left.length === 0) {
        allGoneMs = Math.round(performance.now() - startedAt);
        break;
      }
    }
    const leftOver = left.map((process) => `${process.name} (${process.pid})`);
    let mainEvents: string[] = [];
    try {
      mainEvents = readFileSync(events, 'utf8')
        .trim()
        .split('\n')
        .map((line) => `+${line.replace(' ', ' ms main: ')}`);
    } catch {
      // nothing was written
    }
    // Nothing of this app may outlive the script: what is left of its own tree is ended by PID.
    for (const process of left) {
      try {
        globalThis.process.kill(process.pid);
      } catch {
        // gone in the meantime
      }
    }
    const round: Round = {
      work: label,
      mainExitMs,
      allGoneMs,
      processesBefore: before.length,
      leftOver,
      machine,
      timeline: [...timeline(dataDir, wallStart), ...mainEvents],
    };
    say(
      `round ${index + 1} (${label}): main exited after ${mainExitMs} ms; every process gone after ${allGoneMs ?? 'more than the wait'} ms; ${before.length} processes before; left over: ${leftOver.length === 0 ? 'none' : leftOver.join(', ')}; machine ${machine} %`,
    );
    for (const line of round.timeline) say(`    ${line}`);
    return round;
  } finally {
    await app.close().catch(() => undefined);
    await site?.close();
    removeDir(work);
  }
}

const rounds: Round[] = [];
for (let index = 0; index < ROUNDS; index++) rounds.push(await oneRound(index));
const exits = rounds.map((entry) => entry.mainExitMs).sort((a, b) => a - b);
say(
  `main exit, median of ${rounds.length}: ${round(exits[Math.floor(exits.length / 2)] ?? 0, 0)} ms`,
);
if (values.out !== undefined) {
  const file = resolve(values.out);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ rounds }, null, 1)}\n`);
  say(`written ${file}`);
}
