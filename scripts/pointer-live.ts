/**
 * The agent's pointer, seen with a real tool in the real built app: OpenCode on a free model,
 * in a scratch home (every home variable moved), in the owner's look (1920 × 1032, dark,
 * translucent, a warm custom accent with the background's colour set to it). An agent with its
 * browser on (`pointerTestHook`) opens a stand-in page served on 127.0.0.1 under a made-up name,
 * reads it, presses its button and types into its field, while its page is open large; then
 * presses again while only its card shows; then once more with the page zoomed to 125 %.
 * Pictures are taken at each act; the acts the layer received are printed.
 *
 *   node scripts/pointer-live.ts --model <part of a free model's id> [--no-build] [--shots dir]
 *
 * Spends free model turns only (three): run it by hand, never from a test.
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

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    shots: { type: 'string' },
  },
});
if (values.model === undefined || !values.model.endsWith('free')) {
  throw new Error('--model must name a free model (its id ends in "free")');
}
const say = (text: string): void => void process.stdout.write(`${text}\n`);
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'pointer-'));
const out = join(work, 'record.json');
const go = join(work, 'go');
const shots = resolve(values.shots ?? join(ROOT, '.tmp', 'live-shots', 'pointer'));
mkdirSync(shots, { recursive: true });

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

// The stand-in page: white, with a link, a button and, in a dark band, a text field. The first
// load answers late, so the page is open large before the agent acts on it.
let first = true;
const DESK = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Harbor Supply Desk</title>
<style>body{font:16px system-ui;margin:0;color:#1d1d1f;background:#fff}main{padding:40px 56px}
button{font:inherit;padding:8px 18px;margin-top:8px}.band{background:#151a24;color:#eef1f6;padding:28px 56px}
.band input{font:inherit;padding:8px;width:320px;margin-left:12px}</style></head><body><main>
<h1>Harbor Supply Desk</h1><p>Boxes, rope and paint for the harbor's boats. Orders before noon leave the same day.</p>
<p><a href="/hours.html">Opening hours</a></p><button type="button" id="check">Check stock</button>
<p id="status">Stock not checked yet.</p></main><div class="band"><label>Note<input name="note" id="note"></label></div>
<script>let n=0;document.getElementById('check').onclick=()=>{n++;document.getElementById('status').textContent='In stock: '+(12+n)+' boxes';};</script>
</body></html>`;
const server = createServer((request, response) => {
  const path = (request.url ?? '/').split('?')[0];
  response.setHeader('content-type', 'text/html; charset=utf-8');
  if (path === '/hours.html') {
    response.end('<!doctype html><title>Opening hours</title><p>Monday to Friday, 8 to 18.</p>');
    return;
  }
  const wait = first ? 7000 : 0;
  first = false;
  setTimeout(() => response.end(DESK), wait);
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const port = (server.address() as AddressInfo).port;
const site = `http://desk.test:${port}`;

const TURNS = [
  `Use your browser. Open ${site}/desk.html and read the page. Then press the "Check stock" button. Then type "two boxes" into the Note field. Reply with the status line the page shows.`,
  'Press the "Check stock" button on that page once more. Reply with the status line.',
  'Type "three boxes" into the Note field of that page, then press "Check stock". Reply in one line.',
];

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  switches: ['--host-resolver-rules=MAP desk.test 127.0.0.1'],
  settings: {
    'general.language': 'en',
    'appearance.theme': 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.backdropColor': 'accent',
    'workspace.section': 'agents',
    'workspace.agentsPanelOpen': true,
    'workspace.computerChat': false,
  },
  env: {
    ...homeEnv,
    COMPLOT_PROVIDERS: 'opencode',
    COMPLOT_DEMO_DRIVER: '0',
    // The agent's folder is under this checkout: it must not take the checkout's notes as its own.
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    COMPLOT_TEST_POINTER: JSON.stringify({
      providerId: 'opencode',
      model: values.model,
      turns: TURNS,
      go,
      out,
    }),
  },
});
const pid = await hostPid(app);
page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));

const record = (): {
  status?: string;
  agentId?: string;
  model?: string;
  error?: string;
  turns?: { status: string; steps: string[]; answer: string }[];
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

// What reaches the layer over the page: every act forwarded, and the model's pointer flag.
await app.evaluate(({ webContents }) => {
  const g = globalThis as unknown as { __acts?: unknown[]; __wrap?: unknown };
  g.__acts = [];
  const wrapped = new WeakSet<object>();
  let lastModel = '';
  g.__wrap = setInterval(() => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.isDestroyed() || !contents.getURL().includes('layer.html')) continue;
      if (wrapped.has(contents)) continue;
      wrapped.add(contents);
      const send = contents.send.bind(contents);
      contents.send = (channel: string, ...args: unknown[]) => {
        const at = Date.now();
        const a = args[0] as Record<string, unknown>;
        if (channel === 'layer:action') {
          g.__acts?.push({
            at,
            act: a.kind,
            x: a.x,
            y: a.y,
            box: a.box !== null,
            replay: a.replay === true,
          });
        } else if (channel === 'layer:model') {
          const state = a.state as { tone?: string } | null;
          const key = `${a.watching} ${a.pointer} ${state?.tone ?? '-'}`;
          if (key !== lastModel) {
            lastModel = key;
            g.__acts?.push({ at, model: key });
          }
        }
        send(channel, ...args);
      };
    }
  }, 100);
});

const layerEval = <T>(code: string): Promise<T | null> =>
  app.evaluate(async ({ webContents }, code) => {
    const contents = webContents
      .getAllWebContents()
      .find((c) => !c.isDestroyed() && c.getURL().includes('layer.html'));
    return contents === undefined ? null : ((await contents.executeJavaScript(code)) as never);
  }, code) as Promise<T | null>;

interface Probe {
  kind: string;
  act: string;
  idle: boolean;
  opacity: string;
  x: number;
  y: number;
}
const PROBE = `(() => {
  const p = document.querySelector('.ly-pointer');
  const l = document.querySelector('.ly-pointer-layer');
  if (p === null || l === null) return null;
  const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(p.style.transform) || [];
  return { kind: p.dataset.kind, act: p.dataset.act, idle: l.hasAttribute('data-idle'),
    opacity: getComputedStyle(l).opacity, x: Number(m[1]), y: Number(m[2]) };
})()`;
/** Every running animation of the document held still: travel and fades done, marks at `at`. */
const freeze = (at: number, scope = 'document') => `(() => {
  const list = ${scope}.getAnimations(${scope === 'document' ? '' : '{ subtree: true }'});
  for (const a of list) {
    if (a instanceof CSSTransition) { a.finish(); continue; }
    const d = Number(a.effect?.getTiming().duration) || 0;
    a.currentTime = d * ${at};
    a.pause();
  }
  return list.length;
})()`;
const thaw = (scope = 'document') =>
  `(() => { for (const a of ${scope}.getAnimations(${scope === 'document' ? '' : '{ subtree: true }'})) a.play(); return 0; })()`;

/** Where the page shown large sits in the window. */
async function pageRect(): Promise<{ x: number; y: number; width: number; height: number }> {
  return page.locator('.ag-cs-page').evaluate((element) => {
    const r = element.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

/** Waits for an act of `kinds` on the layer, holds it still, takes its picture. */
async function caught(
  name: string,
  kinds: string[],
  at: number,
  ms: number,
): Promise<Probe | null> {
  const seen = await until(
    `${name} (${kinds.join('/')})`,
    async () => {
      const probe = await layerEval<Probe>(PROBE);
      return probe !== null && kinds.includes(probe.kind) && !probe.idle ? probe : null;
    },
    ms,
  ).catch((error: Error) => {
    say(`  ${error.message}`);
    return null;
  });
  if (seen === null) return null;
  await layerEval(freeze(at));
  const rect = await pageRect();
  const probe = await layerEval<Probe>(PROBE);
  await shot(app, name, {
    x: rect.x + (probe?.x ?? 0) - 220,
    y: rect.y + (probe?.y ?? 0) - 140,
    width: 480,
    height: 300,
  });
  say(`  ${name}: ${JSON.stringify(probe)}`);
  await layerEval(thaw());
  return probe;
}

const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const spent = (turn: number, prompt: string): void =>
  appendFileSync(
    ledger,
    `${JSON.stringify({ at: new Date().toISOString(), section: 'agents', lane: 't13-pointer', tool: 'opencode', model: values.model, step: `pointer ${turn}`, prompt, turns: 1 })}\n`,
  );
const turnDone = (n: number) =>
  until(`turn ${n} to end`, () => ((record().turns?.length ?? 0) >= n ? true : null), 300_000);

let failed = false;
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setBounds({ x: 0, y: 0, width: 1920, height: 1032 });
  });
  const ready = await until(
    'the agent is made',
    () => {
      const r = record();
      if (r.status === 'failed') throw new Error(r.error ?? 'the hook failed');
      return r.agentId ?? null;
    },
    120_000,
  );
  say(`agent ${ready} on ${record().model}`);
  await page.locator(`.ag-row[data-agent="${ready}"]`).first().click();
  await page.waitForTimeout(1500);

  // 1. Watched large: at rest after opening, reading, the press, the field.
  writeFileSync(`${go}.1`, '');
  spent(1, TURNS[0] ?? '');
  await page.locator('.ag-card').first().waitFor({ timeout: 120_000 });
  await page.locator('.ag-card-hit').first().click();
  await page.locator('.ag-cs .ag-cs-page').waitFor({ timeout: 30_000 });
  await caught('01-at-rest-after-opening', ['rest', 'navigate'], 0, 60_000);
  await caught('02-reading', ['read'], 0.5, 120_000);
  await caught('03-press', ['click'], 0.22, 120_000);
  await caught('04-field', ['type', 'key'], 0.15, 120_000);
  await turnDone(1);
  await page.waitForTimeout(5000);
  const rested = await layerEval<Probe>(PROBE);
  say(`  after the turn: ${JSON.stringify(rested)}`);

  // 2. The small card only: the same pointer over its picture.
  await page.locator('[data-action="back-to-chat"]').first().click();
  await page.locator('.ag-card').first().waitFor();
  writeFileSync(`${go}.2`, '');
  spent(2, TURNS[1] ?? '');
  const card = await until(
    'the card pointer on a press',
    () =>
      page.evaluate(() => {
        const p = document.querySelector<HTMLElement>('.ag-card .ly-pointer');
        const l = document.querySelector('.ag-card .ly-pointer-layer');
        return p !== null &&
          l !== null &&
          p.dataset.kind === 'click' &&
          !l.hasAttribute('data-idle')
          ? p.style.transform
          : null;
      }),
    180_000,
  ).catch((error: Error) => {
    say(`  ${error.message}`);
    return null;
  });
  if (card !== null) {
    await page.evaluate(freeze(0.22, "document.querySelector('.ag-card')"));
    const box = await page.locator('.ag-card').first().boundingBox();
    await shot(
      app,
      '05-card',
      box === null
        ? null
        : { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 },
    );
    say(`  card pointer: ${card}`);
    await page.evaluate(thaw("document.querySelector('.ag-card')"));
  }
  await turnDone(2);

  // 3. The page zoomed to 125 %, watched large: the pointer still lands on what it acts on.
  await app.evaluate(({ webContents }) => {
    for (const contents of webContents.getAllWebContents()) {
      if (contents.getURL().includes('desk.test')) contents.setZoomFactor(1.25);
    }
  });
  await page.locator('.ag-card-hit').first().click();
  await page.locator('.ag-cs .ag-cs-page').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  writeFileSync(`${go}.3`, '');
  spent(3, TURNS[2] ?? '');
  await caught('06-zoom-field', ['type', 'key'], 0.15, 180_000);
  await caught('07-zoom-press', ['click'], 0.22, 120_000);
  await turnDone(3);
} catch (error) {
  failed = true;
  say(`FAIL ${(error as Error).message}`);
  await shot(app, 'failed').catch(() => undefined);
} finally {
  const acts = await app
    .evaluate(() => (globalThis as unknown as { __acts?: unknown[] }).__acts ?? [])
    .catch(() => []);
  const r = record();
  say(
    `model: ${r.model ?? '-'}  status: ${r.status ?? '-'}${r.error ? `  error: ${r.error}` : ''}`,
  );
  for (const [i, turn] of (r.turns ?? []).entries()) {
    say(`turn ${i + 1}: ${turn.status}`);
    for (const step of turn.steps) say(`    ${step}`);
    say(`    -> ${turn.answer.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
  const t0 = (acts[0] as { at?: number } | undefined)?.at ?? 0;
  say('what reached the layer:');
  for (const entry of acts as { at: number }[]) {
    const { at, ...rest } = entry;
    say(`  +${((at - t0) / 1000).toFixed(1)} s ${JSON.stringify(rest)}`);
  }
  await app.close().catch(() => undefined);
  await untilGone(pid);
  server.close();
  removeDir(work);
}
process.exit(failed ? 1 : 0);
