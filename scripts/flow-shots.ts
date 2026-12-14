/**
 * Pictures of what waits for the person, in the real built app with the demo
 * tool and a stand-in shop on this machine (`shop.test`, nothing real):
 * the Permission field when an agent is made; a site's ask with its quiet way
 * to the level (the card clear of the dock once the panel opens), and how it settled (Allow once, Deny, what to do instead,
 * Always allow); the purchase card, the shop's own order count before and
 * after Allow, and the card denied with the count unchanged; Details with the site rules and the
 * Permission section at each level (and set by the tool's own mode, with the
 * way to that mode), with Spending's three choices; the queue (when it goes,
 * its row actions, Send now with an ask open and after it, what a stop holds); and a routine's fire skipped
 * because its last run still waits. At 1280×800, the cards, levels and queue
 * again at 720×600, in both themes and both languages (or the ones asked);
 * throwaway data in `.tmp/`.
 *
 *   node scripts/flow-shots.ts --out <folder> [--no-build] [--theme dark|light] [--language en|es]
 */
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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
    instead: 'Look at the other lamp first',
    buyLamp: 'Buy the trail lamp',
    buyStove: 'Buy the camp stove too',
    pay: 'Pay',
    // Plain sentences: the script table below gives each the stand-in tool's turn (an ask of its
    // own, a long answer, a routine offered), so no script word or call is in a bubble.
    approve: 'Check the repository first',
    long: 'Read every review of the lamp',
    queued: ['Then compare two other lamps', 'Keep it under $60', 'Tell me the delivery date'],
    // Said to the agent with Send now while its ask is open: the ask's answer, in words.
    instead2: 'Skip that and look at the lamp',
    suggest: 'Make that a daily routine at 9:00',
    routine: 'Lamp price',
    routinePrompt: 'Check the lamp price and buy it if it dropped',
    more: 'More for',
    runNow: 'Run now',
    newSide: 'New side conversation',
    remove: 'Remove',
  },
  es: {
    name: 'Nombre',
    role: 'Rol',
    instructions: 'Instrucciones',
    allow: 'Permitir',
    always: 'Permitir siempre',
    deny: 'Denegar',
    openShop: 'Abre la tienda y mira la lámpara',
    instead: 'Mira primero la otra lámpara',
    buyLamp: 'Compra la lámpara de camping',
    buyStove: 'Compra también el hornillo',
    pay: '¿Pagar',
    approve: 'Revisa primero el repositorio',
    long: 'Lee cada reseña de la lámpara',
    queued: ['Luego compara otras dos lámparas', 'Que no pase de 60 $', 'Dime la fecha de entrega'],
    instead2: 'Deja eso y mira la lámpara',
    suggest: 'Haz de eso una rutina diaria a las 9:00',
    routine: 'Precio de la lámpara',
    routinePrompt: 'Mira el precio de la lámpara y cómprala si bajó',
    more: 'Más de',
    runNow: 'Ejecutar ahora',
    newSide: 'Nueva conversación aparte',
    remove: 'Quitar',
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
      total: '$48.20',
    };
    const stove = {
      item: 'Camp stove, 1 unit',
      seller: 'Northwind Outfitters',
      total: '$31.00',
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
      'was answered': call('browser', 'tabs', { action: 'list' }),
      [w.openShop]: call('browser', 'navigate', { url: at('/') }),
      [w.buyLamp]: [openTab('/checkout'), call('browser', 'request_purchase', lamp)].join('\n'),
      [w.buyStove]: [openTab('/express'), call('browser', 'request_purchase', stove)].join('\n'),
      [w.routinePrompt]: [openTab('/checkout'), call('browser', 'request_purchase', lamp)].join(
        '\n',
      ),
      // The stand-in tool's own turns, named by its script words.
      [w.approve]: 'approve',
      [w.long]: 'slow',
      [w.suggest]: call('routines', 'suggest_routine', {
        name: w.routine,
        prompt: w.routinePrompt,
        schedule: { kind: 'daily', time: '09:00' },
      }),
      // What waits in the queue is short work: the three fit on one screen once sent.
      ...Object.fromEntries(
        [...w.queued, w.instead2].map((said) => [
          said,
          call('browser', 'tabs', { action: 'list' }),
        ]),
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
      // The stand-in tool with two access controls (when it asks, how far it reaches): the
      // longest form, and a level set by a pair of modes.
      COMPLOT_TEST_DEMO_REACH: '1',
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
      if (part === undefined) {
        await page.screenshot({ path: join(out, file) });
      } else {
        // A part keeps its label and its edges: a margin around it, inside the window.
        const box = await part.boundingBox();
        if (box === null) throw new Error(`${name}: nothing to picture`);
        const view = page.viewportSize() ?? { width: 1280, height: 800 };
        const x = Math.max(0, box.x - 16);
        const y = Math.max(0, box.y - 28);
        await page.screenshot({
          path: join(out, file),
          clip: {
            x,
            y,
            width: Math.min(view.width - x, box.width + 32),
            height: Math.min(view.height - y, box.height + 44),
          },
        });
      }
      index(`${file}  ${what}`);
      say(`  ${file}`);
    };
    /**
     * Each mark as it is drawn, every pixel made four times larger (no smoothing): the three
     * badges of the cards and the settled line's shield with a check.
     */
    const marks = async (): Promise<void> => {
      const parts = [
        page.locator('.th-request[data-type="approval"] .th-request-mark').first(),
        page.locator('.th-request[data-type="question"] .th-request-mark').first(),
        page.locator('.th-request[data-type="plan"] .th-request-mark').first(),
        page
          .locator('.th-row-lead svg')
          .filter({ has: page.locator('path[d^="M5.8 8"]') })
          .first(),
      ];
      const pngs: string[] = [];
      for (const part of parts) {
        await part.scrollIntoViewIfNeeded();
        const box = await part.boundingBox();
        if (box === null) throw new Error('marks: one is not drawn');
        // A margin of 4 px, so the badge's edge is seen against the card.
        const png = await page.screenshot({
          clip: { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 },
        });
        pngs.push(png.toString('base64'));
      }
      const data = await page.evaluate(async (list) => {
        const images = await Promise.all(
          list.map(
            (b64) =>
              new Promise<HTMLImageElement>((done, fail) => {
                const image = new Image();
                image.onload = () => done(image);
                image.onerror = fail;
                image.src = `data:image/png;base64,${b64}`;
              }),
          ),
        );
        const scale = 4;
        const gap = 24;
        const width = images.reduce((sum, image) => sum + image.width * scale + gap, gap);
        const height = Math.max(...images.map((image) => image.height * scale)) + gap * 2;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (context === null) throw new Error('no canvas');
        context.imageSmoothingEnabled = false;
        context.fillStyle = getComputedStyle(document.body).backgroundColor;
        context.fillRect(0, 0, width, height);
        let x = gap;
        for (const image of images) {
          context.drawImage(image, x, gap, image.width * scale, image.height * scale);
          x += image.width * scale + gap;
        }
        return canvas.toDataURL('image/png').split(',')[1] ?? '';
      }, pngs);
      const file = `marks-x4-${suffix}.png`;
      writeFileSync(join(out, file), Buffer.from(data, 'base64'));
      index(
        `${file}  the marks four times larger, pixel for pixel: approval, question, plan badges at 14 px; the allowed shield`,
      );
      say(`  ${file}`);
    };
    /** The last card ends above the dock: none of its choices is under the field. */
    const clearsDock = async (): Promise<void> => {
      const gap = await page.evaluate(
        ({ room, card }) => {
          const ask = [...document.querySelectorAll(card)].at(-1)?.getBoundingClientRect();
          const dock = document.querySelector(`${room} .th-dock`)?.getBoundingClientRect();
          // Both drawn: a room hidden behind the panel proves nothing.
          if (ask === undefined || dock === undefined || ask.height === 0 || dock.height === 0) {
            return null;
          }
          return dock.top - ask.bottom;
        },
        { room, card },
      );
      if (gap === null || gap < -1) throw new Error(`The card runs under the dock (${gap})`);
    };
    const small = async (
      name: string,
      what: string,
      bottom = true,
      check?: () => Promise<void>,
    ): Promise<void> => {
      await resize(app, 720, 600);
      size = '720';
      await settle(page, 700);
      if (bottom) await latest(page);
      await check?.();
      await shot(name, what);
      await resize(app, 1280, 800);
      size = '1280';
      await settle(page, 700);
      if (bottom) await latest(page);
    };
    /** The shop's own page of orders, as the shop draws it: what was really ordered. */
    const orders = async (name: string, what: string): Promise<void> => {
      const png = await app.evaluate(async ({ BrowserWindow }, url) => {
        const win = new BrowserWindow({ show: false, width: 640, height: 360 });
        try {
          await win.loadURL(url);
          return (await win.webContents.capturePage()).toPNG().toString('base64');
        } finally {
          win.destroy();
        }
      }, `${shop.origin}/orders`);
      const file = `${name}-${suffix}.png`;
      writeFileSync(join(out, file), Buffer.from(png, 'base64'));
      index(`${file}  ${what}`);
      say(`  ${file}`);
    };
    const away = (): Promise<void> => page.mouse.move(1270, 790);
    /** Opens or closes Details, whatever state the room came back in. */
    const details = async (open: boolean): Promise<void> => {
      const control = page.locator('[data-control="details"]');
      await settle(page, 700);
      if ((await control.getAttribute('aria-pressed')) !== String(open)) await control.click();
      await page.waitForSelector(`[data-control="details"][aria-pressed="${open}"]`);
    };
    const section = async (id: string): Promise<Locator> => {
      const found = page.locator(`[data-section="${id}"]`);
      await found.waitFor();
      await found.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await settle(page, 400);
      return found;
    };
    const choose = (label: string | RegExp) =>
      page.locator(`${card} .th-request-actions button`, { hasText: label }).click();
    const settled = async (): Promise<void> => {
      await page.waitForSelector(card, { state: 'detached', timeout: 15_000 });
      await page.waitForTimeout(1500);
      await idle(page);
      await latest(page);
      await away();
    };
    const sideConversation = async (): Promise<void> => {
      await page.locator('[data-control="conversations"]').click();
      await page.getByRole('menuitem', { name: w.newSide }).click();
      await page.waitForSelector(`${room} .th-request`, { state: 'detached' });
      await settle(page, 700);
    };
    const leave = async (): Promise<void> => {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
      await app.close().catch(() => undefined);
    };
    const openScout = async (): Promise<void> => {
      await resize(app, 1280, 800);
      await page
        .locator('.ag-row[data-agent]', { hasText: 'Scout' })
        .first()
        .locator('.ag-row-hit')
        .click();
      await page.waitForSelector('.ag-head-name:has-text("Scout")');
    };
    let failed = false;
    try {
      say(`${theme} ${language}`);
      await resize(app, 1280, 800);
      await page.waitForSelector('.ag-starts[data-ready]');

      // ── Made: the Permission field is part of the form ─────────────────────
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await form.getByLabel(w.name, { exact: true }).fill('Scout');
      await form
        .getByLabel(w.role, { exact: true })
        .fill(language === 'es' ? 'Compras' : 'Shopping');
      await form.getByLabel(w.instructions).fill('Be brief.');
      const field = form.locator('[data-field="permission"]');
      await field.waitFor();
      await field.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await away();
      await shot('create-level', 'a new agent: the Permission field, Guided chosen');
      // A short window: the fields scroll inside the dialog, Create stays in sight.
      await resize(app, 720, 600);
      size = '720';
      await settle(page, 700);
      await field.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      const create = form.locator('[data-action="create"]');
      const box = await create.boundingBox();
      if (box === null || box.y < 0 || box.y + box.height > 600) {
        throw new Error(`Create out of sight at 720x600: ${JSON.stringify(box)}`);
      }
      await away();
      await shot(
        'create-level',
        'the new-agent form at 720x600: its fields scroll, Create in sight',
      );
      await create.click();
      await page.waitForSelector('.ag-head-name:has-text("Scout")');
      await resize(app, 1280, 800);
      size = '1280';
      await settle(page, 700);
      await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
      await idle(page);

      // ── A site's ask: one card, its quiet way to the level, Allow once ─────
      await send(page, w.openShop);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await latest(page);
      await away();
      await shot(
        'site-card',
        'the site ask: "Open <site>?", Allow, Always allow <site>, Deny, the quiet Permission',
      );
      await shot(
        'roster-ask',
        'the roster row while the ask is open: the ask named, the Review chip',
        page.locator('.ag-row[data-agent]').first(),
      );
      await small('site-card', 'the site ask at 720x600');
      await page.locator(`${card} [data-action="open-level"]`).click();
      await page.waitForSelector('[data-section="permission"]');
      await settle(page, 900);
      await away();
      await clearsDock();
      await shot(
        'way-out',
        'Permission pressed on the card: Details opens at the level; the card clears the dock',
      );
      // At 720 the panel covers the room: closed again, the room narrows to 720 on its own.
      await details(false);
      await small(
        'way-out',
        'the room narrowed to 720x600 with the ask open: the card still clears the dock',
        false,
        clearsDock,
      );
      await choose(new RegExp(`^${w.allow}$`));
      await settled();
      await shot('site-allowed-once', 'the site ask settled as Allow once: one line');
      await shot(
        'site-allowed-once-part',
        'the settled line alone: the shield with a check, the verdict, what it asked',
        page
          .locator(`${room} .th-item`)
          .filter({ hasText: /Allowed once|Permitido una vez/ })
          .last(),
      );
      await small('site-allowed-once', 'the settled line at 720x600');

      // ── The purchase: amount and seller in the title; the shop's count ─────
      await send(page, w.buyLamp);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await latest(page);
      await away();
      await shot(
        'spend-card',
        'the purchase card: amount and seller once, item and site; no Enter',
      );
      await small('spend-card', 'the purchase card at 720x600');
      await orders('orders-before', `the shop's orders before Allow (${shop.orders.length})`);
      await choose(new RegExp(`^${w.allow}$`));
      await page.waitForSelector(card, { state: 'detached', timeout: 15_000 });
      for (let i = 0; i < 60 && shop.orders.length === 0; i++) await page.waitForTimeout(500);
      if (shop.orders.length !== 1) throw new Error(`Allow placed ${shop.orders.length} orders`);
      await settled();
      await shot('spend-allowed', `the purchase allowed: one line; ${shop.orders.length} order`);
      await orders('orders-after', `the shop's orders after Allow (${shop.orders.length})`);

      // ── Denied ─────────────────────────────────────────────────────────────
      await send(page, w.buyStove);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await choose(new RegExp(`^${w.deny}$`));
      await settled();
      await shot(
        'spend-denied',
        `the stove purchase denied: one line; still ${shop.orders.length}`,
      );
      if (shop.orders.length !== 1) throw new Error(`Deny left ${shop.orders.length} orders`);
      await orders('orders-denied', `the shop's orders after Deny (still ${shop.orders.length})`);

      // ── The same site asked in fresh conversations: Deny, then words ───────
      await sideConversation();
      await send(page, w.openShop);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await choose(new RegExp(`^${w.deny}$`));
      await settled();
      await shot('site-denied', 'the site ask settled as Deny: one line');

      await sideConversation();
      await send(page, w.openShop);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      const note = page.locator(`${card} [data-note]`);
      await note.fill(w.instead);
      await note.press('Enter');
      await settled();
      await shot('site-instead', 'the site ask answered with what to do instead: the words once');

      // ── An ask open, messages waiting behind it: Send now on a row ─────────
      await sideConversation();
      await send(page, w.approve);
      await page.waitForSelector(card, { timeout: 30_000 });
      for (const text of w.queued.slice(0, 2)) await send(page, text);
      const word = page.locator(`${room} .th-status-word[aria-expanded]`);
      const rows = page.locator(`${room} .th-queue .th-queued`);
      const openQueue = async (count: number): Promise<void> => {
        if ((await word.getAttribute('aria-expanded')) !== 'true') await word.click();
        await page.waitForFunction(
          (want) => document.querySelectorAll('.ag-room .th-queue .th-queued').length === want,
          count,
        );
      };
      await openQueue(2);
      // By keyboard: back from the list's word into the last row's actions.
      await word.focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+Tab');
      await latest(page);
      await page.mouse.move(1270, 790);
      await shot(
        'queue-ask',
        'an ask open, two waiting: Send now reached by keyboard; the roster names the ask',
      );
      // Send now while the ask is open: the first one answers it, in words, and the ask settles.
      await page.keyboard.press('Shift+Tab');
      await rows.first().locator('[data-action="send-now"]').click();
      await page.waitForSelector(card, { state: 'detached', timeout: 15_000 });
      await idle(page);
      await page.waitForFunction(
        () => document.querySelectorAll('.ag-room .th-queued').length === 0,
        null,
        { timeout: 60_000 },
      );
      await idle(page);
      // The words are the ask's answer: kept in the turn's line of work, opened here.
      await page
        .locator(room)
        .getByRole('button', { name: /git status/ })
        .last()
        .click();
      await settle(page, 500);
      await latest(page);
      await away();
      await shot(
        'queue-ask-sent',
        'Send now pressed with the ask open: the message answered it (opened in its line of work); the other went after',
      );
      const clear = async (): Promise<void> => {
        for (let left = await rows.count(); left > 0; left--) {
          await openQueue(left);
          await rows.first().getByRole('button', { name: w.remove, exact: true }).click();
          await page.waitForFunction(
            (count) => document.querySelectorAll('.ag-room .th-queued').length < count,
            left,
          );
        }
      };

      // ── Always allow: the whole record is one line ─────────────────────────
      await sideConversation();
      await send(page, w.openShop);
      await page.waitForSelector(card, { timeout: 30_000 });
      await idle(page);
      await choose(w.always);
      await settled();
      await shot('site-settled', 'the site ask settled as Always allow: one line, the page opened');

      // ── Details: the site rules, then the Permission section at each level ──
      await details(true);
      const computer = await section('computer');
      await away();
      await shot('details', 'Details: the always-allowed site, named by its host');
      await shot('details-part', 'Details, the browser part alone', computer);
      const permission = await section('permission');
      await away();
      await shot(
        'level-guided',
        'Permission: Guided (the default), Spending, what no level changes',
      );
      await small('level-guided', 'Permission: Guided at 720x600', false);
      await permission.locator('[data-mode="ask"]').click();
      await section('permission');
      await away();
      await shot('level-ask', 'Permission: Careful');
      await small('level-ask', 'Permission: Careful at 720x600', false);
      await permission.locator('[data-mode="free"]').click();
      await page.getByRole('alertdialog').waitFor();
      await away();
      await shot('level-free-confirm', 'Asks nothing is confirmed once, in plain words');
      await page.getByRole('alertdialog').getByRole('button').last().click();
      await page.getByRole('alertdialog').waitFor({ state: 'detached' });
      await section('permission');
      await away();
      await shot('level-free', 'Permission: Asks nothing; Spending has its three choices');
      await shot(
        'level-free-part',
        'the Permission card alone: three Spending choices',
        permission,
      );
      await small('level-free', 'Permission: Asks nothing at 720x600', false);
      // Back to the default for the rest of the run.
      await permission.locator('[data-mode="guided"]').click();
      await details(false);

      // ── The queue: when it goes, then a stop ───────────────────────────────
      // The slow answer lasts a few seconds: each picture of the queue is taken
      // while it still runs, and Stop comes right after.
      const stop = async (): Promise<void> => {
        await page.locator(`${room} [data-control="stop"]`).click();
        await idle(page);
        await latest(page);
      };
      const three = async (): Promise<void> => {
        await send(page, w.long);
        await page.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
        for (const text of w.queued) await send(page, text);
        await openQueue(3);
        await latest(page);
      };
      await three();
      await away();
      await shot('queue-three', 'three queued while it works: one line says when they go');
      await rows.nth(1).hover();
      await shot('queue-actions', 'a row hovered: Send now, Edit, Remove');
      await stop();
      await away();
      await shot('queue-held', 'after Stop: what is held, said once, beside Send');
      // Send: the first now, the rest after it.
      await page.locator(`${room} .th-status-word[data-held]`).click();
      await page.waitForFunction(
        () => document.querySelectorAll('.ag-room .th-queued').length === 0,
        null,
        { timeout: 60_000 },
      );
      await idle(page);
      await latest(page);
      await away();
      await shot('queue-sent', 'Send pressed: the three went, in order');
      await resize(app, 720, 600);
      size = '720';
      await settle(page, 700);
      await three();
      await away();
      await shot('queue-three', 'three queued at 720x600');
      await stop();
      await away();
      await shot('queue-held', 'after Stop at 720x600');
      await clear();
      await resize(app, 1280, 800);
      size = '1280';
      await settle(page, 700);

      // ── A routine whose last run still waits for the person ────────────────
      await send(page, w.suggest);
      const offer = page.locator('[data-proposal][data-kind="routine"][data-state="open"]');
      await offer.waitFor({ timeout: 30_000 });
      await idle(page);
      await offer.locator('[data-action="accept"]').click();
      await details(true);
      const routines = await section('routines');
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
      await openScout();
      await details(true);
      const again = await section('routines');
      await again.locator('.ag-routine-last[data-outcome="skipped"]').waitFor({ timeout: 30_000 });
      await section('routines');
      await away();
      await shot('skipped-fire', 'a fire skipped: the schedule, then the skip with its reason');
      await shot('skipped-fire-part', 'the Routines card alone, its label whole', again);
      await leave();

      // ── The tool's own mode that asks nothing sets the level ───────────────
      const store = new DatabaseSync(join(dataDir, 'complot.db'));
      try {
        store
          .prepare(
            "UPDATE agents_agents SET controls = json_set(controls, '$.access', 'never-ask', '$.reach', 'everywhere') WHERE name = 'Scout'",
          )
          .run();
      } finally {
        store.close();
      }
      ({ app, page } = await launchApp({ dataDir, settings, env, switches }));
      await openScout();
      await details(true);
      const lifted = await section('permission');
      await lifted.locator('[data-lifted]').waitFor();
      await away();
      await shot('level-lifted', "Permission set by the tool's own pair of modes that ask nothing");
      await shot('level-lifted-part', 'the Permission card alone, set by the tool', lifted);
      await small('level-lifted', 'Permission set by the tool at 720x600', false);
      // Its one quiet control: to the tool's own mode, where it is changed.
      await section('permission');
      await lifted.locator('[data-action="change-mode"]').click();
      await settle(page, 900);
      const landed = await page.evaluate(
        () => (document.activeElement as HTMLElement | null)?.dataset.control ?? null,
      );
      if (landed !== 'access') throw new Error(`Change landed on ${landed}`);
      await away();
      await shot('level-lifted-change', "Change pressed: the tool's own mode, in view and focused");

      // ── The marks of the three cards, from the cards' own page ─────────────
      await page.evaluate(() => {
        window.location.hash = '#/dev/thread/requests';
      });
      await page.waitForSelector('.th-request[data-type="plan"]');
      await settle(page, 700);
      for (const type of ['approval', 'question', 'plan'] as const) {
        const one = page.locator(`.th-request[data-type="${type}"]`).first();
        await one.scrollIntoViewIfNeeded();
        await settle(page, 300);
        await shot(`card-${type}`, `the ${type} card: its mark in the badge`, one);
      }
      await marks();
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
