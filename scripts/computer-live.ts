/**
 * The live pass of the agent's computer with one installed coding tool, in the
 * real built app: an agent opens two stand-in pages this script serves on
 * 127.0.0.1 (the second one slow), and while it works the person opens its
 * computer large, shows the conversation beside the page and sends a message
 * from there. Tiny prompts; throwaway data under this checkout's `.tmp/`.
 *
 *   node scripts/computer-live.ts --provider opencode --steps look
 *   node scripts/computer-live.ts --provider opencode --model "<part of its name>" --steps watch
 *
 * `look` lists the tool's models and sends nothing. `watch` spends about three
 * turns (the new agent's greeting, the task, the message sent while it works).
 * Every turn is a line in `.tmp/live-ledger.jsonl`. Spends the tool's own
 * quota: run it by hand.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    steps: { type: 'string', default: 'look' },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    /** The most turns the data folder may hold. */
    budget: { type: 'string', default: '6' },
  },
});
const provider = values.provider ?? '';
if (!/^[a-z]+$/.test(provider)) {
  process.stderr.write('Give --provider <id>\n');
  process.exit(2);
}
const steps = values.steps.split(',').map((step) => step.trim());
const budget = Number.parseInt(values.budget, 10);
const say = (text: string): void => void process.stdout.write(`${text}\n`);
let failed = false;
const check = (what: string, ok: boolean): void => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

const dataDir = join(ROOT, '.tmp', `computer-live-${provider}`);
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', 'computer', provider));
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
mkdirSync(shots, { recursive: true });

/** Turns the app recorded in the data folder. */
function turnsRecorded(): number {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return 0;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return (db.prepare('SELECT count(*) AS n FROM sessions_turns').get() as { n: number }).n;
  } catch {
    return 0;
  } finally {
    db?.close();
  }
}

// Two stand-in pages; the second answers slowly, so the agent is still at work when the
// person opens its computer large.
const PAGES: Record<string, { title: string; delay: number }> = {
  '/tide.html': { title: 'Harbor Tide Table', delay: 0 },
  '/ferry.html': { title: 'Island Ferry Times', delay: 9000 },
};
const server = createServer((request, response) => {
  const page = PAGES[new URL(request.url ?? '/', 'http://127.0.0.1').pathname];
  if (page === undefined) {
    response.writeHead(404).end();
    return;
  }
  setTimeout(() => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${page.title}</title></head><body style="font:16px system-ui;margin:32px"><h1>${page.title}</h1><p>Stand-in page for a test.</p></body></html>`,
    );
  }, page.delay);
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

if (!values['no-build']) buildApp();

let app!: ElectronApplication;
let page!: Page;
const room = '.ag-room';
const stage = '.ag-cs';

async function start(): Promise<void> {
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'workspace.section': 'agents', 'workspace.computerChat': false },
    env: {
      COMPLOT_PROVIDERS: provider,
      COMPLOT_DEMO_DRIVER: '0',
      // The agent works in a folder under this checkout: it must not take the checkout's own
      // notes for agents as its instructions.
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
    },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
  });
  // The section reopens what was on screen last, a moment after it is drawn.
  await page
    .locator('.ag-row[data-agent], [data-meet], [data-action="new-agent"]')
    .first()
    .waitFor({ timeout: 60_000 })
    .catch(() => undefined);
  await page.waitForTimeout(4000);
}

/** The window as the screen shows it: the page large is a native view. */
async function shot(name: string): Promise<void> {
  await page.waitForTimeout(800);
  const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return null;
    const [w = 0, h = 0] = win.getContentSize();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: w, height: h },
    });
    const source = sources.find((entry) => entry.id === win.getMediaSourceId());
    return source === undefined || source.thumbnail.isEmpty()
      ? null
      : source.thumbnail.toPNG().toString('base64');
  });
  const file = join(shots, `${name}.png`);
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`  shot ${file}`);
}

/** One line in the ledger for every turn the step spent. */
function record(step: string, prompt: string, why: string, turns: number, extra: object): void {
  const total = turnsRecorded();
  for (let turn = 1; turn <= Math.max(1, turns); turn++) {
    appendFileSync(
      ledger,
      `${JSON.stringify({
        at: new Date().toISOString(),
        section: 'agents',
        lane: 'ag-computer',
        tool: provider,
        model: values.model ?? null,
        effort: null,
        step,
        turn: `${turn} of ${turns}`,
        prompt,
        why,
        turns: turns === 0 ? 0 : 1,
        total,
        ...extra,
      })}\n`,
    );
  }
}

async function idle(timeout = 300_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function look(): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  await control.click();
  const list = page.getByRole('listbox');
  await list.getByRole('option').first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
  const models = await list.getByRole('option').allTextContents();
  say(`models: ${models.map((text) => text.trim()).join(' | ')}`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

async function watch(): Promise<void> {
  if (values.model === undefined) throw new Error('Give --model. Nothing was sent.');
  if (turnsRecorded() + 3 > budget) throw new Error(`The budget of ${budget} turns would pass.`);
  // The agent, on the model asked for.
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel('Name').fill('Scout');
  await form.getByLabel('Role').fill('Looks things up');
  await form.getByLabel('Instructions').fill('Be brief.');
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  await control.click();
  const list = page.getByRole('listbox');
  await list.getByRole('option').first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
  const wanted = values.model.toLowerCase();
  const option = list
    .getByRole('option')
    .filter({ hasText: new RegExp(wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') })
    .first();
  if ((await option.count()) === 0) throw new Error(`No model matches "${values.model}".`);
  await option.click();
  await list.waitFor({ state: 'hidden' });
  say(`chosen: ${(await control.getAttribute('aria-label')) ?? ''}`);
  let before = turnsRecorded();
  await form.locator('[data-action="create"]').click();
  await page.locator('.ag-head-name', { hasText: 'Scout' }).first().waitFor({ timeout: 30_000 });
  await idle();
  record('greeting', '(the new agent greets)', 'the agent is made', turnsRecorded() - before, {});

  // The task: two pages, the second slow.
  const task = `Use your browser: open ${origin}/tide.html, then open ${origin}/ferry.html in a new tab. Then reply with both page titles.`;
  before = turnsRecorded();
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(task);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 });
  const browser = page.locator('[data-control="browser"]');
  if ((await browser.getAttribute('aria-pressed')) !== 'true') await browser.click();
  await page.locator('.ag-card').waitFor({ timeout: 120_000 });
  // While it works: its computer large, the conversation beside the page, a message from there.
  await page.locator('.ag-card').click();
  await page.locator(stage).waitFor();
  const working = (await page.locator(`${room}[data-busy]`).count()) > 0;
  check('the agent is still at work when its computer opens large', working);
  await shot('01-large-hidden');
  await page.locator(`${stage} [data-action="toggle-chat"]`).click();
  await page.locator(`${stage} .ag-cs-chat`).waitFor();
  await shot('02-large-column');
  const message = 'Also say how many tabs you have open.';
  await page.locator(`${stage} .ag-cs-chat .composer-editor`).click();
  await page.keyboard.insertText(message);
  await page.keyboard.press('Enter');
  const sentWhileWorking = (await page.locator(`${room}[data-busy]`).count()) > 0;
  check('the message was sent while it worked', sentWhileWorking);
  await page.waitForTimeout(1500);
  await shot('03-sent-while-working');
  await idle();
  // A message queued during the turn runs after it.
  await page.waitForTimeout(3000);
  await idle();
  await shot('04-done');
  const tabs = await page.locator(`${stage} .ag-cs-tab`).allTextContents();
  say(`  its pages: ${tabs.map((text) => text.trim()).join(' | ')}`);
  check(
    'both stand-in pages are open',
    tabs.some((text) => text.includes('Harbor Tide')) &&
      tabs.some((text) => text.includes('Island Ferry')),
  );
  const said = (await page.locator(`${stage} .ag-cs-chat .ab-agent .ab-bubble`).allInnerTexts())
    .join(' ')
    .replace(/\s+/g, ' ');
  say(`  it said: ${said.slice(-400)}`);
  check('the reply names both titles', /Harbor Tide/i.test(said) && /Island Ferry/i.test(said));
  const turns = turnsRecorded() - before;
  record(
    'watch',
    `${task} / ${message}`,
    'two pages, watched large with the column, a message sent while it works',
    turns,
    {
      working,
      sentWhileWorking,
      pages: tabs.length,
    },
  );
  await page.locator(`${stage} [data-action="back-to-chat"]`).click();
}

await start();
try {
  for (const step of steps) {
    say(`-- ${step}`);
    if (step === 'look') await look();
    else if (step === 'watch') await watch();
    else throw new Error(`unknown step ${step}`);
  }
} catch (error) {
  failed = true;
  say(`FAIL ${(error as Error).message}`);
  await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined);
} finally {
  say(`turns recorded in ${dataDir}: ${turnsRecorded()}`);
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
  server.close();
  if (existsSync(ledger))
    say(`ledger: ${ledger} (${readFileSync(ledger, 'utf8').split('\n').length - 1} lines)`);
}
process.exit(failed ? 1 : 0);
