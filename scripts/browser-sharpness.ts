/**
 * How sharp the agent's page is while the person watches it work, against the
 * same page after they take it over, in the real built app with the demo
 * tool: a page of text this script serves on 127.0.0.1, opened large while
 * the agent acts on it (waits that leave it still), pictured from the window
 * as the screen shows it; then, the agent done, the person takes the page
 * over and it is pictured again. The two pictures of the text are compared
 * pixel for pixel, at 100 % and at 150 % display scaling (the test-only
 * `COMPLOT_TEST_SCALE`, ignored by a packaged build).
 *
 *   node scripts/browser-sharpness.ts --out <folder> [--no-build] [--scales 1,1.5]
 *        [--before <app folder>] [--column]
 *
 * `--column` keeps the conversation open beside the page large (a wider
 * window, so the two stand side by side): the page is narrower, and must be
 * as sharp, and the same watched and taken over.
 *
 * `--before` also pictures an earlier build (a folder with its package.json
 * and out/), whose computer showed the page as a stream of frames, at the
 * same scales.
 *
 * The measure, over the text's box in physical pixels: the mean absolute
 * difference of the two pictures per channel (0 to 255), the share of pixels
 * that are exactly equal, the largest difference, and each picture's
 * sharpness as the variance of its Laplacian (the 4-neighbour second
 * difference of the luminance: blur and scaling lower it). Prints one line
 * per scale and writes `sharpness.json` and the pictures to the folder.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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
    scales: { type: 'string', default: '1,1.5' },
    before: { type: 'string' },
    column: { type: 'boolean', default: false },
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
const scales = values.scales.split(',').map(Number);

// ------------------------------------------------------------------ the page

const TEXT = [
  'Sow broad beans and early peas in the first dry week of March, two inches deep, eight inches apart.',
  'Potatoes go in once the soil reaches six degrees at a hand’s depth: chit them for three weeks first.',
  'Onion sets want firm ground; push them in until only the tip shows, and net them against the birds.',
  'Carrots and parsnips are sown thinly in drills, then covered with sieved soil and kept moist.',
  'Lettuce every two weeks from April gives a steady supply; shade the rows in the warmest spells.',
  'Tomatoes stay under glass until the nights are frost free, usually the last week of May here.',
];

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Field notes</title>
<style>
body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#1d2433;background:#ffffff}
main{padding:24px 40px}h1{font-size:28px;margin:0 0 12px}p{margin:0 0 10px;max-width:760px}
small{display:block;font-size:12px;color:#4b5563;margin:0 0 6px}
table{border-collapse:collapse;font-size:13px}td,th{border:1px solid #d1d5db;padding:3px 8px;text-align:left}
</style></head><body><main id="text"><h1>Field notes</h1>
${TEXT.map((line) => `<p>${line}</p><small>${line}</small>`).join('')}
<table><tr><th>Crop</th><th>Sow</th><th>Depth</th><th>Spacing</th></tr>
<tr><td>Broad beans</td><td>March</td><td>5 cm</td><td>20 cm</td></tr>
<tr><td>Carrots</td><td>April</td><td>1 cm</td><td>5 cm</td></tr>
<tr><td>Lettuce</td><td>April to July</td><td>1 cm</td><td>25 cm</td></tr></table>
</main></body></html>`;

function serve(): Promise<{ origin: string; server: Server }> {
  const server = createServer((request, response) => {
    if (request.url === '/notes.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(PAGE);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      done({ origin: `http://127.0.0.1:${port}`, server });
    });
  });
}

// ------------------------------------------------------------------ pictures

interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Picture {
  readonly png: Buffer;
  readonly crop: Buffer;
  /** BGRA, as main gives it. */
  readonly bitmap: Buffer;
  readonly width: number;
  readonly height: number;
  /** The window picture's size, and the size it should have had. */
  readonly size: { readonly width: number; readonly height: number };
  readonly expected: { readonly width: number; readonly height: number };
}

/** The window as the screen shows it, in physical pixels, and the region of it cut out. */
async function windowPicture(
  app: ElectronApplication,
  region: Region,
  scale: number,
): Promise<Picture> {
  const shot = await app.evaluate(
    async ({ BrowserWindow, desktopCapturer }, [r, f]) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win === undefined) throw new Error('no window');
      const bounds = win.getContentBounds();
      const expected = {
        width: Math.round(bounds.width * f),
        height: Math.round(bounds.height * f),
      };
      const sources = await desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: expected,
      });
      const source = sources.find((entry) => entry.id === win.getMediaSourceId());
      if (source === undefined || source.thumbnail.isEmpty()) throw new Error('no picture');
      const image = source.thumbnail;
      const crop = image.crop({
        x: Math.round(r.x * f),
        y: Math.round(r.y * f),
        width: Math.round(r.width * f),
        height: Math.round(r.height * f),
      });
      const size = crop.getSize();
      return {
        png: image.toPNG().toString('base64'),
        crop: crop.toPNG().toString('base64'),
        bitmap: crop.toBitmap().toString('base64'),
        width: size.width,
        height: size.height,
        size: image.getSize(),
        expected,
      };
    },
    [region, scale] as const,
  );
  return {
    ...shot,
    png: Buffer.from(shot.png, 'base64'),
    crop: Buffer.from(shot.crop, 'base64'),
    bitmap: Buffer.from(shot.bitmap, 'base64'),
  };
}

function luminance(bitmap: Buffer, width: number, height: number): Float64Array {
  const out = new Float64Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const b = bitmap[i * 4] ?? 0;
    const g = bitmap[i * 4 + 1] ?? 0;
    const r = bitmap[i * 4 + 2] ?? 0;
    out[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return out;
}

/** Variance of the 4-neighbour Laplacian of the luminance: higher is sharper. */
function sharpness(picture: Picture): number {
  const { width, height } = picture;
  const y = luminance(picture.bitmap, width, height);
  let sum = 0;
  let squares = 0;
  let n = 0;
  for (let row = 1; row < height - 1; row++) {
    for (let col = 1; col < width - 1; col++) {
      const at = row * width + col;
      const value =
        (y[at - 1] ?? 0) +
        (y[at + 1] ?? 0) +
        (y[at - width] ?? 0) +
        (y[at + width] ?? 0) -
        4 * (y[at] ?? 0);
      sum += value;
      squares += value * value;
      n++;
    }
  }
  const mean = sum / Math.max(1, n);
  return Math.round(squares / Math.max(1, n) - mean * mean);
}

interface Difference {
  readonly meanAbsolute: number;
  readonly equalShare: number;
  readonly largest: number;
}

function compare(a: Picture, b: Picture): Difference | null {
  if (a.width !== b.width || a.height !== b.height) return null;
  let total = 0;
  let equal = 0;
  let largest = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < pixels; i++) {
    let same = true;
    for (let channel = 0; channel < 3; channel++) {
      const d = Math.abs((a.bitmap[i * 4 + channel] ?? 0) - (b.bitmap[i * 4 + channel] ?? 0));
      total += d;
      if (d > 0) same = false;
      if (d > largest) largest = d;
    }
    if (same) equal++;
  }
  return {
    meanAbsolute: Math.round((total / (pixels * 3)) * 1000) / 1000,
    equalShare: Math.round((equal / pixels) * 100_000) / 1000,
    largest,
  };
}

// ------------------------------------------------------------------ the app

const room = '.ag-room';

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.locator(`${room}[data-busy]`).waitFor({ timeout: 15_000 });
}

async function idle(page: Page): Promise<void> {
  await page.locator(`${room}[data-busy]`).waitFor({ state: 'detached', timeout: 90_000 });
}

const call = (tool: string, args: object): string =>
  `call complot-browser.${tool} ${JSON.stringify(args)}`;

/** The window's content at a size the screen holds at this scale, the same at every scale. */
async function placeWindow(app: ElectronApplication): Promise<{ width: number; height: number }> {
  return app.evaluate(({ BrowserWindow, screen }, column) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return { width: 0, height: 0 };
    if (win.isMaximized()) win.unmaximize();
    const area = screen.getPrimaryDisplay().workAreaSize;
    const width = Math.min(column ? 1440 : 1200, area.width - 40);
    const height = Math.min(640, area.height - 40);
    win.setContentSize(width, height);
    win.center();
    win.focus();
    return { width, height };
  }, values.column);
}

/** Where the text of the page is in the window, in window pixels (the visible part only). */
async function textRegion(app: ElectronApplication, origin: string): Promise<Region> {
  return app.evaluate(async ({ BrowserWindow }, address) => {
    const win = BrowserWindow.getAllWindows()[0];
    // A page on the window sits in a frame of its own (which can cut its foot): its place in the
    // window is the frame's place plus its own in the frame.
    let view: Electron.WebContentsView | undefined;
    let at = { x: 0, y: 0 };
    for (const child of win?.contentView.children ?? []) {
      const held = 'webContents' in child ? [child] : child.children;
      for (const one of held) {
        if (!('webContents' in one)) continue;
        if ((one as Electron.WebContentsView).webContents.getURL() !== address) continue;
        view = one as Electron.WebContentsView;
        at = child === one ? { x: 0, y: 0 } : child.getBounds();
      }
    }
    if (view === undefined) throw new Error('the page is not in the window');
    const own = view.getBounds();
    const bounds = { ...own, x: at.x + own.x, y: at.y + own.y };
    const box = (await view.webContents.executeJavaScript(
      `(() => { const r = document.querySelector('#text').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
    )) as { x: number; y: number; width: number; height: number };
    const x = Math.max(bounds.x, bounds.x + Math.floor(box.x));
    const y = Math.max(bounds.y, bounds.y + Math.floor(box.y));
    const right = Math.min(bounds.x + bounds.width, bounds.x + Math.ceil(box.x + box.width));
    const bottom = Math.min(bounds.y + bounds.height, bounds.y + Math.ceil(box.y + box.height));
    return { x, y, width: right - x, height: bottom - y };
  }, `${origin}/notes.html`);
}

interface ScaleResult {
  readonly scale: number;
  readonly window: { readonly width: number; readonly height: number };
  readonly region: Region;
  readonly pictureSize: string;
  readonly watched: number;
  readonly taken: number;
  readonly difference: Difference | null;
  readonly moved: boolean;
}

async function measureScale(scale: number, origin: string): Promise<ScaleResult> {
  const work = mkdtempSync(join(ROOT, '.tmp', 'sharp-'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    settings: {
      'workspace.section': 'agents',
      'appearance.theme': 'light',
      ...(values.column ? { 'workspace.computerChat': true } : {}),
    },
    env: { COMPLOT_TEST_SCALE: String(scale) },
  });
  try {
    const size = await placeWindow(app);
    await page.locator('[data-action="new-agent"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.getByLabel('Name').fill('Scout');
    await form.getByLabel('Role').fill('Reads pages');
    await form.getByLabel('Instructions').fill('Be brief.');
    await form.locator('[data-action="create"]').click();
    await page.locator('.ag-head-name').waitFor();
    await idle(page);
    await send(page, call('tabs', { action: 'new', url: `${origin}/notes.html` }));
    await idle(page);
    await page.locator('[data-control="browser"]').click();
    const tabId = (await page.locator('.ag-card').first().getAttribute('data-tab')) ?? '';
    await page.locator('.ag-card').first().click();
    await page.locator('.ag-cs').waitFor();
    // The agent acts on the page without moving it: waits, one after another.
    await page.locator('[data-action="back-to-chat"]').click();
    await send(
      page,
      Array.from({ length: 10 }, () => call('wait', { ms: 1000, tabId })).join('\n'),
    );
    await page.locator('.ag-card').first().click();
    await page.locator('.ag-cs-tab[data-driven]').waitFor({ timeout: 10_000 });
    if (values.column) await page.locator('.ag-cs-chat').waitFor();
    await page.mouse.move(8, 8);
    await page.waitForTimeout(1500);
    const region = await textRegion(app, origin);
    const watched = await windowPicture(app, region, scale);
    const tag = `${Math.round(scale * 100)}`;
    writeFileSync(join(out, `sharp-watched-${tag}.png`), watched.png);
    writeFileSync(join(out, `sharp-watched-${tag}-text.png`), watched.crop);
    await page.locator('.ag-cs-tab[data-driven]').waitFor({ state: 'detached', timeout: 60_000 });
    await page.locator('.ag-cs-pill [data-action="take-over"]').click();
    await page.locator('.ag-cs-pill[data-held]').waitFor();
    await page.mouse.move(8, 8);
    await page.waitForTimeout(1500);
    const after = await textRegion(app, origin);
    const moved = JSON.stringify(after) !== JSON.stringify(region);
    const taken = await windowPicture(app, region, scale);
    writeFileSync(join(out, `sharp-taken-${tag}.png`), taken.png);
    writeFileSync(join(out, `sharp-taken-${tag}-text.png`), taken.crop);
    await page.locator('.ag-cs-pill [data-action="hand-back"]').click();
    return {
      scale,
      window: size,
      region,
      pictureSize: `${watched.size.width}x${watched.size.height} (expected ${watched.expected.width}x${watched.expected.height})`,
      watched: sharpness(watched),
      taken: sharpness(taken),
      difference: compare(watched, taken),
      moved,
    };
  } finally {
    const host = await hostPid(app).catch(() => undefined);
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    await untilGone(host);
    removeDir(work);
  }
}

/** An earlier build: its computer showed the page as a stream of frames, in the side panel. */
async function measureBefore(appDir: string, scale: number, origin: string): Promise<object> {
  const work = mkdtempSync(join(ROOT, '.tmp', 'sharp-before-'));
  const { app, page } = await launchApp({
    dataDir: join(work, 'data'),
    appDir,
    settings: { 'workspace.section': 'agents', 'appearance.theme': 'light' },
    // The earlier build has no test hook for the scale: Chromium's own switch does the same.
    switches: [`--force-device-scale-factor=${scale}`],
  });
  try {
    const size = await placeWindow(app);
    await page.locator('[data-action="new-agent"]').click();
    const form = page.locator('[data-form="create-agent"]');
    await form.getByLabel('Name').fill('Scout');
    await form.getByLabel('Role').fill('Reads pages');
    await form.getByLabel('Instructions').fill('Be brief.');
    await form.locator('[data-action="create"]').click();
    await page.locator('.ag-head-name').waitFor();
    await idle(page);
    await send(page, call('tabs', { action: 'new', url: `${origin}/notes.html` }));
    await idle(page);
    await page.locator('[data-control="computer"]').click();
    await send(page, Array.from({ length: 10 }, () => call('wait', { ms: 1000 })).join('\n'));
    await page.waitForTimeout(3000);
    await page.mouse.move(8, 8);
    const box = await page.locator('.ag-screen-live').boundingBox();
    if (box === null) throw new Error('no stream on screen');
    const region = {
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
    };
    const watched = await windowPicture(app, region, scale);
    const tag = `${Math.round(scale * 100)}`;
    writeFileSync(join(out, `sharp-before-watched-${tag}.png`), watched.png);
    writeFileSync(join(out, `sharp-before-watched-${tag}-stream.png`), watched.crop);
    await idle(page);
    return {
      scale,
      window: size,
      // The page is 1280 CSS pixels wide where the agent works; the stream drew it this wide.
      drawnAt: Math.round(((region.width * scale) / (1280 * scale)) * 1000) / 1000,
      region,
      sharpness: sharpness(watched),
    };
  } finally {
    const host = await hostPid(app).catch(() => undefined);
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
    await untilGone(host);
    removeDir(work);
  }
}

const { origin, server } = await serve();
const results: object[] = [];
try {
  for (const scale of scales) {
    const result = await measureScale(scale, origin);
    results.push(result);
    const d = result.difference;
    say(
      `${Math.round(scale * 100)} %: window ${result.window.width}x${result.window.height}, picture ${result.pictureSize}, text ${result.region.width}x${result.region.height} px · ` +
        (d === null
          ? 'the two pictures differ in size'
          : `mean |difference| ${d.meanAbsolute}/255, ${d.equalShare} % of pixels equal, largest ${d.largest}`) +
        ` · sharpness watched ${result.watched}, taken over ${result.taken}${result.moved ? ' · THE PAGE MOVED' : ''}`,
    );
    if (values.before !== undefined) {
      const before = await measureBefore(resolve(values.before), scale, origin);
      results.push({ before: true, ...before });
      say(`  earlier build at ${Math.round(scale * 100)} %: ${JSON.stringify(before)}`);
    }
  }
} finally {
  server.close();
}
writeFileSync(join(out, 'sharpness.json'), `${JSON.stringify(results, null, 2)}\n`);
