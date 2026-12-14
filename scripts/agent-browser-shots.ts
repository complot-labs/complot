/**
 * The agent's computer in the Agents section, pictured from the real built
 * app with the demo tool and local pages this script serves on 127.0.0.1:
 * the Browser tab's one card with no page, one page, five pages, the agent
 * acting, a page that failed, a page that asks the person to sign in and a
 * page in the person's hands; the page large with its conversation hidden
 * (the field floats under it) and beside it (shown with the head's switch),
 * the divider being dragged, an ask said on the page with the conversation
 * hidden; at 720 the head switches between the page and the conversation;
 * the exchange that floats over the page after a send from the field under
 * it (just sent, the answer arriving, finished, a long one cut, queued,
 * stepped back to one line, a second send fading the first in two frames);
 * the side panel dragged as wide as it goes; then the state beside the
 * agent's name in the header of its conversation. The large view holds the
 * real page, a native view a picture of the app's own page leaves out:
 * those are pictures of the window as the screen shows it. Dark and light,
 * English and Spanish, 1280×800 and 720×600. Throwaway data in `.tmp/`;
 * nothing leaves this computer.
 *
 *   node scripts/agent-browser-shots.ts --out <folder> [--no-build]
 *        [--theme dark|light] [--language en|es] [--width 1280|720]
 *
 * Pictures are named `<name>-<theme>-<language>-<width>.png`; `index.txt` in
 * the folder says what each one should show.
 */
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    theme: { type: 'string' },
    language: { type: 'string' },
    width: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  console.error('Missing --out <folder>');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);

// ------------------------------------------------------------------ pages

const page = (title: string | null, body: string, style = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8">${title === null ? '' : `<title>${title}</title>`}
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1d2433;background:#fbfaf7}
header{padding:28px 48px 20px;border-bottom:1px solid #e6e2d8}main{padding:24px 48px}
h1{font-size:34px;line-height:1.15;margin:0 0 6px}h2{font-size:20px;margin:24px 0 8px}p{margin:0 0 12px;max-width:720px}
.muted{color:#6b7280}${style}</style></head><body>${body}</body></html>`;

const PAGES: Record<string, string> = {
  '/planting.html': page(
    'Spring planting schedule',
    `<header><p class="muted">Field notes · Allotment 14</p><h1>Spring planting schedule</h1></header>
<main><h2>March</h2><p>Sow broad beans and early peas under cover. Prepare the beds with two
barrows of compost each; the north bed still holds water after rain.</p>
<h2>April</h2><p>Potatoes go in once the soil is warm to the touch. Thin the carrots to a
finger's width and net them against the fly.</p><div class="row"><span style="background:#7fb069"></span>
<span style="background:#e6aa68"></span><span style="background:#ca3c25"></span><span style="background:#1d3a2f"></span></div>
<h2>May</h2><p>Plant out tomatoes and squash after the last frost.</p></main>`,
    '.row{display:flex;gap:10px;margin:18px 0}.row span{flex:1;height:70px;border-radius:10px}',
  ),
  '/shop.html': page(
    'Garden tools · Hand trowels and pruners',
    `<header><h1>Garden tools</h1><p class="muted">Hand trowels, pruners and gloves</p></header>
<main><div class="grid">
<div><i style="background:#d9c5a0"></i><b>Hand trowel</b><span>€14</span></div>
<div><i style="background:#9bb7a0"></i><b>Bypass pruner</b><span>€32</span></div>
<div><i style="background:#c7a3a0"></i><b>Kneeling pad</b><span>€19</span></div>
<div><i style="background:#a3b4c7"></i><b>Watering can</b><span>€27</span></div>
<div><i style="background:#c9c19b"></i><b>Twine, 100 m</b><span>€6</span></div>
<div><i style="background:#b0a3c7"></i><b>Work gloves</b><span>€12</span></div>
</div><button id="cart">Add to cart</button></main>`,
    `.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.grid div{display:flex;flex-direction:column;gap:4px}
.grid i{display:block;height:120px;border-radius:12px}.grid span{color:#6b7280}
button{margin-top:22px;font:inherit;padding:10px 18px;border-radius:999px;border:0;background:#1d3a2f;color:#fff}`,
  ),
  '/report.html': page(
    'Quarterly report: revenue by region for the third quarter of 2026, draft for the board review',
    `<header><p class="muted">Draft · for review</p><h1>Revenue by region, third quarter</h1></header>
<main><div class="bars"><div style="height:62%"></div><div style="height:88%"></div><div style="height:45%"></div>
<div style="height:71%"></div><div style="height:96%"></div><div style="height:58%"></div></div>
<p>North grew fastest; the south held level. The west's second month was the strongest of the year.</p>
<table><tr><th>Region</th><th>Q2</th><th>Q3</th></tr><tr><td>North</td><td>4.1</td><td>5.3</td></tr>
<tr><td>South</td><td>3.8</td><td>3.9</td></tr><tr><td>West</td><td>2.9</td><td>3.6</td></tr></table></main>`,
    `.bars{display:flex;align-items:flex-end;gap:16px;height:200px;margin:8px 0 20px;padding:12px;background:#f1eee6;border-radius:12px}
.bars div{flex:1;background:#3f6fb5;border-radius:8px 8px 0 0}table{border-collapse:collapse}td,th{padding:6px 18px 6px 0;text-align:left}`,
  ),
  '/list.html': page(
    null,
    `<main><h2>Seeds to order</h2><ul><li>Broad bean, Aquadulce</li><li>Pea, Kelvedon Wonder</li>
<li>Carrot, Nantes 2</li><li>Beetroot, Boltardy</li><li>Squash, Crown Prince</li></ul></main>`,
  ),
  '/weather.html': page(
    'Weather this week',
    `<header><h1>18° and clearing</h1><p class="muted">Light wind from the west</p></header>
<main><div class="days"><div>Mon<b>18°</b></div><div>Tue<b>16°</b></div><div>Wed<b>14°</b></div>
<div>Thu<b>17°</b></div><div>Fri<b>19°</b></div></div></main>`,
    `body{background:linear-gradient(180deg,#cfe3f7,#fbfaf7 60%)}.days{display:flex;gap:12px}
.days div{flex:1;padding:16px;border-radius:14px;background:#ffffffb0;display:flex;flex-direction:column;gap:6px}.days b{font-size:26px}`,
  ),
  '/signin.html': page(
    'Sign in · Garden tools',
    `<main style="display:grid;place-items:center;min-height:90vh"><form class="box"><h2>Sign in</h2>
<label>Email<input type="email"></label><label>Password<input type="password"></label><button type="button">Sign in</button></form></main>`,
    `.box{display:flex;flex-direction:column;gap:12px;width:340px;padding:28px;border-radius:16px;background:#fff;box-shadow:0 10px 30px #0001}
input{display:block;width:100%;font:inherit;padding:8px 10px;border:1px solid #d4d0c6;border-radius:8px;margin-top:4px}
button{font:inherit;padding:10px;border-radius:999px;border:0;background:#1d3a2f;color:#fff}`,
  ),
};

async function serve(): Promise<{ origin: string; closedOrigin: string; close(): Promise<void> }> {
  const server: Server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const body = PAGES[path];
    if (body === undefined) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  // A port that was open a moment ago and is not any more: a page there is refused.
  const gone = createServer();
  await new Promise<void>((done) => gone.listen(0, '127.0.0.1', done));
  const closedPort = (gone.address() as AddressInfo).port;
  await new Promise<void>((done) => gone.close(() => done()));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    closedOrigin: `http://127.0.0.1:${closedPort}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

// ---------------------------------------------------------------- helpers

const room = '.ag-room';
const stage = '.ag-cs';

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setContentSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

async function settle(p: Page, ms = 450): Promise<void> {
  await p.waitForTimeout(ms);
  await p.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  );
}

async function idle(p: Page, timeout = 90_000): Promise<void> {
  await p.waitForSelector(`${room}[data-busy]`, { state: 'detached', timeout });
}

async function send(p: Page, text: string): Promise<void> {
  // A narrow window lays the side panel over the conversation: it steps aside to be written to.
  if (await p.evaluate(() => window.innerWidth < 900)) await browserPanel(p, false);
  await p.locator(`${room} .composer-editor`).click();
  await p.keyboard.insertText(text);
  await p.keyboard.press('Enter');
  await p.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 });
}

async function stop(p: Page): Promise<void> {
  await p
    .locator(`${room} button[aria-label="Stop"], ${room} button[aria-label="Detener"]`)
    .first()
    .click();
  await idle(p, 60_000);
}

/** Stops the agent from the field in the large view, the floating one or the column's. */
async function stopIn(p: Page, scope: string): Promise<void> {
  const button = p
    .locator(`${scope} button[aria-label="Stop"], ${scope} button[aria-label="Detener"]`)
    .first();
  if ((await button.count()) > 0) await button.click();
  await idle(p, 60_000);
}

const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;

/** The browser panel's toggle pressed or not. */
async function browserPanel(p: Page, open: boolean): Promise<void> {
  const toggle = p.locator('[data-control="browser"]');
  if (((await toggle.getAttribute('aria-pressed')) === 'true') !== open) {
    // Laid over the conversation in a narrow window, it covers its own toggle: it closes itself.
    const sheet = p.locator('.shell-split[data-sheet] .shell-panel-head > button');
    if (!open && (await sheet.count()) > 0) await sheet.last().click();
    else await toggle.click();
  }
  await settle(p, 400);
}

/** The card has its picture (or says why it has none). */
async function thumbShown(p: Page): Promise<void> {
  await p
    .waitForFunction(
      () => {
        const card = document.querySelector('.ag-card');
        if (card === null) return false;
        const state = card.getAttribute('data-state');
        if (state === 'failed' || state === 'crashed') return true;
        const box = card.querySelector<HTMLElement>('[data-thumb="shown"]');
        const img = box?.querySelector('img');
        if (box == null || img == null) return false;
        // The picture taken for the card's size now, not one from before it grew.
        return img.getBoundingClientRect().width >= box.getBoundingClientRect().width - 2;
      },
      undefined,
      { timeout: 20_000 },
    )
    .catch(() => say('    (the card had no picture yet)'));
}

/** The card on the page it shows now. */
async function cardOn(p: Page, title: string): Promise<void> {
  await p.waitForSelector(`.ag-card .ag-card-title:text-is("${title}")`, { timeout: 30_000 });
}

/** Opens the large view from the card. */
async function openLarge(p: Page): Promise<void> {
  await browserPanel(p, true);
  await p.locator('.ag-card').click();
  await p.locator(stage).waitFor();
}

/** The conversation in the large view: on screen or not (beside, or switched to the front). */
async function chat(p: Page, shown: boolean): Promise<void> {
  const toggle = p.locator(`${stage} [data-action="toggle-chat"]`);
  if (((await toggle.getAttribute('aria-pressed')) === 'true') !== shown) await toggle.click();
  await p.locator(`${stage} .ag-cs-chat`).waitFor({ state: shown ? 'visible' : 'detached' });
}

// ------------------------------------------------------------------ pictures

const SIZES = [
  [1280, 800],
  [720, 600],
] as const;
const WORDS = {
  en: {
    name: 'Scout',
    role: 'Looks things up on the web',
    sent: 'Thanks, keep going',
    // The demo tool's plain answer, and its long one (a plan, then forty lines).
    ask: 'What does the April section say?',
    long: 'Make a plan for the beds',
  },
  es: {
    name: 'Scout',
    role: 'Busca cosas en la web',
    sent: 'Gracias, sigue',
    ask: '¿Qué dice la sección de abril?',
    long: 'Haz un plan para los bancales',
  },
} as const;
/** The demo tool's pause between stream deltas: slow enough to picture an answer arriving. */
const PACE_MS = '200';

const indexFile = join(out, 'index.txt');
const site = await serve();
const work = mkdtempSync(join(ROOT, '.tmp', 'agent-browser-shots-'));

try {
  for (const theme of ['dark', 'light'] as const) {
    if (values.theme !== undefined && values.theme !== theme) continue;
    for (const language of ['en', 'es'] as const) {
      if (values.language !== undefined && values.language !== language) continue;
      for (const [width, height] of SIZES) {
        if (values.width !== undefined && Number(values.width) !== width) continue;
        const tag = `${theme}-${language}-${width}`;
        const wide = width >= 1280;
        say(`${tag}`);
        const { app, page: p } = await launchApp({
          dataDir: join(work, tag),
          settings: {
            'appearance.theme': theme,
            'general.language': language,
            'workspace.section': 'agents',
          },
          env: { COMPLOT_TEST_DEMO_PACE_MS: PACE_MS },
        });
        const errors: string[] = [];
        p.on('pageerror', (error) => errors.push(error.message));
        const shot = async (name: string, what: string, clip?: string): Promise<void> => {
          await settle(p);
          const file = `${name}-${tag}.png`;
          if (clip === undefined) {
            await p.screenshot({ path: join(out, file) });
          } else {
            const box = await p.locator(clip).first().boundingBox();
            if (box === null) throw new Error(`nothing to clip: ${clip}`);
            await p.screenshot({
              path: join(out, file),
              clip: { x: box.x, y: box.y, width: box.width, height: box.height },
            });
          }
          appendFileSync(indexFile, `${file}  ${what}\n`);
          say(`  ${file}`);
        };
        /**
         * The window as the screen shows it: the page large is a native view, which a picture
         * of the app's own page leaves out.
         */
        const windowShot = async (name: string, what: string, ms = 600): Promise<void> => {
          await settle(p, ms);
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
          if (png === null) {
            say(`  ${name}: the window could not be captured; the page view is missing`);
            await shot(name, what);
            return;
          }
          const file = `${name}-${tag}.png`;
          writeFileSync(join(out, file), Buffer.from(png, 'base64'));
          appendFileSync(indexFile, `${file}  ${what}\n`);
          say(`  ${file} (window)`);
        };
        try {
          await resize(app, width, height);
          await p.waitForSelector('.ag-starts[data-ready]');
          await p.locator('[data-action="new-agent"]').first().click();
          const form = p.locator('[data-form="create-agent"]');
          await form.locator('input').first().fill(WORDS[language].name);
          await form.locator('input').nth(1).fill(WORDS[language].role);
          await form.locator('textarea').first().fill('Be brief.');
          // Sent as the form, not by its button: at 720 x 600 the dialog runs past the window's foot.
          await form.evaluate((element) => (element as HTMLFormElement).requestSubmit());
          await p.waitForSelector(`.ag-head-name:text-is("${WORDS[language].name}")`);
          await p.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
          await idle(p);

          // ---- the one card
          await browserPanel(p, true);
          await p.mouse.move(4, 4);
          await shot(
            'computer-empty',
            'The Browser tab of an agent with no page open: the empty state as before, one quiet line; only + in the panel head (no expand control any more)',
          );

          await send(p, call('tabs', { action: 'new', url: `${site.origin}/planting.html` }));
          await idle(p);
          await browserPanel(p, true);
          await cardOn(p, 'Spring planting schedule');
          await thumbShown(p);
          await p.mouse.move(4, 4);
          await shot(
            'computer-one',
            'One page: one card the panel’s width (at most 640 px), the page’s picture sharp, cut from its top left, edged by a hairline; under it one line, the page’s icon and title; no count, no close control, no host line',
          );
          await p.locator('.ag-card').hover();
          await shot(
            'computer-one-hover',
            'The card under the pointer: a small Open pill in the middle of its picture, its edge a step stronger; nothing that closes',
          );
          await p.mouse.move(4, 4);

          await send(
            p,
            [
              call('tabs', { action: 'new', url: `${site.origin}/shop.html` }),
              call('tabs', { action: 'new', url: `${site.origin}/report.html` }),
              call('tabs', { action: 'new', url: `${site.origin}/list.html` }),
              call('tabs', { action: 'new', url: `${site.origin}/weather.html` }),
            ].join('\n'),
          );
          await idle(p);
          await browserPanel(p, true);
          await cardOn(p, 'Weather this week');
          await thumbShown(p);
          await p.mouse.move(4, 4);
          await shot(
            'computer-five',
            'Five pages, still one card: the page it opened last (Weather this week) and, at the end of the line under it, "4 more pages" in the quiet ink',
          );

          const shop = await (async () => {
            // The shop's id, from its tab in the large view.
            await openLarge(p);
            const id =
              (await p
                .locator(`${stage} .ag-cs-tab`, { hasText: 'Garden tools' })
                .getAttribute('data-tab')) ?? '';
            await p.locator(`${stage} [data-action="back-to-chat"]`).click();
            return id;
          })();
          await send(
            p,
            [
              call('scroll', { direction: 'down', amount: 200, tabId: shop }),
              call('wait', { ms: 45_000, tabId: shop }),
            ].join('\n'),
          );
          await browserPanel(p, true);
          await p.waitForSelector('.ag-card[data-driven]', { timeout: 30_000 });
          await thumbShown(p);
          await p.mouse.move(4, 4);
          await shot(
            'computer-acting',
            wide
              ? 'The agent at work on another page: the card cut to the shop at once (no slide), its edge in the working color and a working dot after its title, "4 more pages"; the header says Working'
              : 'The agent at work, the panel a sheet over the conversation: the card on the shop with the working edge and dot, "4 more pages"',
          );

          // ---- large, the conversation hidden, then beside it
          await openLarge(p);
          await p.locator(`${stage} .ag-cs-tab[data-driven]`).waitFor({ timeout: 20_000 });
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-hidden-working',
            wide
              ? 'The page large while the agent works, its conversation hidden: the switch for the conversation at the start of the head (not pressed), the face and the name centred (no state badge: the pill says it), Back to chat at the end; only whole tabs, each with its icon and name, the rest in "N more"; the real page; the pill with what it does and Take over; the field floating under it'
              : 'At 720 the large view shows one thing at a time and takes the whole width (the roster gives way until Back to chat): the page at its full layout, the conversation switch at the start of the head, the pill and the floating field under the page',
          );
          await p.locator(`${stage} .ag-cs-dock .composer-editor`).click();
          await p.keyboard.insertText(WORDS[language].sent);
          await p.keyboard.press('Enter');
          await p.locator(`${stage} .ag-cs-exchange [data-who="queue"]`).waitFor();
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-exchange-queued',
            'Sent from the floating field while the agent works: the layout as it was (no column, the field under the page); over the page’s foot the message just sent and under it, in one quiet line, Queued with Send now; the pill under it still says what the agent does; the page not moved or narrowed, only its foot covered',
          );
          if (wide) {
            // The column only from the head's switch.
            await chat(p, true);
            await settle(p, 800);
            await p.mouse.move(4, 4);
            await windowShot(
              'stage-column-working',
              'The head’s switch showed the conversation on the left (about 380 px), the same bubbles and the field at its foot, one hairline between it and the page; the page on the right, the larger part (never under 560 px); no floating field and no floating exchange (the column says the same); the switch, a conversation glyph, drawn pressed',
            );
          }
          if (!wide) {
            await chat(p, true);
            // The message just sent waits behind the running turn: its list opened, it is seen.
            await p.locator(`${stage} .ag-cs-chat .th-status-word[aria-expanded]`).click();
            await p.mouse.move(4, 4);
            await windowShot(
              'stage-narrow-chat',
              'At 720 the switch brings the conversation to the front, the whole width under the same head: the message just sent, waiting behind the running turn, listed over the field; Escape or the switch goes back to the page',
            );
            await chat(p, false);
          } else {
            const grip = p.locator(`${stage} .ag-cs-grip [role="separator"]`);
            const at = await grip.boundingBox();
            const x = (at?.x ?? 0) + (at?.width ?? 0) / 2;
            const y = (at?.y ?? 0) + 260;
            await p.mouse.move(x, y);
            await p.mouse.down();
            for (let step = 1; step <= 8; step++) await p.mouse.move(x + step * 12, y);
            await windowShot(
              'stage-column-drag',
              'The divider dragged to the right (about 100 px asked; it stops where the page keeps 560 px): the page holds its size behind its still picture, cut at the right by the box (never squeezed or stretched), square like the live page, and is resized once when the divider is let go',
              300,
            );
            await p.mouse.up();
            await p.mouse.move(4, 4);
            await windowShot(
              'stage-column-widest',
              'Let go: the column stopped where the page keeps its least width, 560 px between the hairlines; the page in its full layout, no scrollbar of its own',
            );
          }
          await p.locator(`${stage} .ag-cs-pill [data-action="take-over"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor();
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-column-held',
            wide
              ? 'Taken over with the conversation beside the page: the page’s controls are buttons, the address a field; only whole tabs, the pages with no room in "N more" after them, then +; a page with no title named by its site, and by its path’s last part beside another on the same site, cut in the middle; the pill says You are in control with Hand back, said once (the column under the conversation does not say it again, and no step keeps counting there)'
              : 'Taken over at 720: the page in front, its controls buttons, only whole tabs with "N more" and + after them, the pill You are in control with Hand back',
          );

          // ---- the card while the person holds the page
          await p.locator(`${stage} [data-action="back-to-chat"]`).click();
          await browserPanel(p, true);
          await p.mouse.move(4, 4);
          await thumbShown(p);
          await shot(
            'computer-held',
            wide
              ? 'The page in the person’s hands: the card shows it, with a hand after its title, as the agent sees it (the large view gave the page its own size back: its full layout, no scrollbar of its own); the conversation says the agent waits'
              : 'The page in the person’s hands, the panel a sheet over the conversation at 720: the card shows it at the agent’s size, a hand after its title',
          );
          await openLarge(p);
          await p.locator(`${stage} [data-action="hand-back"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor({ state: 'detached' });
          await stopIn(p, stage);
          await p.locator(`${stage} [data-action="back-to-chat"]`).click();

          // ---- a page that failed
          await send(p, call('tabs', { action: 'new', url: `${site.closedOrigin}/` }));
          await idle(p);
          await browserPanel(p, true);
          await p.waitForSelector('.ag-card[data-state="failed"]', { timeout: 30_000 });
          const failed = (await p.locator('.ag-card').getAttribute('data-tab')) ?? '';
          await p.mouse.move(4, 4);
          await shot(
            'computer-failed',
            'The page it opened last failed to load: where the picture would be, why in words with a red mark and the one thing to do, Try again; under it the page called by its site (the address it tried) in the quiet ink, never "Untitled page"; "5 more pages"',
          );

          // ---- a page that asks the person to sign in
          await send(
            p,
            call('ask_person', {
              reason:
                language === 'en'
                  ? 'Please sign in to the garden shop for me.'
                  : 'Por favor, inicia sesión en la tienda por mí.',
              tabId: shop,
            }),
          );
          await p.waitForSelector('.ag-takeover', { timeout: 20_000 });
          await browserPanel(p, true);
          await p.waitForSelector('.ag-card[data-state="asks"]', { timeout: 20_000 });
          await p.waitForTimeout(1200);
          await p.mouse.move(4, 4);
          await shot(
            'computer-asks',
            wide
              ? 'It asks the person to take the shop over: the card cut to the shop at once, at the agent’s size, its edge and dot in the warning color; the request itself in the conversation, above the field, without a second picture of the page'
              : 'It asks the person to take the shop over; at 720 the panel is a sheet over the conversation, so the card says what is asked, in the agent’s words, under the shop’s name (one or two lines), with the warning edge and dot',
          );
          await openLarge(p);
          await chat(p, true);
          await p
            .locator(wide ? `${stage} .ag-cs-pill[data-asks]` : `${stage} .ag-cs-chat .ag-takeover`)
            .waitFor();
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-asks-column',
            wide
              ? 'The page that asks, large, with the conversation beside it: the reason said once, on the pill under the page, one line, with Not now and Take over; the conversation does not repeat the take-over card for the page in view; the page 560 px or wider'
              : 'At 720 with the conversation in front: the request card in the conversation with the page’s picture and Take over, since the page is not on screen',
          );
          await chat(p, false);
          await p.locator(`${stage} .ag-cs-pill[data-asks]`).waitFor();
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-asks-hidden',
            'The same ask with the conversation hidden: the pill says the reason in one line (cut at its end only where the room is short), with Not now and Take over as the primary action; the page keeps its height',
          );
          await p.locator(`${stage} .ag-cs-pill[data-asks] button`).first().click();
          await p.locator(`${stage} .ag-cs-pill[data-asks]`).waitFor({ state: 'detached' });
          await idle(p);

          // ---- a question, with the conversation hidden
          await p.locator(`${stage} .ag-cs-dock .composer-editor`).click();
          await p.keyboard.insertText('I have a question for you.');
          await p.keyboard.press('Enter');
          await p.waitForSelector(`${stage} .ag-cs-pill[data-waits]`, { timeout: 20_000 });
          await chat(p, false);
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-question-hidden',
            'It waits for an answer while the conversation is hidden: the head shows the face and the name only; the message just sent floats over the page’s foot, and the ask is on the pill under it (never only in the exchange): the question’s own first words, with Answer, seen without leaving the page',
          );
          await p.locator(`${stage} [data-action="show-ask"]`).click();
          await p.locator(`${stage} .ag-cs-chat .th-request`).waitFor({ timeout: 10_000 });
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-question-column',
            wide
              ? 'Answer opened the conversation beside the page: the question card at its end, answered there as in the room; the pill says only that it waits for an answer (the card beside it says the question), with Answer, which goes to the card, never Take over; the page 560 px or wider'
              : 'Answer brought the conversation to the front at 720: the question card at its end',
          );
          const question = p.locator(`${stage} .ag-cs-chat .th-request`);
          await question
            .locator('[role="radio"], label')
            .first()
            .click()
            .catch(() => undefined);
          await question.locator('.th-request-actions button').first().click();
          await idle(p);

          // ---- the exchange over the page: the column hidden again, the page in front
          await chat(p, false);
          const exchange = `${stage} .ag-cs-exchange`;
          await p.locator(`${stage} .ag-cs-dock .composer-editor`).click();
          await p.keyboard.insertText(WORDS[language].ask);
          await p.keyboard.press('Enter');
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-exchange-sent',
            'Just sent from the floating field: the page’s lower edge, a hairline, already where it stays for this exchange; under it the stage’s own surface and a glass card exactly the field’s width, at its full height from the send: the message in the quieter ink after an arrow and room for the answer; nothing back yet (the pill under it says what the agent does, and the head only shows the face and the name); the page not moved or resized; no column',
            50,
          );
          await p.locator(`${exchange} [data-who="agent"]`).waitFor({ timeout: 20_000 });
          await windowShot(
            'stage-exchange-streaming',
            'The answer arriving: under the message, the agent’s face and the first words of its answer as they stream inside the card, which keeps the height it took at the send; the page’s edge where it was; the page and the field where they were',
            50,
          );
          await idle(p);
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-exchange-done',
            'The answer finished: the lines the room gives (four in a tall window, two at 720 × 600, the page keeping about two thirds of its height), plain words, the code left out, cut at a line’s end with no mark, and Whole answer at the end of the last line, which opens the conversation beside the page at this answer; it stays whole for 8 s, longer while the pointer is on it',
          );
          await p.waitForSelector(`${exchange}[data-phase="quiet"]`, { timeout: 20_000 });
          await windowShot(
            'stage-exchange-quiet',
            'Stepped back 8 s after the answer ended: one quiet line, the face, the answer’s first words and a small upward chevron that says it opens again, as wide as its words; the page’s edge moved down once, to just over that line; under the pointer or on a click the whole exchange comes back',
          );
          // A second send while the first is whole (brought back under the pointer, which stays
          // on it): its words leave first, then the new ones come. The fade is stretched for the
          // picture (8 s, as long as the timer that ends it) and held where the words are at half
          // their ink (early in it: the fade eases out).
          await p.hover(exchange);
          await p.waitForSelector(`${exchange}[data-phase="full"]`);
          await p.evaluate(() => {
            document.documentElement.style.setProperty('--dur-swap', '8000ms');
            document.documentElement.style.setProperty('--dur-exit', '8000ms');
          });
          await p.locator(`${stage} .ag-cs-dock .composer-editor`).focus();
          await p.keyboard.insertText(WORDS[language].long);
          await p.keyboard.press('Enter');
          await p.locator(`${exchange} .ag-cs-x[data-leaving]`).waitFor();
          await p.evaluate(() => {
            const leaving = document.querySelector('.ag-cs-exchange .ag-cs-x[data-leaving]');
            const fade = leaving
              ?.getAnimations()
              .find((one) => (one as CSSAnimation).animationName === 'ag-cs-x-out');
            if (leaving == null || fade === undefined) return;
            fade.pause();
            let low = 0;
            let high = 8000;
            for (let step = 0; step < 24; step++) {
              const middle = (low + high) / 2;
              fade.currentTime = middle;
              if (Number(getComputedStyle(leaving).opacity) > 0.5) low = middle;
              else high = middle;
            }
            fade.currentTime = (low + high) / 2;
          });
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-exchange-second-a',
            'A second send, the fade held where the first exchange’s words are at half their ink (frame held for the picture): those words alone in the card; the new message is not drawn yet (it comes once the old words are gone, after a key as after a click); the card the same height, nothing slides',
            50,
          );
          await p.evaluate(() => {
            for (const animation of document.getAnimations()) {
              const name = (animation as CSSAnimation).animationName ?? '';
              if (name.startsWith('ag-cs-x')) animation.finish();
            }
            document.documentElement.style.removeProperty('--dur-swap');
            document.documentElement.style.removeProperty('--dur-exit');
          });
          await p.locator(`${exchange} .ag-cs-x[data-leaving]`).waitFor({ state: 'detached' });
          await windowShot(
            'stage-exchange-second-b',
            'The second send, done: only the new message (and its answer beginning), the first one gone; one exchange at a time; the card and the page’s edge where they were',
            50,
          );
          await p.locator(`${exchange} [data-action="whole-answer"]`).waitFor({ timeout: 30_000 });
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-exchange-long',
            'A long answer: the lines the room gives and no more, cut at a line’s end with no mark, Whole answer at the end of the last line; the card never grows past its height, the page above it whole',
          );
          // The whole answer: the conversation beside the page (in front of it at 720), at that
          // answer; the large view stays.
          await p.locator(`${exchange} [data-action="whole-answer"]`).click();
          await p.locator(`${stage} .ag-cs-chat`).waitFor();
          await settle(p, 600);
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-exchange-whole',
            wide
              ? 'Whole answer opened the conversation beside the page, as the head’s switch does, at that answer: the message sent and the answer under it in view, the page still large beside it; the exchange gone, the column says the same'
              : 'At 720 Whole answer brought the conversation to the front, as the head’s switch does there, at that answer: the answer in view (while it is still written the view follows its last line, so the message above it can be out of view); the switch goes back to the page',
          );
          await chat(p, false);
          await stopIn(p, stage);
          await p.keyboard.press('Escape');
          if ((await p.locator(stage).count()) > 0) await p.keyboard.press('Escape');
          await p.locator(stage).waitFor({ state: 'detached' });

          // ---- the side panel as wide as it goes: the room keeps a width it reads at. In a
          // window wide enough for the card's largest, on a page that loaded.
          if (wide) {
            await send(p, call('navigate', { url: `${site.origin}/planting.html`, tabId: failed }));
            await idle(p);
            await resize(app, 1600, 900);
            await browserPanel(p, true);
            await cardOn(p, 'Spring planting schedule');
            await p.locator('[data-section="agents"] .shell-panel-grip').focus();
            await p.keyboard.press('End');
            await p.mouse.move(4, 4);
            await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            await thumbShown(p);
            await shot(
              'panel-widest',
              'In a window 1600 px wide, the side panel dragged as wide as it goes: it stops where the conversation keeps its least width, the header, the bubbles and the field still read whole; the card at its largest, 640 px, on a page that loaded, its picture taken at that size, sharp, never enlarged',
            );
            await p.locator('[data-section="agents"] .shell-panel-grip').focus();
            await p.keyboard.press('Enter');
            await resize(app, width, height);
          }

          // The state beside the name, with the panel closed.
          await browserPanel(p, false);
          const head = '.ag-head';
          // A settled frame: the face at work (eyes along the lines), not the dots it thinks with
          // between steps. One long step on the shop's page keeps it at work for the picture (the
          // turn that looks at pictures thinks while it holds).
          await send(p, call('wait', { ms: 45_000, tabId: shop }));
          await p.waitForSelector('.ag-head-state[data-state="working"]');
          await p.waitForSelector(`${head} .chr[data-form="body"]:not([data-state="thinking"])`, {
            timeout: 20_000,
          });
          await settle(p, 600);
          await p.waitForSelector(`${head} .chr[data-form="body"]:not([data-state="thinking"])`, {
            timeout: 1000,
          });
          await shot(
            'header-working',
            'The header: name, Working in the working color at 4.5:1 or better on its chip, the role (review: light badges under 4.5:1)',
            head,
          );
          await stop(p);

          await send(p, 'I have a question for you.');
          await p.waitForSelector('.ag-head-state[data-state="waiting"]', { timeout: 20_000 });
          await shot(
            'header-waiting',
            'The header: Waiting for you, in the warning color at 4.5:1 or better on its chip (review: light badges under 4.5:1)',
            head,
          );
          const request = p.locator('.th-request');
          await request
            .locator('.th-request-option, [role="radio"], label')
            .first()
            .click()
            .catch(() => undefined);
          await request.locator('.th-request-actions button').first().click();
          await idle(p);

          await p.locator('[data-control="details"]').click();
          await p
            .locator('[data-section="danger"]')
            .evaluate((element) => element.scrollIntoView({ block: 'start' }));
          await p.locator('[data-action="pause"]').click();
          // The panel closes itself (in a narrow window it lies over the header's toggles).
          await p.locator('.shell-panel-head > button').last().click();
          await p.waitForSelector('.ag-head-state[data-state="paused"]');
          await p.mouse.move(4, 4);
          await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await shot(
            'header-paused',
            'The header: Paused, neutral; the Browser and Details toggles at rest, neither drawn pressed (review: Details drawn pressed)',
            head,
          );
          await p.locator(`${room} .ag-paused [data-action="resume"]`).click();
          await p.waitForSelector('.ag-head-state', { state: 'detached' });

          await send(p, 'This one will fail.');
          await p.waitForSelector('.ag-head-state[data-state="failed"]', { timeout: 30_000 });
          // The character passes through a moment of dismay before it settles with its mark.
          await p.waitForSelector(`${head} .chr-bang`, { timeout: 10_000 });
          await shot(
            'header-failed',
            'The header: Failed, in red at 4.5:1 or better on its chip; the character carries the red mark of failure at its corner (review: light badges under 4.5:1; no red mark on the character)',
            head,
          );

          await send(p, 'limit reached');
          await p.waitForSelector('.ag-head-state[data-state="limited"]', { timeout: 30_000 });
          await shot(
            'header-limited',
            'The header: the plan limit, in the warning color at 4.5:1 or better on its chip (review: light badges under 4.5:1; the same warning chip as Waiting)',
            head,
          );
        } catch (error) {
          await p.screenshot({ path: join(out, `failed-${tag}.png`) }).catch(() => undefined);
          throw error;
        } finally {
          if (errors.length > 0) say(`  page errors: ${errors.join(' | ')}`);
          const host = await hostPid(app).catch(() => undefined);
          await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
          await app.close().catch(() => undefined);
          await untilGone(host);
        }
      }
    }
  }
} finally {
  await site.close();
  removeDir(work);
}
