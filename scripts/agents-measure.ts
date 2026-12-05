/**
 * What the Agents section costs in the real, built app, on this machine, with
 * the demo tool: processor time (share of one core, from the app's own process
 * metrics) and memory, with the roster visible and five idle agents, with one
 * face animating (an agent that waits for an answer), with one agent at work,
 * and with the window hidden. The window must stay in front for the run.
 *
 *   node scripts/agents-measure.ts [--no-build] [--seconds 10] [--out file.json]
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    seconds: { type: 'string', default: '10' },
    out: { type: 'string' },
  },
});
const SECONDS = Math.max(3, Number(values.seconds));
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'agents-measure-'));
const say = (text: string) => process.stdout.write(`${text}\n`);

interface Reading {
  readonly at: number;
  readonly processes: readonly {
    readonly type: string;
    readonly name: string;
    readonly pid: number;
    readonly cpuSeconds: number;
    readonly workingSetMB: number;
  }[];
}

interface Row {
  readonly label: string;
  /** Share of one core, in percent, over the interval. */
  readonly cpu: {
    readonly renderer: number;
    readonly gpu: number;
    readonly host: number;
    readonly all: number;
  };
  /** Working set at the end of the interval, in MB. */
  readonly memory: { readonly renderer: number; readonly all: number };
}

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  settings: { 'appearance.theme': 'dark', 'workspace.section': 'agents' },
});
const rows: Row[] = [];
const round = (value: number): number => Math.round(value * 100) / 100;

async function read(): Promise<Reading> {
  const processes = await app.evaluate(({ app: electron }) =>
    electron.getAppMetrics().map((metric) => ({
      type: metric.type,
      name: metric.name ?? metric.serviceName ?? '',
      pid: metric.pid,
      cpuSeconds: metric.cpu.cumulativeCPUUsage ?? 0,
      workingSetMB: metric.memory.workingSetSize / 1024,
    })),
  );
  return { at: performance.now(), processes };
}

async function measure(label: string): Promise<Row> {
  const before = await read();
  await page.waitForTimeout(SECONDS * 1000);
  const after = await read();
  const seconds = (after.at - before.at) / 1000;
  const share = (pick: (entry: Reading['processes'][number]) => boolean): number => {
    let used = 0;
    for (const entry of after.processes) {
      if (!pick(entry)) continue;
      const start = before.processes.find((other) => other.pid === entry.pid);
      used += entry.cpuSeconds - (start?.cpuSeconds ?? entry.cpuSeconds);
    }
    return round((used / seconds) * 100);
  };
  const memory = (pick: (entry: Reading['processes'][number]) => boolean): number =>
    Math.round(after.processes.filter(pick).reduce((sum, entry) => sum + entry.workingSetMB, 0));
  const row: Row = {
    label,
    cpu: {
      renderer: share((entry) => entry.type === 'Tab'),
      gpu: share((entry) => entry.type === 'GPU'),
      host: share((entry) => entry.type === 'Utility' && entry.name.includes('Host')),
      all: share(() => true),
    },
    memory: { renderer: memory((entry) => entry.type === 'Tab'), all: memory(() => true) },
  };
  rows.push(row);
  say(
    `${label.padEnd(44)} cpu: page ${row.cpu.renderer} %, graphics ${row.cpu.gpu} %, host ${row.cpu.host} %, all ${row.cpu.all} % · memory: page ${row.memory.renderer} MB, all ${row.memory.all} MB`,
  );
  return row;
}

const room = '.ag-room';
const idle = (target: Page): Promise<unknown> =>
  target.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout: 90_000 });

async function create(name: string, color: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Role').fill('Measured');
  await form.getByLabel('What should it do?').fill('Be brief.');
  await form.getByRole('button', { name: color, exact: true }).click();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
  await idle(page);
}

/** Takes the caret out of the composer: a blinking caret repaints twice a second. */
async function blur(): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

async function send(text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
}

try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
    win?.focus();
  });
  await page.waitForSelector('.ag-starts[data-ready]');
  await page.waitForTimeout(3000);
  await measure('no agents: the first-run screen');
  // What the app costs at rest outside the section, to read the rest against.
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  await blur();
  await page.mouse.move(900, 500);
  await page.waitForTimeout(3000);
  await measure('the Code section at rest (baseline)');
  await page.getByRole('tab', { name: 'Agents', exact: true }).click();
  await page.waitForSelector('.ag-starts[data-ready]');

  const colors = ['Amber', 'Blue', 'Green', 'Pink', 'Violet'];
  for (const [index, color] of colors.entries()) await create(`Agent ${index + 1}`, color);
  // The pointer rests away from every face: a face under the pointer looks back.
  await page.mouse.move(900, 500);
  await page.waitForTimeout(4000);
  await measure('five idle agents, caret blinking in the composer');
  await blur();
  await page.waitForTimeout(1000);
  await measure('five idle agents, roster visible');

  // One face animating: an agent waits for an answer; another agent's room is shown.
  await send('I have a question for you.');
  await page.waitForSelector('.th-request');
  await page.locator('.ag-row').last().click();
  await blur();
  await page.mouse.move(900, 500);
  await page.waitForTimeout(2000);
  await measure('one face animating (an agent waits)');

  // One agent at work: the wave on its face, the activity line, text streaming.
  await send('Take it slow.');
  await blur();
  await measure('one agent at work (streaming)');
  await page.waitForSelector('.ag-row[data-state="working"]', {
    state: 'detached',
    timeout: 180_000,
  });
  await page.waitForTimeout(2000);
  await measure('after the turn: one face animating again');

  // The window hidden: nothing should draw.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
  await page.waitForTimeout(2000);
  await measure('window hidden, one agent waiting');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());

  if (values.out !== undefined) {
    const file = resolve(values.out);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ seconds: SECONDS, rows }, null, 1));
    say(`written ${file}`);
  }
} finally {
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  removeDir(work);
}
