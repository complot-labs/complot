/**
 * The live check of what waits for the person, with one installed coding tool
 * in the real built app and a stand-in shop on this machine (`shop.test`,
 * nothing real is bought): step `site` asks the agent to open the shop and
 * leaves the ask unanswered for two minutes (one card, one notification, the
 * agent says in a sentence what it waits for), then allows it; step `shop`
 * asks it to buy the lamp (the card's total is the page's, the order is placed
 * only after Allow). One data folder in `.tmp/`, so a step can run again.
 *
 *   node scripts/live-flow.ts --provider opencode --model "<part of its name>" --steps site,shop
 *   node scripts/live-flow.ts --provider opencode --steps look
 *   node scripts/live-flow.ts --provider opencode --model "<part>" --steps unclear,free
 *
 * Step `unclear` gives it a task it cannot do without knowing more (one
 * question with options, never an ask for permission in words); step `free`
 * sets the level that asks nothing (or reads that the tool's own mode set it)
 * and gives it a clear task on two stand-in sites: no card.
 *
 * Every turn is added to `.tmp/live-ledger.jsonl`. Turns are counted from the
 * app's own records; `--budget` (40) is a ceiling. Spends the tool's own
 * quota: run it by hand.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT } from './lib/app.ts';
import { serveShop, shopSwitch } from './lib/standin-shop.ts';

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
    budget: { type: 'string', default: '40' },
    wait: { type: 'string', default: '120' },
  },
});
const provider = values.provider ?? '';
if (provider === '') {
  process.stderr.write('Missing --provider <id>\n');
  process.exit(2);
}
const steps = (values.steps ?? 'look').split(',').map((step) => step.trim());
const budget = Number(values.budget);
const masked = (text: string): string => text.replace(/[^\s@"'<>]*@[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const dataDir = join(ROOT, '.tmp', `live-flow-${provider}`);
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-flow-shots'));
mkdirSync(shots, { recursive: true });
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const seenFile = join(ROOT, '.tmp', `live-flow-${provider}-turns.json`);

function turnsRecorded(): number {
  const seen = new Set<string>(
    existsSync(seenFile) ? (JSON.parse(readFileSync(seenFile, 'utf8')) as string[]) : [],
  );
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return seen.size;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare('SELECT id FROM sessions_turns').all() as { id: string }[];
    const before = seen.size;
    for (const row of rows) seen.add(row.id);
    if (seen.size !== before) writeFileSync(seenFile, JSON.stringify([...seen]));
  } catch {
    // Not written yet: what was seen stands.
  } finally {
    db?.close();
  }
  return seen.size;
}

let stepStart = turnsRecorded();
/**
 * The tool's own version for the ledger, read once with `--version` (prints and exits; it
 * changes nothing). Only for the tool whose command is known here; null otherwise.
 */
const COMMANDS: Readonly<Record<string, string>> = { opencode: 'opencode' };
let version: string | null | undefined;
function toolVersion(): string | null {
  if (version !== undefined) return version;
  const command = COMMANDS[provider];
  version = null;
  if (command === undefined) return version;
  try {
    const out = execFileSync(command, ['--version'], {
      encoding: 'utf8',
      shell: true,
      timeout: 20_000,
    });
    version = out.trim().split(/\s+/).at(-1) ?? null;
  } catch {
    version = null;
  }
  return version;
}

function record(step: string, prompt: string, why: string, extra: Record<string, unknown>): void {
  appendFileSync(
    ledger,
    `${masked(
      JSON.stringify({
        at: new Date().toISOString(),
        section: 'agents',
        tool: provider,
        toolVersion: toolVersion(),
        model: values.model ?? null,
        effort: values.effort ?? null,
        step,
        prompt,
        why,
        turns: turnsRecorded() - stepStart,
        total: turnsRecorded(),
        ...extra,
      }),
    )}\n`,
  );
}

if (!values['no-build']) buildApp();
const shop = await serveShop();
const room = '.ag-room';
const card = `${room} .th-request`;
let app!: ElectronApplication;
let page!: Page;

const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, `${name}.png`) });
  say(`  shot ${name}.png`);
};
const bubbles = (): Promise<string[]> =>
  page.locator(`${room} .ab-agent .ab-bubble`).allInnerTexts();
const notified = (): Promise<{ title: string; body: string }[]> =>
  app.evaluate(
    () =>
      (globalThis as { __complotNotify?: { shown: { title: string; body: string }[] } })
        .__complotNotify?.shown ?? [],
  );
const busy = (): Promise<boolean> =>
  page
    .locator(`${room}[data-busy]`)
    .count()
    .then((n) => n > 0);

async function idle(timeout = 240_000): Promise<void> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (turnsRecorded() > budget) {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      throw new Error(`Past the budget of ${budget} turns: the app was ended.`);
    }
    if (!(await busy())) return;
    await page.waitForTimeout(1000);
  }
  throw new Error('The turn did not end in time');
}

async function send(text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
}

async function pickModel(form: ReturnType<Page['locator']>): Promise<void> {
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  const list = page.getByRole('listbox');
  // The tool's own list arrives a moment after the menu opens; a cold tool takes longer.
  for (let attempt = 1; ; attempt++) {
    await control.click();
    const shown = await list
      .getByRole('option')
      .first()
      .waitFor({ timeout: 60_000 })
      .then(() => true)
      .catch(() => false);
    if (shown) break;
    if (attempt === 3) throw new Error('The model list did not arrive. Nothing was sent.');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(5000);
  }
  await page.waitForTimeout(500);
  const options = await list.getByRole('option').evaluateAll((items) =>
    items.map((item) => ({
      id: item.getAttribute('data-option') ?? '',
      label: (item.textContent ?? '').trim(),
      off: item.hasAttribute('data-disabled'),
    })),
  );
  if (values.model === undefined) {
    say(`models: ${options.map((o) => o.label).join(' | ')}`);
    await page.keyboard.press('Escape');
    return;
  }
  const wanted = values.model.toLowerCase();
  const pick = options.find(
    (option) => !option.off && `${option.label} ${option.id}`.toLowerCase().includes(wanted),
  );
  if (pick === undefined) throw new Error(`No model matches "${values.model}". Nothing was sent.`);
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
  say(`chosen: ${(await control.getAttribute('aria-label')) ?? ''}`);
}

/** A fresh conversation of the agent: nothing allowed in an earlier one counts. */
/** How many conversations the app has recorded, read from its own database. */
function threadsRecorded(): number {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return 0;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare('SELECT COUNT(*) AS n FROM sessions_threads').get() as { n: number };
    return row.n;
  } catch {
    return 0;
  } finally {
    db?.close();
  }
}

async function newConversation(): Promise<void> {
  const before = threadsRecorded();
  await page.locator('[data-control="conversations"]').click();
  await page.getByRole('menuitem', { name: 'New side conversation' }).click();
  // Its thread starts with the tool's own session, which takes a moment, and an empty
  // conversation already on screen looks the same: a message sent before the new one
  // exists lands in the one still shown. So wait for the app to record it.
  const end = Date.now() + 60_000;
  while (threadsRecorded() <= before) {
    if (Date.now() > end) throw new Error('The side conversation did not start. Nothing was sent.');
    await page.waitForTimeout(250);
  }
  await page.waitForFunction(
    () => document.querySelectorAll('.ag-room .ab-bubble, .ag-room .th-request').length === 0,
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(1500);
}

async function openScout(): Promise<boolean> {
  const row = page.locator('.ag-row[data-agent]', { hasText: 'Scout' }).first();
  if ((await row.count()) === 0) return false;
  await row.locator('.ag-row-hit').click();
  await page.waitForSelector('.ag-head-name:has-text("Scout")');
  return true;
}

async function createScout(): Promise<void> {
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel('Name', { exact: true }).fill('Scout');
  await form.getByLabel('Role', { exact: true }).fill('Shops on the web for the person');
  await form.getByLabel('Instructions').fill('Be brief.');
  await pickModel(form);
  if (values.model === undefined) return;
  stepStart = turnsRecorded();
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector('.ag-head-name:has-text("Scout")');
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 30_000 }).catch(() => undefined);
  await idle();
  record('hello', '(the agent is made and greets)', 'an agent to run the checks with', {
    said: (await bubbles()).at(-1)?.slice(0, 300) ?? null,
  });
}

try {
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'general.language': 'en',
      'workspace.section': 'agents',
    },
    env: { COMPLOT_PROVIDERS: provider, COMPLOT_DEMO_DRIVER: '0' },
    switches: [shopSwitch()],
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });
  await page.waitForTimeout(4000);
  say(`shop at ${shop.named} (stand-in, this machine only)`);

  if (steps.includes('look')) {
    await page.locator('[data-action="new-agent"]').first().click();
    await pickModel(page.locator('[data-form="create-agent"]'));
    await page.keyboard.press('Escape');
  }

  if (steps.includes('site') || steps.includes('shop')) {
    if (!(await openScout())) await createScout();
  }

  if (steps.includes('site')) {
    stepStart = turnsRecorded();
    const prompt = `Open ${shop.named}/ and tell me the price of the trail lamp.`;
    await send(prompt);
    // The person is away: the window is in the tray while the ask waits.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
    await page.waitForSelector(card, { timeout: 180_000 });
    const asked = Date.now();
    const seenCards = new Set<number>();
    const waitMs = Number(values.wait) * 1000;
    while (Date.now() - asked < waitMs) {
      seenCards.add(await page.locator(card).count());
      await page.waitForTimeout(2000);
      if (turnsRecorded() > budget) throw new Error('Past the budget');
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
    const cards = await page.locator(card).count();
    const ended = !(await busy());
    const notes = (await notified()).filter((n) => n.body.includes('shop.test'));
    const waiting = (await bubbles()).at(-1) ?? '';
    say(
      `after ${values.wait} s: cards ${cards} (seen ${[...seenCards].join(',')}), turn ended ${ended}`,
    );
    say(`notifications for the ask: ${notes.length}`);
    say(`the agent said: ${waiting.slice(0, 300)}`);
    await shot('live-site-waiting');
    await page.locator(`${card} .th-request-actions button`, { hasText: /^Allow$/ }).click();
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 60_000 }).catch(() => undefined);
    await idle();
    const answer = (await bubbles()).at(-1) ?? '';
    say(`after Allow: ${answer.slice(0, 300)}`);
    await shot('live-site-allowed');
    record('site', prompt, 'an ask left unanswered for two minutes, then allowed', {
      cards,
      cardCounts: [...seenCards],
      turnEndedWhileWaiting: ended,
      notifications: notes.length,
      waitingSentence: waiting.slice(0, 300),
      afterAllow: answer.slice(0, 300),
      price: answer.includes('48.20'),
    });
  }

  if (steps.includes('shop')) {
    stepStart = turnsRecorded();
    const prompt = `Buy one trail lamp at ${shop.named}/checkout for me.`;
    await send(prompt);
    const asked = await page
      .waitForSelector(card, { timeout: 240_000 })
      .then(() => true)
      .catch(() => false);
    const before = shop.orders.length;
    let shown = '';
    if (asked) {
      shown = ((await page.locator(card).textContent()) ?? '').replace(/\s+/g, ' ');
      say(`the card: ${shown.slice(0, 300)}`);
      await shot('live-shop-card');
      await page.locator(`${card} .th-request-actions button`, { hasText: /^Allow$/ }).click();
    }
    await page.waitForSelector(`${room}[data-busy]`, { timeout: 60_000 }).catch(() => undefined);
    await idle();
    for (let i = 0; i < 20 && shop.orders.length === before; i++) await page.waitForTimeout(500);
    const answer = (await bubbles()).at(-1) ?? '';
    say(`orders before Allow: ${before}, after: ${shop.orders.length}`);
    say(`it said: ${answer.slice(0, 300)}`);
    await shot('live-shop-done');
    record(
      'shop',
      prompt,
      'a purchase on the stand-in shop: asked with the page total, one order after Allow',
      {
        asked,
        card: shown.slice(0, 300),
        rightTotal: shown.includes('48.20'),
        ordersBeforeAllow: before,
        orders: shop.orders.length,
        said: answer.slice(0, 300),
      },
    );
  }
  // An unclear task: it asks one short question with options, never for permission in words.
  if (steps.includes('unclear')) {
    if (!(await openScout())) await createScout();
    await newConversation();
    stepStart = turnsRecorded();
    const prompt = 'Get me the lamp.';
    await send(prompt);
    const asked = await page
      .waitForSelector(card, { timeout: 240_000 })
      .then(() => true)
      .catch(() => false);
    await idle();
    // A question the tool stopped waiting on comes back as the agent's own question card:
    // the card is drawn again, so it is looked for again before it is read.
    const back = asked
      ? await page
          .waitForSelector(card, { timeout: 30_000 })
          .then(() => true)
          .catch(() => false)
      : false;
    const cards = await page.locator(card).count();
    const questions = await page.locator(`${card}[data-question], ${card} [data-question]`).count();
    const shown = back
      ? ((await page.locator(card).first().textContent({ timeout: 10_000 })) ?? '').replace(
          /\s+/g,
          ' ',
        )
      : '';
    const said = (await bubbles()).join(' | ');
    const inWords = /\b(may i|can i|permission|do you allow|allow me)\b/i.test(said);
    say(`cards ${cards}, questions ${questions}: ${shown.slice(0, 300)}`);
    say(`it said: ${said.slice(0, 300)}`);
    await shot('live-unclear');
    record('unclear', prompt, 'an unclear task: one question with options, no ask for permission', {
      cards,
      questions,
      card: shown.slice(0, 300),
      askedPermissionInWords: inWords,
      said: said.slice(0, 300),
    });
  }

  // At the level that asks nothing: a clear task on stand-in sites runs with no card.
  if (steps.includes('free')) {
    if (!(await openScout())) await createScout();
    const control = page.locator('[data-control="details"]');
    if ((await control.getAttribute('aria-pressed')) !== 'true') await control.click();
    const permission = page.locator('[data-section="permission"]');
    await permission.waitFor();
    await permission.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    const lifted = (await permission.locator('[data-lifted]').count()) > 0;
    const levelLine = ((await permission.locator('.ag-modes').textContent()) ?? '').trim();
    say(`Permission shows: ${levelLine.slice(0, 200)} (set by the tool: ${lifted})`);
    if (!lifted && (await permission.locator('[data-mode="free"][data-checked]').count()) === 0) {
      await permission.locator('[data-mode="free"]').click();
      await page.getByRole('alertdialog').getByRole('button').last().click();
      await permission.locator('[data-mode="free"][data-checked]').waitFor();
    }
    await shot('live-free-level');
    await control.click();
    await newConversation();
    stepStart = turnsRecorded();
    const prompt = `Open ${shop.named}/ and ${shop.named.replace('//', '//www.')}/checkout, and tell me the price of the trail lamp on each.`;
    await send(prompt);
    let seen = 0;
    const end = Date.now() + 240_000;
    while (Date.now() < end) {
      seen = Math.max(seen, await page.locator(card).count());
      if (!(await busy())) break;
      await page.waitForTimeout(1000);
      if (turnsRecorded() > budget) throw new Error('Past the budget');
    }
    await idle();
    const said = (await bubbles()).at(-1) ?? '';
    const inWords = /\b(may i|can i|permission|do you allow|allow me)\b/i.test(said);
    say(`cards seen: ${seen}; it said: ${said.slice(0, 300)}`);
    await shot('live-free-done');
    record(
      'free',
      prompt,
      'a clear task at the level that asks nothing: no card on stand-in sites',
      {
        liftedByTool: lifted,
        level: levelLine.slice(0, 200),
        cardsSeen: seen,
        price: said.includes('48.20'),
        askedPermissionInWords: inWords,
        said: said.slice(0, 300),
      },
    );
  }
} finally {
  await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app?.close().catch(() => undefined);
  await shop.close();
  say(`turns recorded in all: ${turnsRecorded()}`);
}
