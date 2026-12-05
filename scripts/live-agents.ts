/**
 * The live check of the Agents section with one installed coding tool, in the
 * real built app, step by step on one data folder so a step can run again
 * after a fix without spending the ones before it. The page the agent opens is
 * served from a throwaway folder under the OS temp folder, on 127.0.0.1.
 *
 *   node scripts/live-agents.ts --provider <id> --steps look
 *   node scripts/live-agents.ts --provider <id> --model "<part of its name>" [--effort <value>]
 *                               --steps hello,remember,browser,routine
 *   node scripts/live-agents.ts --provider demo --steps hello,remember,browser,routine
 *
 * Each step is one turn: `hello` (the agent is made and greets), `remember`
 * (the memory tool), `browser` (its browser opens a local page and reads the
 * title; the person takes it over and hands it back), `routine` (a routine
 * run now, with its notification). Every turn is added to
 * `.tmp/live-ledger.jsonl`. Spends the tool's own quota: run it by hand.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    steps: { type: 'string', default: 'look' },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const provider = values.provider ?? '';
if (!/^[a-z]+$/.test(provider)) {
  process.stderr.write('Give --provider <id>\n');
  process.exit(2);
}
const dry = provider === 'demo';
const steps = values.steps.split(',').map((step) => step.trim());
/** Nothing that looks like an address reaches the output. */
const masked = (text: string): string => text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);
let failed = false;
const check = (what: string, ok: boolean): void => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

const dataDir = join(ROOT, '.tmp', `live-agents-${provider}`);
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', 'agents', provider));
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
mkdirSync(shots, { recursive: true });

// The page the agent is asked about, from a folder of its own.
const siteDir = join(tmpdir(), 'complot-live', 'site');
mkdirSync(siteDir, { recursive: true });
const TITLE = 'Harbor Lantern Notes';
const pageFile = join(siteDir, 'index.html');
writeFileSync(
  pageFile,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${TITLE}</title></head><body><h1>Tide table</h1><p>High water at 06:40.</p></body></html>`,
);
const server = createServer((request, response) => {
  if (request.url !== '/' && request.url !== '/index.html') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(readFileSync(pageFile));
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const siteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

if (!values['no-build']) buildApp();

let app!: ElectronApplication;
let page!: Page;
const room = '.ag-room';
const row = () => page.locator('.ag-row').first();

async function start(): Promise<void> {
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark', 'workspace.section': 'agents' },
    env: { COMPLOT_PROVIDERS: provider, COMPLOT_DEMO_DRIVER: dry ? '1' : '0' },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
  });
}

const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, `${name}.png`) });
  say(`  shot ${name}.png`);
};

function record(step: string, prompt: string, why: string, extra: Record<string, unknown>): void {
  if (dry) return;
  appendFileSync(
    ledger,
    `${masked(
      JSON.stringify({
        at: new Date().toISOString(),
        section: 'agents',
        tool: provider,
        model: values.model ?? null,
        effort: values.effort ?? null,
        step,
        prompt,
        why,
        ...extra,
      }),
    )}\n`,
  );
}

const bubbles = (): Promise<string[]> => page.locator('.ab-agent .ab-bubble').allInnerTexts();

/**
 * Waits for the turn to end. Requests are answered with the narrowest choice that lets
 * the call run when `allow` is set, and stop the step otherwise. Samples the roster row.
 */
async function settle(allow: boolean): Promise<{ states: string[]; requests: string[] }> {
  const states = new Set<string>();
  const requests: string[] = [];
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    const state = await row().getAttribute('data-state');
    if (state !== null) states.add(state);
    const card = page.locator(`${room} .th-request`).last();
    const buttons = card.locator('.th-request-actions button:enabled');
    if ((await buttons.count()) > 0 && (await buttons.first().isVisible())) {
      const text = ((await card.textContent()) ?? '').replace(/\s+/g, ' ').trim();
      const choices = (await buttons.allTextContents()).map((label) => label.trim());
      requests.push(`${text} [${choices.join(' | ')}]`);
      say(`  the agent asks: ${text} [${choices.join(' | ')}]`);
      await shot(`${current}-request`);
      if (!allow) throw new Error('stopped at a request (by design)');
      const wide = /(always|session|all|don.t ask|every)/i;
      const pick =
        choices.find(
          (choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice) && !wide.test(choice),
        ) ?? choices.find((choice) => /^(allow|yes|approve|accept|run)\b/i.test(choice));
      if (pick === undefined) throw new Error('no choice that allows the call');
      await buttons.filter({ hasText: pick }).first().click();
      await page.waitForTimeout(800);
      continue;
    }
    if ((await page.locator(`${room}[data-busy]`).count()) === 0) break;
    await page.waitForTimeout(300);
  }
  const state = await row().getAttribute('data-state');
  if (state !== null) states.add(state);
  return { states: [...states], requests };
}

async function send(text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function details(section: string): Promise<void> {
  if ((await page.locator(`[data-section="${section}"]`).count()) === 0) {
    await page.locator('[data-control="details"]').click();
  }
  await page
    .locator(`[data-section="${section}"]`)
    .evaluate((element) => element.scrollIntoView({ block: 'start' }));
}

let current = '';

async function look(): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  await control.click();
  const list = page.getByRole('listbox');
  await list.getByRole('option').first().waitFor({ timeout: 120_000 });
  const models = await list.getByRole('option').allTextContents();
  say(`models: ${models.map((text) => text.trim()).join(' | ')}`);
  const levels = page.getByRole('radiogroup').getByRole('radio');
  const offered = await levels.evaluateAll((items) =>
    items.map((item) => item.getAttribute('data-value') ?? ''),
  );
  say(`efforts: ${offered.join(' | ') || 'none'}`);
  await shot('00-models');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

async function hello(): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  if (values.model !== undefined) {
    const list = page.getByRole('listbox');
    await control.click();
    const options = await list.getByRole('option').evaluateAll((items) =>
      items.map((item) => ({
        id: item.getAttribute('data-option') ?? '',
        label: (item.textContent ?? '').trim(),
        off: item.hasAttribute('data-disabled'),
      })),
    );
    const wanted = values.model.toLowerCase();
    const pick = options.find(
      (option) => !option.off && `${option.label} ${option.id}`.toLowerCase().includes(wanted),
    );
    if (pick === undefined)
      throw new Error(`No model matches "${values.model}". Nothing was sent.`);
    await list.locator(`[data-option="${pick.id}"]`).click();
    await list.waitFor({ state: 'hidden' });
    if (values.effort !== undefined) {
      await control.click();
      await page
        .getByRole('radiogroup')
        .locator(`[data-value="${values.effort}"]`)
        .click({ timeout: 5000 });
      if (await list.isVisible()) await page.keyboard.press('Escape');
    }
  }
  await form.getByLabel('Name').fill('Pilot');
  await form.getByLabel('Role').fill('Harbor pilot');
  await form
    .getByLabel('What should it do?')
    .fill('You are a calm harbor pilot. Answer in one short sentence.');
  say(`chosen: ${(await control.getAttribute('aria-label')) ?? ''}`);
  await shot('01-create');
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector(room);
  const outcome = await settle(false);
  const said = await bubbles();
  say(`hello: ${JSON.stringify(said)} · states seen: ${outcome.states.join(', ')}`);
  record('hello', '(the agent’s first turn)', 'made and greets in its character', {
    answer: said.join(' / ').slice(0, 200),
    states: outcome.states,
  });
  check('it greeted', said.length > 0);
  check('the roster showed it working', outcome.states.includes('working'));
  await shot('01-hello');
}

async function remember(): Promise<void> {
  const prompt = 'Remember that my favorite number is 7.';
  await send(dry ? 'call complot-memory.remember {"text":"My favorite number is 7."}' : prompt);
  const outcome = await settle(true);
  const said = await bubbles();
  record('remember', prompt, 'memory tool; the fact shows; undo', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
  });
  const undo = page.locator('[data-action="undo-remember"]');
  check('the conversation offers to undo the memory', (await undo.count()) > 0);
  await details('memory');
  const facts = page.locator('[data-section="memory"] .ag-fact');
  const text = (await facts.allInnerTexts()).join(' / ');
  say(`memory: ${text}`);
  check('the memory holds 7', /\b7\b/.test(text));
  await shot('02-remembered');
  if ((await undo.count()) > 0) {
    await undo.first().click();
    await page.waitForTimeout(1000);
    check('undo forgets it', (await facts.count()) === 0);
    await shot('02-undone');
  }
}

async function browser(): Promise<void> {
  const prompt = `Open ${siteUrl} and tell me its title.`;
  await page.locator('[data-control="computer"]').click();
  await send(dry ? `call complot-browser.navigate {"url":"${siteUrl}"}` : prompt);
  const outcome = await settle(true);
  const said = await bubbles();
  record('browser', prompt, 'its browser, the computer tab, the title', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
    requests: outcome.requests,
  });
  check('the answer names the title', dry || (said.at(-1) ?? '').includes(TITLE));
  const title = ((await page.locator('.ag-page-title').textContent()) ?? '').trim();
  check('the computer tab shows the page', title === TITLE);
  await shot('03-browser');
  await page.locator('[data-action="take-over"]').first().click();
  await page.locator('.ag-computer[data-held]').waitFor({ timeout: 15_000 });
  await shot('03-taken-over');
  await page.locator('[data-action="hand-back"]').click();
  await page.locator('.ag-computer[data-held]').waitFor({ state: 'detached', timeout: 15_000 });
  check('taken over and handed back', true);
}

async function routine(): Promise<void> {
  const prompt = 'Say the time.';
  await details('routines');
  await page.locator('[data-action="new-routine"]').click();
  const form = page.locator('.ag-routine-form');
  await form.locator('input').first().fill('Clock');
  await form.locator('textarea').fill(prompt);
  await form.locator('[data-action="save-routine"]').click();
  const item = page.locator('.ag-routine');
  await item.first().waitFor();
  // Routines speak "in app" unless the person chose otherwise: the person looks at the
  // Code section while it runs, so its end is one line in the window.
  await item.first().getByRole('button', { name: 'More for Clock' }).click();
  await page.getByRole('menuitem', { name: 'Run now' }).click();
  await page.keyboard.press('Control+1');
  const line = page.locator('.ui-toast', { hasText: 'Clock' });
  const arrived = await line
    .first()
    .waitFor({ timeout: 240_000 })
    .then(() => true)
    .catch(() => false);
  const text = arrived ? ((await line.first().textContent()) ?? '').trim() : '';
  say(`  the line in the window: ${text}`);
  if (arrived) await shot('04-routine-line');
  const desktop = await app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { shown: { kind: string; title: string }[] } })
        .__complotNotify?.shown ?? [],
  );
  say(`  desktop notifications: ${JSON.stringify(desktop)}`);
  await page.keyboard.press('Control+2');
  await settle(false).catch((error: unknown) => say(`  ${String(error)}`));
  const said = await bubbles();
  say(`the routine: ${((await item.first().textContent()) ?? '').replace(/\s+/g, ' ')}`);
  record('routine', prompt, 'a routine run now; listed; notification', {
    answer: said.at(-1)?.slice(0, 200) ?? '',
  });
  check(
    'the run is marked in the conversation',
    (await page.locator('.ab-marker-chip').count()) > 0,
  );
  check('its end is announced in the window', arrived);
  await details('routines');
  await shot('04-routine');
}

try {
  await start();
  for (const step of steps) {
    current = step;
    say(`— step ${step}`);
    if (step === 'look') await look();
    else if (step === 'hello') await hello();
    else if (step === 'remember') await remember();
    else if (step === 'browser') await browser();
    else if (step === 'routine') await routine();
    else throw new Error(`unknown step ${step}`);
  }
} catch (error) {
  failed = true;
  say(`STOPPED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  await page?.screenshot({ path: join(shots, `zz-stopped-${current}.png`) }).catch(() => undefined);
} finally {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app?.close().catch(() => undefined);
  server.close();
}
process.exit(failed ? 1 : 0);
