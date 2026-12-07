/**
 * The agent's browser in the Agents section, pictured from the real built app
 * with the demo tool and local pages this script serves on 127.0.0.1: the
 * Browser tab with no page, one card (and under the pointer), three (one
 * being driven) and many (a long title, a page without a title, a page that
 * failed); a page opened large while the agent works and after Take over,
 * with one page and with three; the agent asking the person to take a page
 * over; then the state beside the agent's name in the header of its
 * conversation (working, waiting, paused, failed, at its plan limit). The
 * large view holds the real page, a native view a picture of the app's own
 * page leaves out: those are pictures of the window as the screen shows it. Dark and light, English and Spanish, 1280×800 and
 * 720×600. Throwaway data in `.tmp/`; nothing leaves this computer.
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
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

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

/** Stops the agent from the field under its page. */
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

/** Every card on screen has its picture (or says why it has none). */
async function thumbsShown(p: Page): Promise<void> {
  await p
    .waitForFunction(
      () =>
        [...document.querySelectorAll('.ag-card')].every((card) => {
          const r = card.getBoundingClientRect();
          if (r.bottom < 0 || r.top > window.innerHeight) return true;
          const state = card.getAttribute('data-state');
          if (state === 'failed' || state === 'crashed') return true;
          return card.querySelector('[data-thumb="shown"]') !== null;
        }),
      undefined,
      { timeout: 20_000 },
    )
    .catch(() => say('    (a card had no picture yet)'));
}

/** The card whose title starts with these words. */
const cardOf = (p: Page, title: string) =>
  p.locator('.ag-card', { has: p.locator('.ag-card-title', { hasText: title }) }).first();

const tabIdOf = async (p: Page, title: string): Promise<string> =>
  (await cardOf(p, title).getAttribute('data-tab')) ?? '';

// ------------------------------------------------------------------ pictures

const SIZES = [
  [1280, 800],
  [720, 600],
] as const;
const WORDS = {
  en: { name: 'Scout', role: 'Looks things up on the web' },
  es: { name: 'Scout', role: 'Busca cosas en la web' },
} as const;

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
        say(`${tag}`);
        const { app, page: p } = await launchApp({
          dataDir: join(work, tag),
          settings: {
            'appearance.theme': theme,
            'general.language': language,
            'workspace.section': 'agents',
          },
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
         * The window as the screen shows it: a page in the person's hands is a
         * native view, which a picture of the app's own page leaves out.
         */
        const windowShot = async (name: string, what: string): Promise<void> => {
          await settle(p, 600);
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
          await form.locator('[data-action="create"]').click();
          await p.waitForSelector(`.ag-head-name:text-is("${WORDS[language].name}")`);
          await p.waitForSelector(`${room}[data-busy]`, { timeout: 15_000 }).catch(() => undefined);
          await idle(p);

          // The Browser tab with nothing open.
          await browserPanel(p, true);
          await p.mouse.move(4, 4);
          await shot(
            'browser-empty',
            'The Browser tab of an agent with no page open: one quiet line; + and expand drawn at rest, no hover fill (review: "+" keeps a hover fill)',
          );

          // One page.
          await send(p, call('tabs', { action: 'new', url: `${site.origin}/planting.html` }));
          await idle(p);
          await browserPanel(p, true);
          await p.locator('.ag-card').first().waitFor();
          await thumbsShown(p);
          await p.mouse.move(4, 4);
          await shot(
            'browser-one',
            'One card: the page as a picture drawn pixel for pixel (no browser frame), its title, its host; + and the expand control in the panel head; nothing under the cards, no Activity row (review: the Activity row must go)',
          );
          await p.locator('.ag-card').first().hover();
          await shot(
            'browser-one-hover',
            'The card under the pointer: a small Open pill in the middle of its picture with a hairline edge and no drop shadow, and a close control at its corner (review: the Open pill shadow reads as a smudge)',
          );
          await p.mouse.move(4, 4);

          // That page large, the agent acting on it, then the person holding it.
          const planting = await tabIdOf(p, 'Spring planting');
          await send(
            p,
            [
              call('scroll', { direction: 'down', amount: 240, tabId: planting }),
              call('wait', { ms: 40_000, tabId: planting }),
            ].join('\n'),
          );
          await browserPanel(p, true);
          await p.locator('.ag-card-open').first().click();
          await p.locator(`${stage} .ag-cs-tab[data-driven]`).waitFor({ timeout: 20_000 });
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-one-working',
            'The page large while the agent works: its character, name and Working centred, Back to chat; one tab; back, forward, reload as small quiet glyphs, never brighter than the buttons of stage-one-held, and the address as a plain line of text with its dot, no field (review: the nav row looks the same watched and taken over); the real page, sharp; the pill says "Giving the page a moment…", a working word (review: "Waiting for the page…" beside Working), and Take over; the field to message it, with Stop',
          );
          await p.locator(`${stage} .ag-cs-pill [data-action="take-over"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor();
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-one-held',
            'Taken over: no badge beside the name and no Stop in the field, only the pill says You are in control, with Hand back (review: Working and Stop while the pill says You are in control); the controls are buttons, the address a filled field, + opens a page: plainly not the row of stage-one-working (review: the nav row looks the same)',
          );
          await p.locator(`${stage} [data-action="hand-back"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor({ state: 'detached' });
          await stopIn(p, stage);
          await p.locator(`${stage} [data-action="back-to-chat"]`).click();

          // Three pages, the agent at work on the second: its card is marked.
          await send(
            p,
            [
              call('tabs', { action: 'new', url: `${site.origin}/shop.html` }),
              call('tabs', { action: 'new', url: `${site.origin}/report.html` }),
            ].join('\n'),
          );
          await idle(p);
          await browserPanel(p, true);
          const shop = await tabIdOf(p, 'Garden tools');
          await send(
            p,
            [
              call('scroll', { direction: 'down', amount: 200, tabId: shop }),
              call('wait', { ms: 40_000, tabId: shop }),
            ].join('\n'),
          );
          await browserPanel(p, true);
          await p.waitForSelector('.ag-card[data-driven]', { timeout: 30_000 });
          await thumbsShown(p);
          await p.mouse.move(4, 4);
          await shot(
            'browser-three',
            width >= 1280
              ? 'Three cards in the order they were opened; the one the agent drives has the working color on its edge and a dot before its host; the header says Working; "Using the browser" said once, as the running step: no line under the conversation repeats it (review: said twice); no Activity row (review)'
              : 'Three cards in the order they were opened, the sheet over the conversation (no header shows at 720); the one the agent drives has the working color on its edge and a dot before its host; no Activity row (review: the index promised a header at 720; the Activity row must go). The miniatures at this size are the open owner question on page size',
          );
          await cardOf(p, 'Garden tools').locator('.ag-card-open').click();
          await p.locator(`${stage} .ag-cs-tab[data-driven]`).waitFor({ timeout: 20_000 });
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-three-working',
            'Three tabs, the shop in front and marked as the one the agent acts on; the long title cut at its end; the nav row quiet: glyphs, the address a plain line (review: the nav row looks the same watched and taken over); the real page with the pill and the field',
          );
          await stopIn(p, stage);
          await p.locator(`${stage} .ag-cs-pill [data-action="take-over"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor();
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-three-held',
            'Three tabs and +, the shop in the person’s hands: buttons, the address a filled field, Hand back; no badge, no Stop (review: one state on Take over)',
          );
          await p.locator(`${stage} [data-action="hand-back"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor({ state: 'detached' });
          await p.locator(`${stage} [data-action="back-to-chat"]`).click();

          // Many pages: a page without a title, one that failed, and more.
          await send(
            p,
            [
              call('tabs', { action: 'new', url: `${site.origin}/list.html` }),
              call('tabs', { action: 'new', url: `${site.closedOrigin}/` }),
              call('tabs', { action: 'new', url: `${site.origin}/weather.html` }),
              call('tabs', { action: 'new', url: `${site.origin}/signin.html` }),
            ].join('\n'),
          );
          await idle(p);
          await browserPanel(p, true);
          await p.waitForFunction(() => document.querySelectorAll('.ag-card').length >= 7);
          await thumbsShown(p);
          await p.mouse.move(4, 4);
          await shot(
            'browser-many',
            'Seven cards: a long title cut at its end, "Untitled page" in the quiet ink, a page that failed named "Untitled page" like any page without a title, why it failed said once, in words where its picture would be (review: the failed title cut and repeating its picture), the rest with pictures; no Activity row (review)',
          );

          // The agent asks the person to take a page over: nothing jumps large by itself.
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
          await p
            .locator('.ag-cards-scroll .ui-scroll-view')
            .first()
            .evaluate((element) => element.scrollTo({ top: 0 }))
            .catch(() => undefined);
          await p.waitForTimeout(1200);
          await p.mouse.move(4, 4);
          await shot(
            'browser-asks',
            width >= 1280
              ? 'The agent asks to take a page over: the request above the field with its reason and Take over, without a second picture of the page (its card is beside it); the page’s card says its host with a warning dot, not the request again (review: the dock card repeats the miniature and the asks line); the roster chip Take over reads at 4.5:1 or better (review: roster chip 4.46)'
              : 'The agent asks to take a page over, the sheet over the conversation: the page’s card says its host with a warning dot; the request itself is under the sheet (open owner question, left as it was); the roster chip Take over reads at 4.5:1 or better (review: roster chip 4.46)',
          );
          await cardOf(p, 'Garden tools').locator('.ag-card-open').click();
          await p.locator(`${stage} .ag-cs-pill[data-asks]`).waitFor();
          await p.mouse.move(4, 4);
          await windowShot(
            'stage-asks',
            'The page large while it asks: the pill says the reason alone, whole, wrapping at 720 rather than cut, with Not now and Take over as the primary action (review: the ask pill cut at 720 and saying Take over twice); the tabs name each page as its card does, "Untitled page" for the untitled and the failed one, and an end of the tab row with more pages behind it fades instead of cutting a word (review: one page, two names; the tab strip clipped mid-word)',
          );
          await p.locator(`${stage} .ag-cs-pill [data-action="take-over"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor();
          await p.locator(`${stage} [data-action="hand-back"]`).click();
          await p.locator(`${stage} .ag-cs-pill[data-held]`).waitFor({ state: 'detached' });
          await p.locator(`${stage} [data-action="back-to-chat"]`).click();
          await idle(p);

          // The state beside the name, with the panel closed.
          await browserPanel(p, false);
          const head = '.ag-head';
          await send(p, 'Look at the pictures and hold');
          await p.waitForSelector('.ag-head-state[data-state="working"]');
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
          await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
          await app.close().catch(() => undefined);
        }
      }
    }
  }
} finally {
  await site.close();
  removeDir(work);
}
