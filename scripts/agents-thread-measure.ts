/**
 * What a long routine history costs an agent's room: an agent whose main
 * conversation holds `--runs` routine runs (each a trigger, a thought, four
 * browser steps, an answer and the turn's end; every 25th run tells the person
 * something), written straight into a throwaway data folder, then opened from
 * another agent's room three times. Prints the time from the press on its row
 * to its last answer on screen, the rows on the page, and the window's memory.
 *
 *   node scripts/agents-thread-measure.ts [--no-build] [--runs 500] [--app <build folder>] [--out file.json]
 *
 * `--app` measures another build (a folder with its package.json and out/), for a
 * before and after on the same machine. The demo tool only; nothing real starts.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import { buildApp, launchApp, processMemory, ROOT, removeDir } from './lib/app.ts';
import { machineLoad } from './lib/measure.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    runs: { type: 'string', default: '500' },
    app: { type: 'string' },
    out: { type: 'string' },
  },
});
const RUNS = Math.max(1, Number(values.runs));
const appDir = values.app === undefined ? undefined : resolve(values.app);
if (!values['no-build'] && appDir === undefined) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'thread-measure-'));
const dataDir = join(work, 'data');
const say = (text: string) => process.stdout.write(`${text}\n`);

const INSTRUCTION = [
  'Look at the open orders on the shop page in your browser (Orders, then Open).',
  'There are four: a desk lamp, two chairs, a bookshelf and a rug.',
  'For each one read the delivery date and the state shown on its page.',
  'Tell me with notify only when something changed: a date moved, an order shipped,',
  'one was cancelled or a refund appeared. Keep the message short, four lines at most,',
  'in plain words. When every order has arrived, tell me once and end this routine.',
].join(' ');

async function makeAgent(page: Page, name: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.waitFor();
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Role', { exact: true }).fill('Watches orders');
  await form.getByLabel('Instructions').fill(`You are ${name}. Be brief.`);
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(`.ag-head-name:text-is("${name}")`);
  await page.waitForSelector('.ag-room[data-busy]', { timeout: 15_000 }).catch(() => undefined);
  await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
}

/** The items of `runs` routine runs, five minutes apart, ending now. */
function seed(threadId: string, from: number): void {
  const db = new DatabaseSync(join(dataDir, 'complot.db'));
  let seq = from;
  const insert = db.prepare(
    'INSERT INTO sessions_items (thread_id, seq, id, turn_id, kind, data) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const put = (item: Record<string, unknown> & { id: string; turnId: string; kind: string }) => {
    seq += 1;
    const full = { ...item, seq };
    insert.run(threadId, seq, item.id, item.turnId, item.kind, JSON.stringify(full));
  };
  const now = Date.now();
  db.exec('BEGIN');
  for (let run = 0; run < RUNS; run++) {
    const at = now - (RUNS - run) * 5 * 60_000;
    const turnId = `seed-turn-${run}`;
    const id = (part: string) => `seed-${run}-${part}`;
    const tool = (part: string, name: string, input: unknown, start: number, ms: number) =>
      put({
        id: id(part),
        turnId,
        at: at + start,
        kind: 'tool',
        tool: {
          name: `complot-browser.${name}`,
          category: 'browser',
          title: name,
          status: 'done',
          detail: { type: 'generic', input: JSON.stringify(input), output: 'ok' },
          startedAt: at + start,
          endedAt: at + start + ms,
          parentItemId: null,
        },
      });
    put({
      id: id('user'),
      turnId,
      at,
      kind: 'user',
      text: INSTRUCTION,
      attachments: [],
      origin: { kind: 'routine', routineId: 'seed-routine', name: 'Order check' },
    });
    put({
      id: id('thought'),
      turnId,
      at: at + 200,
      kind: 'reasoning',
      text: '',
      streaming: false,
      durationMs: 1500,
    });
    tool('open', 'navigate', { url: 'https://shop.example.test/orders' }, 1800, 2100);
    tool('wait', 'wait', {}, 4000, 3200);
    tool('find', 'find', { query: 'Open orders' }, 7300, 900);
    tool('read', 'read', {}, 8300, 1300);
    const news = run % 25 === 24;
    if (news) {
      put({
        id: id('notify'),
        turnId,
        at: at + 9700,
        kind: 'tool',
        tool: {
          name: 'complot-person.notify',
          category: 'other',
          title: 'notify',
          status: 'done',
          detail: {
            type: 'generic',
            input: JSON.stringify({ text: `The chairs shipped (run ${run + 1}).` }),
            output: 'Notified.',
          },
          startedAt: at + 9700,
          endedAt: at + 9800,
          parentItemId: null,
        },
      });
    }
    put({
      id: id('text'),
      turnId,
      at: at + 10_000,
      kind: 'text',
      text:
        run === RUNS - 1
          ? 'Last check of the seed: nothing changed.'
          : news
            ? 'The chairs shipped; the rest is as before.'
            : `Check ${run + 1}: nothing changed. The four orders are as they were.`,
      streaming: false,
    });
    put({
      id: id('end'),
      turnId,
      at: at + 10_500,
      kind: 'turnEnd',
      summary: {
        status: 'completed',
        durationMs: 10_500,
        model: 'Demo',
        filesChanged: 0,
        added: 0,
        removed: 0,
        error: null,
      },
    });
  }
  db.exec('COMMIT');
  db.close();
}

interface Take {
  readonly ms: number;
  readonly rows: number;
  readonly windowPrivateMB: number;
  readonly windowWorkingMB: number;
  readonly scriptMB: number;
}

/** Opens the agent's room from the other room; the press to its last answer drawn. */
async function open(page: Page, name: string): Promise<{ ms: number; rows: number }> {
  return page.evaluate(async (who) => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('.ag-row'));
    const row = rows.find((element) => element.textContent?.includes(who));
    if (row === undefined) throw new Error(`no row for ${who}`);
    const start = performance.now();
    // The row is a frame around its button: the button is what selects the agent.
    (row.querySelector<HTMLElement>('.ag-row-hit') ?? row).click();
    // Polled on a timer as well as on frames, and given up after a minute: a frame never
    // comes for a window something covers.
    await new Promise<void>((done, fail) => {
      const look = () => {
        const room = document.querySelector('.ag-room .th-scroll');
        if (room?.textContent?.includes('Last check of the seed')) done();
        else if (performance.now() - start > 60_000)
          fail(new Error('the last answer never showed'));
        else setTimeout(look, 4);
      };
      look();
    });
    const ms = performance.now() - start;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return { ms, rows: document.querySelectorAll('.ag-room .th-item').length };
  }, name);
}

/** What closes the app started last, whatever happens. */
const closers: (() => Promise<unknown>)[] = [];

try {
  say(`Writing ${RUNS} routine runs into ${dataDir}`);
  {
    const { app, page } = await launchApp({
      dataDir,
      settings: { 'workspace.section': 'agents' },
      ...(appDir === undefined ? {} : { appDir }),
    });
    closers.push(() => app.close());
    await makeAgent(page, 'Other');
    await makeAgent(page, 'Watcher');
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
  {
    const db = new DatabaseSync(join(dataDir, 'complot.db'));
    const agent = db
      .prepare(`SELECT main_thread_id AS thread FROM agents_agents WHERE name = 'Watcher'`)
      .get() as { thread: string };
    const max = db
      .prepare('SELECT MAX(seq) AS seq FROM sessions_items WHERE thread_id = ?')
      .get(agent.thread) as { seq: number | null };
    db.close();
    seed(agent.thread, max.seq ?? 0);
  }
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'workspace.section': 'agents' },
    ...(appDir === undefined ? {} : { appDir }),
  });
  closers.push(() => app.close());
  await page.waitForSelector('.ag-row');
  // The window must really be on screen: a covered window draws nothing.
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.setAlwaysOnTop(true);
    win?.focus();
  });
  const takes: Take[] = [];
  const machine: number[] = [];
  for (let round = 0; round < 3; round++) {
    await page.locator('.ag-row', { hasText: 'Other' }).first().click();
    await page.waitForSelector('.ag-head-name:text-is("Other")');
    await page.waitForTimeout(1500);
    machine.push(await machineLoad(1500));
    const opened = await open(page, 'Watcher');
    await page.waitForTimeout(2000);
    const memory = await processMemory(app);
    const window = memory.filter((entry) => entry.type === 'Tab');
    const script = await page.evaluate(() => {
      const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      return heap === undefined ? 0 : heap.usedJSHeapSize / 1048576;
    });
    takes.push({
      ms: Math.round(opened.ms),
      rows: opened.rows,
      windowPrivateMB: Math.round(window.reduce((sum, entry) => sum + entry.privateMB, 0)),
      windowWorkingMB: Math.round(window.reduce((sum, entry) => sum + entry.workingSetMB, 0)),
      scriptMB: Math.round(script * 10) / 10,
    });
    say(
      `  open ${round + 1}: ${Math.round(opened.ms)} ms, ${opened.rows} rows on the page, window ${takes.at(-1)?.windowPrivateMB} MB private (${takes.at(-1)?.windowWorkingMB} MB working set), script ${takes.at(-1)?.scriptMB} MB · machine ${machine.at(-1)} %`,
    );
  }
  const sorted = [...takes].sort((a, b) => a.ms - b.ms);
  const median = sorted[1] ?? sorted[0];
  say(
    `Median open: ${median?.ms} ms · ${median?.rows} rows · window ${median?.windowPrivateMB} MB private · machine ${Math.min(...machine)}–${Math.max(...machine)} %`,
  );
  if (values.out !== undefined) {
    writeFileSync(
      resolve(values.out),
      JSON.stringify({ runs: RUNS, app: appDir ?? ROOT, takes, machine }, null, 2),
    );
  }
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
} catch (error) {
  process.exitCode = 1;
  say(`Failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  for (const close of closers) await close().catch(() => undefined);
  try {
    removeDir(work);
  } catch {
    say(`Left ${work} behind: it could not be removed yet`);
  }
}
