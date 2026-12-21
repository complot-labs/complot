/**
 * A Code thread's agent and the pages of its side panel, seen with a real tool in the real built
 * app: OpenCode on a free model, in a scratch home (every home variable moved), in the owner's
 * look (1920 × 1032, dark, translucent, a warm custom accent with the background's colour set
 * to it). For each of OpenCode's access modes a thread with no project is made
 * (`COMPLOT_TEST_PANEL`); its side panel opens a stand-in page served on 127.0.0.1 under a
 * made-up name (a heading, a console error, an uncaught error, a missing picture, a button).
 * Turn 1 asks the agent to look; turn 2 asks it to press the button. Every card the tool raises
 * is counted, pictured and answered with a real press on its first allowing choice, as a person
 * would; the pointer is caught on the press. Pictures go to `--shots`.
 *
 *   node scripts/panel-live.ts --model <part of a free model's id> [--no-build] [--shots dir]
 *
 * Spends free model turns only (four): run it by hand, never from a test.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';
import { Poster } from './lib/post-keys.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    shots: { type: 'string' },
    modes: { type: 'string', default: 'ask,config' },
    pages: { type: 'string', default: 'light' },
    keys: { type: 'boolean', default: false },
  },
});
if (values.model === undefined || !values.model.endsWith('free')) {
  throw new Error('--model must name a free model (its id ends in "free")');
}
const say = (text: string): void => void process.stdout.write(`${text}\n`);
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'panel-'));
const out = join(work, 'record.json');
const go = join(work, 'go');
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', 'panel'));
mkdirSync(shots, { recursive: true });
const project = join(work, 'project');
mkdirSync(project, { recursive: true });
writeFileSync(join(project, 'README.md'), '# Harbor shop\n\nA small shop page.\n');

const home = join(work, 'home');
const homeEnv: Record<string, string> = {
  USERPROFILE: home,
  HOME: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: join(home, '.config'),
  XDG_DATA_HOME: join(home, '.local', 'share'),
  XDG_CACHE_HOME: join(home, '.cache'),
  XDG_STATE_HOME: join(home, '.local', 'state'),
};
for (const dir of Object.values(homeEnv)) mkdirSync(dir, { recursive: true });

// The stand-in page: a heading, an error in its console, an uncaught error, a picture that is
// not there (a failed request) and a button that changes a line.
const SHOP = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Harbor Shop</title>
<style>body{font:16px system-ui;margin:0;color:#1d1d1f;background:#fff}main{padding:40px 56px}
button{font:inherit;padding:8px 18px;margin-top:8px}img{width:48px;height:48px}</style></head><body><main>
<h1>Harbor Supply Desk</h1><p>Boxes, rope and paint for the harbor's boats.</p>
<img src="/logo-missing.png" alt=""><p><button type="button" id="check">Check stock</button></p>
<p id="status">Stock not checked yet.</p></main>
<script>console.error('Stock service unreachable (503)');
setTimeout(() => { window.cart.total(); }, 0);
let n = 0; document.getElementById('check').onclick = () => { n++; document.getElementById('status').textContent = 'In stock: ' + (12 + n) + ' boxes'; };</script>
</body></html>`;
const server = createServer((request, response) => {
  const path = (request.url ?? '/').split('?')[0];
  if (path === '/' || path === '/shop.html' || path === '/dark.html') {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    // The same page on a black ground: the pointer must part from both.
    response.end(
      path === '/dark.html'
        ? SHOP.replace('color:#1d1d1f;background:#fff', 'color:#ececec;background:#0b0b0c')
        : SHOP,
    );
    return;
  }
  response.statusCode = 404;
  response.end('not here');
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const port = (server.address() as AddressInfo).port;
const site = `http://shop.test:${port}`;

const LOOK = 'Look at the page in the side panel and tell me its heading and any console error.';
const PRESS = 'Press the button on the page in the side panel.';
const modes = values.modes.split(',').filter((mode) => mode === 'ask' || mode === 'config');
const pages = values.pages.split(',').filter((name) => name === 'light' || name === 'dark');
const THREADS = modes.flatMap((mode) =>
  pages.map((shade) => ({ mode, shade, turns: [LOOK, PRESS] })),
);

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  switches: ['--host-resolver-rules=MAP shop.test 127.0.0.1'],
  settings: {
    'general.language': 'en',
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
    'workspace.section': 'code',
    'workspace.panelOpen': true,
  },
  env: {
    ...homeEnv,
    COMPLOT_PROVIDERS: 'opencode',
    COMPLOT_DEMO_DRIVER: '0',
    // The thread's folder is under this checkout: it must not take the checkout's notes as its own.
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    COMPLOT_TEST_PANEL: JSON.stringify({
      providerId: 'opencode',
      model: values.model,
      cwd: project,
      threads: THREADS,
      go,
      out,
    }),
  },
});
const pid = await hostPid(app);
page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));

interface Turn {
  status: string;
  error: string | null;
  requests: number;
  steps: string[];
  answer: string;
}
const record = (): {
  status?: string;
  model?: string;
  error?: string;
  threads?: { id: string; mode: string; turns: Turn[] }[];
} => (existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {});

async function until<T>(what: string, read: () => Promise<T | null> | T | null, ms: number) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((done) => setTimeout(done, 120));
  }
}

/** The window as the screen shows it; with `crop` (window pixels) also that part of it. */
async function shot(
  electron: ElectronApplication,
  name: string,
  crop: { x: number; y: number; width: number; height: number } | null = null,
): Promise<void> {
  const pngs = await electron.evaluate(async ({ BrowserWindow, desktopCapturer }, crop) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return null;
    const [w = 0, h = 0] = win.getContentSize();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: w, height: h },
    });
    const source = sources.find((entry) => entry.id === win.getMediaSourceId());
    if (source === undefined || source.thumbnail.isEmpty()) return null;
    const whole = source.thumbnail.toPNG().toString('base64');
    if (crop === null) return { whole, part: null };
    const size = source.thumbnail.getSize();
    const x = Math.max(0, Math.min(size.width - 1, Math.round(crop.x)));
    const y = Math.max(0, Math.min(size.height - 1, Math.round(crop.y)));
    const part = source.thumbnail.crop({
      x,
      y,
      width: Math.min(size.width - x, Math.round(crop.width)),
      height: Math.min(size.height - y, Math.round(crop.height)),
    });
    return { whole, part: part.toPNG().toString('base64') };
  }, crop);
  if (pngs === null) {
    say(`  no picture for ${name}`);
    return;
  }
  writeFileSync(join(shots, `${name}.png`), Buffer.from(pngs.whole, 'base64'));
  if (pngs.part !== null) {
    writeFileSync(join(shots, `${name}-near.png`), Buffer.from(pngs.part, 'base64'));
  }
  say(`  picture ${join(shots, `${name}.png`)}`);
}

/** Runs code in the pointer layers' views (Agents' and the side panel's): the first answer. */
const layerEval = <T>(code: string): Promise<T | null> =>
  app.evaluate(async ({ webContents }, code) => {
    const layers = webContents
      .getAllWebContents()
      .filter((c) => !c.isDestroyed() && c.getURL().includes('layer.html'));
    for (const contents of layers) {
      const value = await contents.executeJavaScript(code).catch(() => null);
      if (value !== null && value !== undefined) return value as never;
    }
    return null;
  }, code) as Promise<T | null>;

interface Probe {
  kind: string;
  idle: boolean;
  x: number;
  y: number;
  /** The pointer layer's opacity as drawn now: 1 is fully in view. */
  opacity: number;
}
const PROBE = `(() => {
  const p = document.querySelector('.ly-pointer');
  const l = document.querySelector('.ly-pointer-layer');
  if (p === null || l === null) return null;
  const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(p.style.transform) || [];
  return { kind: p.dataset.kind, idle: l.hasAttribute('data-idle'), x: Number(m[1]), y: Number(m[2]), opacity: Number(getComputedStyle(l).opacity) };
})()`;
/** Where the side panel's page sits in the window. */
async function pageRect(): Promise<{ x: number; y: number; width: number; height: number }> {
  return page
    .locator('.db-page')
    .first()
    .evaluate((element) => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
}

const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const spent = (step: string, prompt: string): void =>
  appendFileSync(
    ledger,
    `${JSON.stringify({ at: new Date().toISOString(), section: 'code', lane: 't15-eyes', tool: 'opencode', model: values.model, step, prompt, turns: 1 })}\n`,
  );

const cards = () => page.locator('.th-request');
/** The card's first choice that allows (the tool's own words), else its first choice. */
async function allow(): Promise<string> {
  const buttons = cards().last().locator('.th-request-actions button');
  const labels = await buttons.allInnerTexts();
  const index = labels.findIndex(
    (label) => /allow|once|yes/i.test(label) && !/always|never/i.test(label),
  );
  const at = Math.max(index, 0);
  await buttons.nth(at).click();
  return labels[at] ?? '';
}

/**
 * Waits for the pointer to show a press over the side panel's page and takes its picture once it
 * is in full view (nothing held still), then another two seconds later: the part around it, and
 * the whole window. Gives up a few seconds after the turn ended.
 */
async function catchPointer(name: string, ended: () => boolean): Promise<Probe | null> {
  let endedAt = 0;
  for (;;) {
    const seen = await layerEval<Probe>(PROBE).catch(() => null);
    if (seen !== null && seen.kind === 'click' && !seen.idle) {
      // Its fade in (a few hundred ms) ends before the picture: the press as the eye sees it.
      let full = seen;
      const seenAt = Date.now();
      while (full.opacity < 0.99 && Date.now() - seenAt < 1000) {
        await new Promise((done) => setTimeout(done, 30));
        full = (await layerEval<Probe>(PROBE).catch(() => null)) ?? full;
      }
      say(`  pressed, in full view after ${Date.now() - seenAt} ms: ${JSON.stringify(full)}`);
      const at = Date.now();
      const rect = await pageRect();
      const near = { x: rect.x + seen.x - 220, y: rect.y + seen.y - 140, width: 480, height: 300 };
      await shot(app, name, near);
      await new Promise((done) => setTimeout(done, Math.max(0, 2000 - (Date.now() - at))));
      const later = await layerEval<Probe>(PROBE).catch(() => null);
      await shot(app, `${name}-2s`, near);
      say(`  2 s later (${Date.now() - at} ms): ${JSON.stringify(later)}`);
      return seen;
    }
    if (ended()) {
      endedAt ||= Date.now();
      if (Date.now() - endedAt > 6000) return null;
    }
    await new Promise((done) => setTimeout(done, 50));
  }
}

/**
 * The person types in the composer while the agent looks at and presses on the side panel's page
 * (`--keys`, both turns: the pointer's layer is made and loads in the first):
 * real key messages posted to the app's window (`lib/post-keys.ts`), one every 40 ms from before
 * the turn starts until six seconds after it ends (the pointer's seconds and its view going).
 * Says how many keys the composer holds, every key heard outside it, and every web contents that
 * took or lost the keyboard meanwhile (the window's own, the pointer's layer, the page).
 */
let poster: Poster | null = null;
async function typeThrough(name: string, ended: () => boolean): Promise<void> {
  if (poster === null) {
    const hwnd = await app.evaluate(({ app: electronApp, BrowserWindow, webContents }) => {
      const g = globalThis as unknown as { __focus: string[]; __t0: number };
      g.__focus = [];
      g.__t0 = Date.now();
      const appId = BrowserWindow.getAllWindows()[0]?.webContents.id;
      const watch = (wc: Electron.WebContents): void => {
        const who = (): string =>
          wc.id === appId ? 'app' : wc.getURL().includes('layer.html') ? 'layer' : `page#${wc.id}`;
        wc.on('focus', () => void g.__focus.push(`${Date.now()} focus ${who()}`));
        wc.on('blur', () => void g.__focus.push(`${Date.now()} blur ${who()}`));
        wc.on('did-finish-load', () => void g.__focus.push(`${Date.now()} loaded ${who()}`));
      };
      for (const wc of webContents.getAllWebContents()) watch(wc);
      electronApp.on('web-contents-created', (_event, wc) => watch(wc));
      const handle = BrowserWindow.getAllWindows()[0]?.getNativeWindowHandle();
      return handle === undefined ? '0' : handle.readBigUInt64LE(0).toString();
    });
    poster = new Poster(hwnd);
    await poster.ready();
  }
  const composer = page.locator('.code-main [role="textbox"]');
  // A real press on the composer, as the person's: the page may hold the keyboard (its address
  // was typed), and a scripted press does not move it from there.
  const box = await composer.boundingBox({ timeout: 10_000 });
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  if (box === null) throw new Error('the composer is not on screen');
  await poster.press(
    Math.round((box.x + box.width / 2) * ratio),
    Math.round((box.y + box.height / 2) * ratio),
  );
  await page.waitForTimeout(300);
  const front = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return { window: win?.isFocused() ?? false, app: win?.webContents.isFocused() ?? false };
  });
  if (!front.window || !front.app)
    throw new Error(`the composer has not the keyboard: ${JSON.stringify(front)}`);
  await page.evaluate(() => {
    const g = window as unknown as { __heard: [number, string][]; __listening?: boolean };
    g.__heard = [];
    // One listener for the whole run: each turn starts a new list.
    if (g.__listening === true) return;
    g.__listening = true;
    window.addEventListener(
      'keypress',
      (event) => {
        if (event.key !== 'q') return;
        const at = event.target as HTMLElement;
        const box = at.closest?.('.code-main [role="textbox"]') !== null;
        g.__heard.push([Date.now(), box ? 'box' : `${at.tagName}.${at.className}`.slice(0, 60)]);
      },
      true,
    );
  });
  const startedAt = Date.now();
  let sent = 0;
  let endedAt = 0;
  for (;;) {
    await poster.type('q', 10, 40);
    sent += 10;
    if (ended()) endedAt ||= Date.now();
    if (endedAt > 0 && Date.now() - endedAt > 6000) break;
    if (Date.now() - startedAt > 300_000) break;
  }
  await page.waitForTimeout(400);
  const held = ((await composer.textContent()) ?? '').split('q').length - 1;
  const heard = await page.evaluate(
    () => (window as unknown as { __heard: [number, string][] }).__heard,
  );
  const away = heard.filter(([, where]) => where !== 'box');
  const moves = await app.evaluate((_electron, since) => {
    const g = globalThis as unknown as { __focus: string[] };
    return g.__focus.filter((line) => Number(line.split(' ')[0]) >= since);
  }, startedAt);
  const layerSeen = await app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().some((wc) => wc.getURL().includes('layer.html')),
  );
  say(
    `  ${name}: typed ${sent} keys over ${Date.now() - startedAt} ms; the composer holds ${held}; heard by the app ${heard.length}, outside the composer ${away.length}${away.length > 0 ? ` ${JSON.stringify(away.slice(0, 5))}` : ''}`,
  );
  say(
    `  ${name}: the keyboard and loads while typing: ${moves.length === 0 ? 'none' : moves.map((line) => line.replace(/^\d+/, (at) => `+${Number(at) - startedAt}ms`)).join(', ')}; the pointer's layer was made: ${layerSeen}`,
  );
  await composer.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
}

const summary: string[] = [];
let failed = false;
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  await until(
    'the threads are made',
    () => {
      const r = record();
      if (r.status === 'failed') throw new Error(r.error ?? 'the hook failed');
      return r.status === 'ready' ? true : null;
    },
    180_000,
  );
  say(`model ${record().model}`);

  for (const [t, wanted] of THREADS.entries()) {
    const threadId = record().threads?.[t]?.id ?? '';
    const tag =
      pages.length === 1 && wanted.shade === 'light'
        ? wanted.mode
        : `${wanted.shade}-${wanted.mode}`;
    say(`thread ${t + 1} (${tag}) ${threadId}`);
    await page.locator(`[data-thread="${threadId}"]`).first().click();
    await page.waitForTimeout(1200);
    if (!(await page.locator('.shell-panel').isVisible())) {
      await page.keyboard.press('Control+Alt+B');
      await page.locator('.shell-panel').waitFor({ timeout: 10_000 });
    }
    const browserTab = page.locator('.dock-tab[data-kind="browser"]').first();
    if ((await browserTab.count()) === 0) {
      await page.getByRole('button', { name: 'Add a tab' }).click();
      await page.getByRole('menuitem', { name: 'Browser' }).click();
    } else await browserTab.click();
    const address = page.locator('#dock-body').getByLabel('Address');
    await address.waitFor({ timeout: 30_000 });
    await address.click();
    await address.fill(`${site}/${wanted.shade === 'dark' ? 'dark' : 'shop'}.html`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.dock-tab[data-kind="browser"]')].some((element) =>
          (element.textContent ?? '').includes('Harbor Shop'),
        ),
      undefined,
      { timeout: 30_000 },
    );
    // The panel's layout reaches the host a moment after a change.
    await page.waitForTimeout(2000);

    for (const [n, prompt] of wanted.turns.entries()) {
      const before = await cards().count();
      const done = () => (record().threads?.[t]?.turns.length ?? 0) > n;
      // The pointer on the press: watched from the turn's start, whether a card comes first or not.
      const pointer =
        n === 1 ? catchPointer(`${tag}-${n + 1}-pointer`, done) : Promise.resolve(null);
      // Keys typed in the composer throughout each turn, where no card asks (`--keys`).
      const typing =
        values.keys && wanted.mode === 'config'
          ? typeThrough(`${tag}-${n + 1}-keys`, done).catch((error: unknown) => {
              failed = true;
              say(`FAIL keys: ${(error as Error).message}`);
            })
          : Promise.resolve();
      writeFileSync(`${go}.${t + 1}.${n + 1}`, '');
      spent(`${tag} ${n + 1}`, prompt);
      const pressed: string[] = [];
      let seen = before;
      // Cards come, or the turn ends without one. Each waits for the person: pictured once,
      // then answered with a real press on its allowing choice.
      for (;;) {
        await until(
          'a card or the end of the turn',
          async () => ((await cards().count()) > seen || done() ? true : null),
          300_000,
        );
        if (done()) break;
        const pending = cards().last().locator('.th-request-actions button').first();
        if (!(await pending.isEnabled().catch(() => false))) {
          await page.waitForTimeout(300);
          continue;
        }
        if (pressed.length === 0) {
          await page.waitForTimeout(600);
          await shot(app, `${tag}-${n + 1}-card`);
        }
        const label = await allow();
        pressed.push(label);
        say(`  pressed "${label}" on a card`);
        await page.waitForTimeout(1000);
        seen = await cards().count();
      }
      const probe = await pointer;
      if (n === 1) say(`  pointer: ${probe === null ? 'not caught' : JSON.stringify(probe)}`);
      await until('the turn to end', () => (done() ? true : null), 300_000);
      await typing;
      await page.waitForTimeout(1500);
      // The turn's steps, opened: what each says is in the picture.
      for (const fold of await page.locator('.th-row[data-group][aria-expanded="false"]').all()) {
        await fold.click().catch(() => undefined);
      }
      await page.waitForTimeout(400);
      await shot(app, `${tag}-${n + 1}-done`);
      const turn = record().threads?.[t]?.turns[n];
      summary.push(
        `${tag} turn ${n + 1}: ${turn?.status} · requests ${turn?.requests} · pressed ${pressed.length}${pressed.length === 0 ? '' : ` (${pressed.join(', ')})`}`,
      );
    }
  }
} catch (error) {
  failed = true;
  say(`FAIL ${(error as Error).message}`);
  await shot(app, 'failed').catch(() => undefined);
} finally {
  const r = record();
  say(
    `model: ${r.model ?? '-'}  status: ${r.status ?? '-'}${r.error ? `  error: ${r.error}` : ''}`,
  );
  for (const thread of r.threads ?? []) {
    for (const [i, turn] of thread.turns.entries()) {
      say(`${thread.mode} turn ${i + 1}: ${turn.status} · requests ${turn.requests}`);
      for (const step of turn.steps) say(`    ${step}`);
      say(`    -> ${turn.answer.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
  }
  for (const line of summary) say(line);
  // Set inside `typeThrough`: the compiler sees only its first value here.
  (poster as Poster | null)?.stop();
  await app.close().catch(() => undefined);
  await untilGone(pid);
  server.close();
  removeDir(work);
}
process.exit(failed ? 1 : 0);
