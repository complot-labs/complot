/**
 * The Schedule's cost, measured in the real built app with fifty routines across three agents:
 * how long opening it takes (the first time, which loads its code, and then again), how long the
 * host takes to answer the week, and the processor and memory it uses while it is open and idle,
 * beside the same minute with the agent's room on screen instead. The machine's load is printed
 * beside every number. Throwaway data in `.tmp/`.
 *
 *   node scripts/schedule-measure.ts [--no-build] [--seconds 30]
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { type CpuRow, cpuOver, formatCpu, machineLoad } from './lib/measure.ts';
import { fifty, seedRoutines } from './lib/schedule-seed.ts';

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    'no-build': { type: 'boolean', default: false },
    seconds: { type: 'string', default: '30' },
  },
});
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const seconds = Number(values.seconds);
const work = mkdtempSync(join(ROOT, '.tmp', 'schedule-measure-'));
const dataDir = join(work, 'data');
const settings = { 'workspace.section': 'agents', 'general.language': 'en' };
const AGENTS = ['Scout', 'Ledger', 'Courier'];

async function create(page: Page, name: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Role', { exact: true }).fill('Measures');
  await form.getByLabel('Instructions').fill('Be brief.');
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector('.ag-room[data-busy]', { timeout: 15_000 }).catch(() => undefined);
  await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
}

/**
 * From the click on the entry to the screen drawn with its rows (`rows`), and to the frame
 * that adds the ruler and Before (`full`), in ms (measured in the page).
 */
function openTimes(page: Page): Promise<{ rows: number; full: number }> {
  return page.evaluate(
    () =>
      new Promise<{ rows: number; full: number }>((done) => {
        const start = performance.now();
        let rows = -1;
        const ready = (): void => {
          const shown = document.querySelectorAll('.sc-screen[data-ready] .sc-row').length > 0;
          if (rows < 0 && shown) {
            // The frame that shows it.
            requestAnimationFrame(() => {
              rows = performance.now() - start;
            });
          }
          if (shown && document.querySelector('.sc-screen .sc-part[data-part="before"]') !== null) {
            requestAnimationFrame(() =>
              done({
                rows: rows < 0 ? performance.now() - start : rows,
                full: performance.now() - start,
              }),
            );
            return;
          }
          requestAnimationFrame(ready);
        };
        document.querySelector<HTMLElement>('[data-action="open-schedule"]')?.click();
        ready();
      }),
  );
}

/** How many runs have started, read-only from the app's database: a run inside an idle window is not idle. */
function runsStarted(): number {
  const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
  try {
    const row = db
      .prepare('SELECT COUNT(*) AS n FROM agents_runs WHERE started_at IS NOT NULL')
      .get() as {
      n: number;
    };
    return row.n;
  } finally {
    db.close();
  }
}

/** The app at rest for the window; measured again (up to three times) when a routine ran inside it. */
async function atRest(app: ElectronApplication, page: Page, label: string): Promise<CpuRow> {
  for (let attempt = 1; ; attempt += 1) {
    const before = runsStarted();
    const row = await cpuOver(app, seconds * 1000);
    const ran = runsStarted() - before;
    if (ran === 0 || attempt === 3) {
      say(formatCpu(`${label}, idle ${seconds} s${ran === 0 ? '' : ` (${ran} runs inside)`}`, row));
      return row;
    }
    say(`  ${label}: a routine ran inside the window; measured again`);
    await page.waitForTimeout(5000);
  }
}

const median = (list: readonly number[]): number => {
  const sorted = [...list].sort((a, b) => a - b);
  return Math.round((sorted[Math.floor(sorted.length / 2)] ?? 0) * 10) / 10;
};

try {
  {
    const { app, page } = await launchApp({ dataDir, settings });
    try {
      for (const name of AGENTS) await create(page, name);
    } finally {
      await app.close();
    }
  }
  say(`${seedRoutines(dataDir, fifty(AGENTS))} routines written`);

  const { app, page } = await launchApp({ dataDir, settings });
  try {
    await page.locator('.ag-row').first().click();
    await page.waitForSelector('[data-action="open-schedule"]');
    await page.waitForTimeout(3000);

    // What the sidebar already read is drawn at once; the screen reads the week again behind it.
    const load = await machineLoad(2000);
    const first = await openTimes(page);
    const routines = await page.locator('.sc-row').count();
    say(
      `open, first time (loads its code): rows ${Math.round(first.rows)} ms, ruler and Before ${Math.round(first.full)} ms · ${routines} rows · machine ${load} %`,
    );
    const again: { rows: number; full: number }[] = [];
    for (let round = 0; round < 10; round += 1) {
      await page.keyboard.press('Control+Shift+S');
      await page.waitForSelector('.sc-screen', { state: 'hidden' });
      await page.waitForTimeout(200);
      again.push(await openTimes(page));
    }
    const loadAgain = await machineLoad(2000);
    const rowsAgain = again.map((time) => time.rows);
    const fullAgain = again.map((time) => time.full);
    say(
      `open again, median of 10: rows ${median(rowsAgain)} ms (min ${Math.round(Math.min(...rowsAgain))}, max ${Math.round(Math.max(...rowsAgain))}), ruler and Before ${median(fullAgain)} ms (max ${Math.round(Math.max(...fullAgain))}) · machine ${loadAgain} %`,
    );

    // Opened and left alone, then the room in its place, the same length of time.
    await page.waitForTimeout(2000);
    await atRest(app, page, 'schedule open');
    await page.keyboard.press('Control+Shift+S');
    await page.waitForSelector('.sc-screen', { state: 'hidden' });
    await page.waitForTimeout(2000);
    await atRest(app, page, 'room instead');
  } finally {
    await app.close();
  }
} finally {
  removeDir(work);
}
