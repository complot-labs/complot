/**
 * What the Agents section costs in the real, built app, on this machine, with
 * the demo tool: processor time (share of one core, from the app's own process
 * metrics) and memory. First the agents' characters alone, on the bench of the
 * development page (nothing, five at rest, one at work, one in its browser,
 * one thinking, one waiting, thirty at work with the window hidden), each
 * with what their one scheduler did in a second; then the section itself, with
 * the roster visible and five idle agents, with an agent that waits for an
 * answer, with one agent at work, and with the window hidden. The window must
 * stay in front for the run.
 *
 *   node scripts/agents-measure.ts [--no-build] [--seconds 10] [--out file.json]
 *                                  [--only bench,section]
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
    only: { type: 'string', default: 'bench,section' },
  },
});
const SECONDS = Math.max(3, Number(values.seconds));
const PARTS = new Set(values.only.split(','));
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
  /** The window stayed in front for the whole interval (always true for a hidden window). */
  readonly inFront: boolean;
  /** Share of one core, in percent, over the interval. */
  readonly cpu: {
    readonly renderer: number;
    readonly gpu: number;
    readonly host: number;
    readonly all: number;
  };
  /** Working set at the end of the interval, in MB. */
  readonly memory: { readonly renderer: number; readonly all: number };
  /** What the characters' one scheduler did meanwhile: the times it woke (a picture each) and its steps. */
  scheduler?: { readonly wakes: number; readonly steps: number };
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

/**
 * Brings the window to the front and starts counting the times it leaves it. Characters stand
 * still while another window is in front, so a measurement taken then says nothing.
 */
async function front(): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.moveTop();
    win?.focus();
  });
  await page.evaluate(() => {
    const scope = window as unknown as { measureBlurs?: number; measureWired?: boolean };
    scope.measureBlurs = 0;
    if (scope.measureWired === true) return;
    scope.measureWired = true;
    window.addEventListener('blur', () => {
      scope.measureBlurs = (scope.measureBlurs ?? 0) + 1;
    });
  });
  await page.waitForTimeout(300);
}

const stayedInFront = (): Promise<boolean> =>
  page.evaluate(
    () =>
      document.hasFocus() &&
      ((window as unknown as { measureBlurs?: number }).measureBlurs ?? 0) === 0,
  );

/** One interval. `hidden`: the window is meant to be out of sight, so nothing keeps it in front. */
async function measure(
  label: string,
  length = SECONDS,
  hidden = false,
  starting?: () => Promise<void>,
): Promise<Row> {
  let before = await read();
  let after = before;
  let inFront = true;
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (!hidden) await front();
    await starting?.();
    before = await read();
    await page.waitForTimeout(length * 1000);
    after = await read();
    inFront = hidden || (await stayedInFront());
    if (inFront) break;
    say(
      `    another window came in front during "${label}": ${attempt < 4 ? 'again' : 'kept as it is'}`,
    );
  }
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
    inFront,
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

/** Ends the run early: only the bench was asked for. */
class Finished extends Error {}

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

  if (PARTS.has('bench')) {
    // The characters alone: one load at a time on the bench of the development page.
    await page.evaluate("window.location.hash = '#/dev/motif'");
    await page.waitForSelector('.motif-dev');
    await page.click('[data-tab="bench"]');
    /** The scheduler's totals so far, read without drawing anything. */
    const counted = async (): Promise<{ wakes: number; steps: number }> => {
      const text = await page.evaluate(() => {
        const button = document.querySelector<HTMLElement>('[data-action="count"]');
        button?.click();
        return button?.dataset.count ?? '0 0';
      });
      const [wakes = 0, steps = 0] = text.split(' ').map(Number);
      return { wakes, steps };
    };
    const bench = async (entry: string, label: string, times = 1): Promise<Row> => {
      await page.click(`[data-bench="${entry}"]`);
      // The pointer rests away from every character: one under it looks back.
      await page.mouse.move(900, 700);
      await page.waitForTimeout(2500);
      // Counted over the last attempt only: a repeated interval starts its count again.
      let before = await counted();
      const row = await measure(label, SECONDS * times, false, async () => {
        before = await counted();
      });
      const after = await counted();
      row.scheduler = { wakes: after.wakes - before.wakes, steps: after.steps - before.steps };
      say(
        `    the scheduler woke ${row.scheduler.wakes} times in ${SECONDS * times} s (a picture each) for ${row.scheduler.steps} steps`,
      );
      return row;
    };
    // What a character can cost is drawing: the page and the graphics process. The baseline
    // moves from minute to minute (the first one after a launch is the least quiet), so it is
    // taken on both sides of the roster at rest, and the quieter of the two is the one compared
    // with: the larger cost. The two with a target run longer, to count pictures that are
    // seconds apart.
    const drawing = (row: Row): number => row.cpu.renderer + row.cpu.gpu;
    const first = await bench('empty', 'bench: nothing (the baseline)', 3);
    const rest = await bench('five-idle', 'bench: five characters at rest', 6);
    const again = await bench('empty', 'bench: nothing (the baseline again)', 3);
    const empty = drawing(again) < drawing(first) ? again : first;
    const over = (row: Row): string =>
      `page and graphics: ${round(drawing(row) - drawing(empty))} % over the quieter baseline`;
    say(`    five characters at rest: ${over(rest)}`);
    say(`    ${over(await bench('one-working', 'bench: one character at work', 3))}`);
    for (const [entry, label] of [
      // For scale: what one picture costs, and what the app's own loops cost.
      ['tick', 'bench: one square that changes ten times a second'],
      ['indicator', 'bench: the working indicator alone'],
      ['shimmer', 'bench: one shimmering label'],
      ['one-browsing', 'bench: one character in its browser'],
      ['one-thinking', 'bench: one character thinking'],
      ['one-waiting', 'bench: one character waiting'],
      ['thirty-idle', 'bench: thirty characters at rest'],
      ['thirty-working', 'bench: thirty characters at work'],
    ] as const) {
      say(`    ${over(await bench(entry, label))}`);
    }
    // The window hidden: the scheduler has no timer and nothing draws.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
    await page.waitForTimeout(2000);
    await measure('bench: thirty at work, window hidden', SECONDS, true);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.show();
      win?.focus();
    });
    await page.click('[data-bench="empty"]');
    await page.evaluate("window.location.hash = '#/'");
    await page.waitForSelector('.ag-starts[data-ready]');
    await page.waitForTimeout(2000);
  }
  if (!PARTS.has('section')) throw new Finished();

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
  // The pointer rests away from every character: one under the pointer looks back.
  await page.mouse.move(900, 500);
  await page.waitForTimeout(4000);
  await measure('five idle agents, caret blinking in the composer');
  await blur();
  await page.waitForTimeout(1000);
  await measure('five idle agents, roster visible');

  // One character waiting: an agent waits for an answer; another agent's room is shown.
  await send('I have a question for you.');
  await page.waitForSelector('.th-request');
  await page.locator('.ag-row').last().click();
  await blur();
  await page.mouse.move(900, 500);
  await page.waitForTimeout(2000);
  await measure('one agent waits for an answer');

  // One agent at work: its character, the activity line, text streaming.
  await send('Take it slow.');
  await blur();
  await measure('one agent at work (streaming)');
  await page.waitForSelector('.ag-row[data-state="working"]', {
    state: 'detached',
    timeout: 180_000,
  });
  await page.waitForTimeout(2000);
  await measure('after the turn: one agent waits again');

  // The window hidden: nothing should draw.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
  await page.waitForTimeout(2000);
  await measure('window hidden, one agent waiting', SECONDS, true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
} catch (error) {
  if (!(error instanceof Finished)) throw error;
} finally {
  // Whatever was measured is written, also when the run stopped half way.
  if (values.out !== undefined && rows.length > 0) {
    const file = resolve(values.out);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ seconds: SECONDS, rows }, null, 1));
    say(`written ${file}`);
  }
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  removeDir(work);
}
