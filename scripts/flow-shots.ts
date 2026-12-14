/**
 * Pictures of what waits for the person, in the real built app with the demo
 * tool and a stand-in shop on this machine (`shop.test`, nothing real): a
 * site's ask with its choices and how it settled, the purchase card and how it
 * settled (allowed, denied), the Details rows for always-allowed sites and
 * Spending, three queued messages and what a stop leaves waiting, and a
 * routine's fire skipped because its last run still waits for the person.
 * Each at 1280×800 and the cards and queue again at 720×600, in both themes and
 * both languages (or the ones asked); throwaway data in `.tmp/`.
 *
 *   node scripts/flow-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 */
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveShop, shopSwitch } from './lib/standin-shop.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const index = (line: string) => appendFileSync(join(out, 'index.txt'), `${line}\n`);

/** What the person types, and the words the script finds controls by, in each language. */
const WORDS = {
  en: {
    name: 'Name',
    role: 'Role',
    instructions: 'Instructions',
    allow: 'Allow',
    always: 'Always allow',
    deny: 'Deny',
    openShop: 'Open the shop and look at the lamp',
    buyLamp: 'Buy the trail lamp',
    buyStove: 'Buy the camp stove too',
    pay: 'Pay',
    // `slow` is the demo tool's word for a long answer.
    long: 'Read every review, slow and careful',
    queued: ['Then compare two other lamps', 'Keep it under $60', 'Tell me the delivery date'],
    routine: 'Lamp price',
    routinePrompt: 'Check the lamp price and buy it if it dropped',
    more: 'More for',
    runNow: 'Run now',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: 'Instrucciones',
    allow: 'Permitir',
    always: 'Permitir siempre',
    deny: 'Denegar',
    openShop: 'Abre la tienda y mira la lámpara',
    buyLamp: 'Compra la lámpara de camping',
    buyStove: 'Compra también el hornillo',
    pay: '¿Pagar',
    long: 'Lee cada reseña con calma (slow)',
    queued: ['Luego compara otras dos lámparas', 'Que no pase de 60 $', 'Dime la fecha de entrega'],
    routine: 'Precio de la lámpara',
    routinePrompt: 'Mira el precio de la lámpara y cómprala si bajó',
    more: 'Más de',
    runNow: 'Ejecutar ahora',
  },
} as const;

const room = '.ag-room';
const card = `${room} .th-request`;

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

async function settle(page: Page, ms = 500): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

async function idle(page: Page, timeout = 90_000): Promise<void> {
  await page.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

async function latest(page: Page): Promise<void> {
  await page.evaluate(() => {
    const view = document.querySelector('.ag-room .th-scroll');
    if (view !== null) view.scrollTop = view.scrollHeight;
  });
  await page.waitForTimeout(300);
}

const call = (server: string, tool: string, args: object): string =>
  `call complot-${server}.${tool} ${JSON.stringify(args)}`;

for (const theme of ['dark', 'light'] as const) {
  if (values.theme !== undefined && values.theme !== theme) continue;
  for (const language of ['en', 'es'] as const) {
    if (values.language !== undefined && values.language !== language) continue;
    const w = WORDS[language];
    const shop = await serveShop();
    const at = (path: string) => `${shop.named}${path}`;
    const lamp = {
      item: 'Trail lamp, 1 unit',
      seller: 'Northwind Outfitters',
      total: '$48.20 USD',
    };
    const stove = {
      item: 'Camp stove, 1 unit',
      seller: 'Northwind Outfitters',
      total: '$31.00 USD',
    };
    const openTab = (path: string) =>
      [
        call('browser', 'tabs', { action: 'new', url: at(path) }),
        call('browser', 'read', { filter: 'interactive' }),
      ].join('\n');
    const script: Record<string, string> = {
      // The wake after an Allow quotes the card's title, in the app's language.
      [`allowed your earlier request "${w.pay} $48`]: [
        call('browser', 'request_purchase', lamp),
        call('browser', 'read', { filter: 'interactive' }),
        call('browser', 'click', { ref: 'e1' }),
      ].join('\n'),
      'allowed your earlier request': call('browser', 'navigate', { url: at('/') }),
      // Told no: it looks at what it has open, and stops there.
      'said no to': call('browser', 'tabs', { action: 'list' }),
      [w.openShop]: call('browser', 'navigate', { url: at('/') }),
      [w.buyLamp]: [openTab('/checkout'), call('browser', 'request_purchase', lamp)].join('\n'),
      [w.buyStove]: [openTab('/express'), call('browser', 'request_purchase', stove)].join('\n'),
      [w.routinePrompt]: [openTab('/checkout'), call('browser', 'request_purchase', lamp)].join(
        '\n',
      ),
    };
    const work = mkdtempSync(join(ROOT, '.tmp', 'flow-shots-'));
    const dataDir = join(work, 'data');
    const settings = {
      'appearance.theme': theme,
      'workspace.section': 'agents',
      'general.language': language,
    };
    const env = {
      COMPLOT_TEST_ASK_WAIT_MS: '4000',
      COMPLOT_TEST_DEMO_CALLS: JSON.stringify(script),
    };
    const switches = [shopSwitch()];
    const suffix = `${theme}-${language}`;
    let { app, page } = await launchApp({ dataDir, settings, env, switches }).catch(
      (error: unknown) => {
        removeDir(work);
        throw error;
      },
    );
    let size = '1280';
    const shot = async (name: string, what: string, part?: Locator): Promise<void> => {
      await settle(page);
      const file = `${name}-${size}-${suffix}.png`;
      if (part === undefined) await page.screenshot({ path: join(out, file) });
      else await part.screenshot({ path: join(out, file) });
      index(`${file}  ${what}`);
      say(`  ${file}`);
    };
    const small = async (name: string, what: string): Promise<void> => {
      await resize(app, 720, 600);
      size = '720';
      await settle(page, 700);
      await latest(page);
      await shot(name, what);
      await resize(app, 1280, 800);
      size = '1280';
      await settle(page, 700);
      await latest(page);
    };
    const away = (): Promise<void> => page.mouse.move(1270, 790);
    /** Opens or closes Details, whatever state the room came back in. */
    const details = async (open: boolean): Promise<void> => {
      const control = page.locator('[data-control="details"]');
      await settle(page, 700);
      if ((await control.getAttribute('aria-pressed')) !== String(open)) await control.click();
      await page.waitForSelector(`[data-control="details"][aria-pressed="${open}"]`);
    };
    const choose = (label: string | RegExp) =>
      page.locator(`${card} .th-request-actions button`, { hasText: label }).click();
    const leave = async (): Promise<void> => {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      await app.close().catch(() => undefined);
    };
    let failed = false;
    try {
      say(`${theme} ${language}`);
      await resize(app, 1280, 800);
      await page.waitForSelector('.ag-starts[data-ready]');
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await form.getByLabel(w.name, { exact: true }).fill('Scout');
      await form
        .getByLabel(w.role, { exact: true })
        .fill(language === 'es' ? 'Compras' : 'Shopping');
      await form.getByLabel(w.instructions).fill('Be brief.');
      await form.locator('[data-action="create"]').click();
      await page.waitForSelector('.ag-head-name:has-text("Scout")');
      await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
      await idle(page);

      // ── A site's ask: one card with its choices, the turn waiting ─────────
      await send(page, w.openShop);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await latest(page);
      await away();
      await shot(
        'site-card',
        'the site ask: Allow, Always allow <site>, Deny, say what to do instead',
      );
      await small('site-card', 'the site ask at 720x600');
      await choose(w.always);
      await page.waitForSelector(card, { state: 'detached', timeout: 15_000 });
      await idle(page);
      await latest(page);
      await away();
      await shot('site-settled', 'the site ask settled as always allowed; the page opened');

      // ── The purchase: what, from whom, the total; then allowed ────────────
      await send(page, w.buyLamp);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await latest(page);
      await away();
      await shot('spend-card', 'the purchase card: item, seller, total, page; Allow / Deny');
      await small('spend-card', 'the purchase card at 720x600');
      await choose(new RegExp(`^${w.allow}$`));
      await page.waitForSelector(card, { state: 'detached', timeout: 15_000 });
      for (let i = 0; i < 60 && shop.orders.length === 0; i++) await page.waitForTimeout(500);
      if (shop.orders.length !== 1) throw new Error(`Allow placed ${shop.orders.length} orders`);
      await idle(page);
      await latest(page);
      await away();
      await shot('spend-allowed', `the purchase allowed; one order placed (${shop.orders.length})`);

      // ── Denied ─────────────────────────────────────────────────────────────
      await send(page, w.buyStove);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await choose(new RegExp(`^${w.deny}$`));
      await page.waitForSelector(card, { state: 'detached', timeout: 15_000 });
      await page.waitForTimeout(1500);
      await idle(page);
      await latest(page);
      await away();
      await shot('spend-denied', `the stove purchase denied; still ${shop.orders.length} order`);

      // ── Details: always-allowed sites and Spending ─────────────────────────
      await details(true);
      const computer = page.locator('[data-section="computer"]');
      await computer.waitFor();
      await computer.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await away();
      await shot('details', 'Details: Spending row and the always-allowed site');
      await shot('details-part', 'Details, the computer part alone', computer);
      await details(false);

      // ── The queue: three waiting, then a stop ──────────────────────────────
      // The slow answer lasts a few seconds: each picture of the queue is taken
      // while it still runs, and Stop comes right after.
      const word = page.locator(`${room} .th-status-word[aria-expanded]`);
      const openQueue = async (count = 3): Promise<void> => {
        if ((await word.getAttribute('aria-expanded')) !== 'true') await word.click();
        await page.waitForFunction(
          (rows) => document.querySelectorAll('.ag-room .th-queue .th-queued').length === rows,
          count,
        );
      };
      const stop = async (): Promise<void> => {
        await page.locator(`${room} [data-control="stop"]`).click();
        await idle(page);
        await latest(page);
      };
      await send(page, w.long);
      await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
      for (const text of w.queued) await send(page, text);
      await openQueue();
      await away();
      await shot('queue-three', 'three queued messages while the agent works, opened');
      await stop();
      await away();
      await shot('queue-held', 'after Stop: the three wait, and the conversation says so');
      // The same at 720x600: a new slow answer starts, the three still wait behind it.
      await resize(app, 720, 600);
      size = '720';
      await settle(page, 700);
      await send(page, w.long);
      await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
      await openQueue();
      await latest(page);
      await away();
      await shot('queue-three', 'three queued at 720x600, opened');
      await stop();
      await resize(app, 1280, 800);
      size = '1280';
      await settle(page, 700);
      // Leave none for the next run.
      for (let left = 3; left > 0; left--) {
        await openQueue(left);
        await page
          .locator(`${room} .th-queue .th-queued`)
          .first()
          .getByRole('button', { name: language === 'es' ? 'Quitar' : 'Remove', exact: true })
          .click();
        await page.waitForFunction(
          (count) => document.querySelectorAll('.ag-room .th-queued').length < count,
          left,
        );
      }

      // ── A routine whose last run still waits for the person ────────────────
      await send(
        page,
        call('routines', 'suggest_routine', {
          name: w.routine,
          prompt: w.routinePrompt,
          schedule: { kind: 'daily', time: '09:00' },
        }),
      );
      const offer = page.locator('[data-proposal][data-kind="routine"][data-state="open"]');
      await offer.waitFor({ timeout: 30_000 });
      await idle(page);
      await offer.locator('[data-action="accept"]').click();
      await details(true);
      const routines = page.locator('[data-section="routines"]');
      await routines.waitFor();
      await routines.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      const row = routines.locator('.ag-routine', { hasText: w.routine });
      await row.waitFor();
      await row.getByRole('button', { name: w.more }).click();
      await page.getByRole('menuitem', { name: w.runNow }).click();
      await page.waitForSelector('.ag-routine[data-running]', { timeout: 15_000 });
      await page.waitForSelector('.ag-routine[data-running]', {
        state: 'detached',
        timeout: 90_000,
      });
      await leave();
      // Its next fire is due now: the scheduler meets it at the next start.
      const db = new DatabaseSync(join(dataDir, 'complot.db'));
      try {
        db.prepare('UPDATE agents_routines SET next_run_at = ? WHERE name = ?').run(
          Date.now() - 1000,
          w.routine,
        );
      } finally {
        db.close();
      }
      ({ app, page } = await launchApp({ dataDir, settings, env, switches }));
      await resize(app, 1280, 800);
      await page
        .locator('.ag-row[data-agent]', { hasText: 'Scout' })
        .first()
        .locator('.ag-row-hit')
        .click();
      await page.waitForSelector('.ag-head-name:has-text("Scout")');
      await details(true);
      const again = page.locator('[data-section="routines"]');
      await again.waitFor();
      await again.locator('.ag-routine-last[data-outcome="skipped"]').waitFor({ timeout: 30_000 });
      await again.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await away();
      await shot('skipped-fire', 'a fire skipped: its last run still waits for the person');
      await shot(
        'skipped-fire-part',
        'the routine row alone',
        again.locator('.ag-routine', { hasText: w.routine }),
      );
    } catch (error) {
      failed = true;
      await page
        .screenshot({ path: join(ROOT, '.tmp', `flow-shots-error-${suffix}.png`) })
        .catch(() => undefined);
      throw error;
    } finally {
      await leave();
      await shop.close();
      if (failed) say(`  kept ${work}`);
      else removeDir(work);
    }
  }
}
