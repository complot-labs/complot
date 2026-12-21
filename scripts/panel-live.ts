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
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication } from '@playwright/test';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    shots: { type: 'string' },
    modes: { type: 'string', default: 'ask,config' },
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
  if (path === '/' || path === '/shop.html') {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(SHOP);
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
const THREADS = modes.map((mode) => ({ mode, turns: [LOOK, PRESS] }));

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

const layerEval = <T>(code: string): Promise<T | null> =>
  app.evaluate(async ({ webContents }, code) => {
    const contents = webContents
      .getAllWebContents()
      .find((c) => !c.isDestroyed() && c.getURL().includes('layer.html'));
    return contents === undefined ? null : ((await contents.executeJavaScript(code)) as never);
  }, code) as Promise<T | null>;

interface Probe {
  kind: string;
  idle: boolean;
  x: number;
  y: number;
}
const PROBE = `(() => {
  const p = document.querySelector('.ly-pointer');
  const l = document.querySelector('.ly-pointer-layer');
  if (p === null || l === null) return null;
  const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(p.style.transform) || [];
  return { kind: p.dataset.kind, idle: l.hasAttribute('data-idle'), x: Number(m[1]), y: Number(m[2]) };
})()`;
const freeze = (at: number) => `(() => {
  const list = document.getAnimations();
  for (const a of list) {
    if (a instanceof CSSTransition) { a.finish(); continue; }
    const d = Number(a.effect?.getTiming().duration) || 0;
    a.currentTime = d * ${at};
    a.pause();
  }
  return list.length;
})()`;
const thaw = '(() => { for (const a of document.getAnimations()) a.play(); return 0; })()';

/** Where the side panel's page sits in the window. */
async function pageRect(): Promise<{ x: number; y: number; width: number; height: number }> {
  return page.locator('.db-page').first().evaluate((element) => {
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
  const index = labels.findIndex((label) => /allow|once|yes/i.test(label) && !/always|never/i.test(label));
  const at = index >= 0 ? index : 0;
  await buttons.nth(at).click();
  return labels[at] ?? '';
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
    const tag = wanted.mode;
    say(`thread ${t + 1} (${tag}) ${threadId}`);
    await page.locator(`[data-thread="${threadId}"]`).first().click();
    await page.waitForTimeout(1200);
    if (!(await page.locator('.shell-panel').isVisible())) {
      await page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' }).click();
    }
    const browserTab = page.locator('.dock-tab[data-kind="browser"]').first();
    if ((await browserTab.count()) === 0) {
      await page.getByRole('button', { name: 'Add a tab' }).click();
      await page.getByRole('menuitem', { name: 'Browser' }).click();
    } else await browserTab.click();
    const address = page.locator('#dock-body').getByLabel('Address');
    await address.waitFor({ timeout: 30_000 });
    await address.click();
    await address.fill(`${site}/shop.html`);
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
      writeFileSync(`${go}.${t + 1}.${n + 1}`, '');
      spent(`${tag} ${n + 1}`, prompt);
      const done = () => (record().threads?.[t]?.turns.length ?? 0) > n;
      let pressed = '';
      let picturedCard = false;
      // A card comes, or the turn ends without one.
      for (;;) {
        await until(
          'a card or the end of the turn',
          async () => ((await cards().count()) > before || done() ? true : null),
          300_000,
        );
        if (done()) break;
        // A card waits for the person: pictured, then answered with a real press.
        const pending = cards().last().locator('.th-request-actions button').first();
        if (!(await pending.isEnabled().catch(() => false))) {
          await page.waitForTimeout(300);
          if (done()) break;
          continue;
        }
        if (!picturedCard) {
          await page.waitForTimeout(600);
          await shot(app, `${tag}-${n + 1}-card`);
          picturedCard = true;
        }
        pressed = await allow();
        say(`  pressed "${pressed}" on the card`);
        // The pointer, on the press that follows.
        if (n === 1) {
          const probe = await until(
            'the pointer on the press',
            async () => {
              const seen = await layerEval<Probe>(PROBE);
              return seen !== null && seen.kind === 'click' && !seen.idle ? seen : null;
            },
            60_000,
          ).catch((error: Error) => {
            say(`  ${error.message}`);
            return null;
          });
          if (probe !== null) {
            await layerEval(freeze(0.22));
            const rect = await pageRect();
            await shot(app, `${tag}-${n + 1}-pointer`, {
              x: rect.x + probe.x - 220,
              y: rect.y + probe.y - 140,
              width: 480,
              height: 300,
            });
            say(`  pointer: ${JSON.stringify(probe)}`);
            await layerEval(thaw);
          }
        }
        await until('the card answered', async () => ((await cards().count()) > before ? true : null), 5000).catch(
          () => null,
        );
        break;
      }
      // Without a card, the press still shows the pointer: caught while the turn runs.
      if (n === 1 && pressed === '' && !done()) {
        const probe = await until(
          'the pointer on the press',
          async () => {
            const seen = await layerEval<Probe>(PROBE);
            return seen !== null && seen.kind === 'click' && !seen.idle ? seen : null;
          },
          120_000,
        ).catch(() => null);
        if (probe !== null) {
          await layerEval(freeze(0.22));
          const rect = await pageRect();
          await shot(app, `${tag}-${n + 1}-pointer`, {
            x: rect.x + probe.x - 220,
            y: rect.y + probe.y - 140,
            width: 480,
            height: 300,
          });
          await layerEval(thaw);
        }
      }
      await until('the turn to end', () => (done() ? true : null), 300_000);
      await page.waitForTimeout(1500);
      await shot(app, `${tag}-${n + 1}-done`);
      const turn = record().threads?.[t]?.turns[n];
      summary.push(
        `${tag} turn ${n + 1}: ${turn?.status} · requests ${turn?.requests}${pressed === '' ? '' : ` · pressed "${pressed}"`}`,
      );
    }
  }
} catch (error) {
  failed = true;
  say(`FAIL ${(error as Error).message}`);
  await shot(app, 'failed').catch(() => undefined);
} finally {
  const r = record();
  say(`model: ${r.model ?? '-'}  status: ${r.status ?? '-'}${r.error ? `  error: ${r.error}` : ''}`);
  for (const thread of r.threads ?? []) {
    for (const [i, turn] of thread.turns.entries()) {
      say(`${thread.mode} turn ${i + 1}: ${turn.status} · requests ${turn.requests}`);
      for (const step of turn.steps) say(`    ${step}`);
      say(`    -> ${turn.answer.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
  }
  for (const line of summary) say(line);
  await app.close().catch(() => undefined);
  await untilGone(pid);
  server.close();
  removeDir(work);
}
process.exit(failed ? 1 : 0);
