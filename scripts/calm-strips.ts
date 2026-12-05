/**
 * Frame strips of the small loops, from the real, built app: the working
 * indicator and a shimmering label, as a person sees them. The script takes
 * pictures of each one as fast as it can for a few seconds, keeps every
 * picture that differs from the one before it (with the time it was first
 * seen), and lays the distinct pictures out in a row, enlarged, in one image.
 *
 *   node scripts/calm-strips.ts --out <folder> [--tag before|after] [--no-build]
 *
 * Written: <folder>/<tag>-indicator.png and <folder>/<tag>-shimmer.png.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

/** A throwaway folder inside this checkout's .tmp/, for one app's data. */
function tempDataDir(): string {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  return mkdtempSync(join(ROOT, '.tmp', 'calm-data-'));
}

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    'no-build': { type: 'boolean', default: false },
    out: { type: 'string' },
    tag: { type: 'string', default: 'after' },
    seconds: { type: 'string', default: '2' },
  },
});
if (values.out === undefined) throw new Error('--out <folder> is required');
const OUT = resolve(values.out);
const SECONDS = Math.max(1, Number(values.seconds) || 2);
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();

interface Frame {
  readonly ms: number;
  readonly png: Buffer;
}

/** The distinct pictures of a region over a while, each with when it was first seen. */
async function capture(page: Page, selector: string, pad: number): Promise<Frame[]> {
  const box = await page.locator(selector).first().boundingBox();
  if (box === null) throw new Error(`nothing at ${selector}`);
  const clip = {
    x: Math.floor(box.x - pad),
    y: Math.floor(box.y - pad),
    width: Math.ceil(box.width + pad * 2),
    height: Math.ceil(box.height + pad * 2),
  };
  const frames: Frame[] = [];
  const start = performance.now();
  while (performance.now() - start < SECONDS * 1000) {
    const png = await page.screenshot({ clip, animations: 'allow' });
    const ms = Math.round(performance.now() - start);
    if (!frames.at(-1)?.png.equals(png)) frames.push({ ms, png });
  }
  return frames;
}

/** Lays the frames out in a row, enlarged without smoothing, and pictures the row. */
async function strip(page: Page, frames: readonly Frame[], scale: number, file: string) {
  await page.evaluate(
    ({ shots, zoom }) => {
      const sheet = document.createElement('div');
      sheet.id = 'calm-strip';
      Object.assign(sheet.style, {
        position: 'fixed',
        left: '0',
        top: '0',
        zIndex: '2147483647',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '12px',
        padding: '16px',
        maxWidth: '1400px',
        background: 'var(--bg-window, #111)',
        color: 'var(--text, #eee)',
        font: '11px monospace',
      });
      for (const shot of shots) {
        const cell = document.createElement('div');
        Object.assign(cell.style, { display: 'flex', flexDirection: 'column', gap: '4px' });
        const image = document.createElement('img');
        image.src = `data:image/png;base64,${shot.data}`;
        image.onload = () => {
          image.style.width = `${image.naturalWidth * zoom}px`;
          image.style.height = `${image.naturalHeight * zoom}px`;
        };
        Object.assign(image.style, { imageRendering: 'pixelated' });
        const label = document.createElement('span');
        label.textContent = `${shot.ms} ms`;
        cell.append(image, label);
        sheet.append(cell);
      }
      document.body.append(sheet);
    },
    {
      shots: frames.map((frame) => ({ ms: frame.ms, data: frame.png.toString('base64') })),
      zoom: scale,
    },
  );
  await page.waitForTimeout(500);
  const shot = await page.locator('#calm-strip').screenshot();
  writeFileSync(file, shot);
  await page.evaluate(() => document.getElementById('calm-strip')?.remove());
}

const dataDir = tempDataDir();
const { app, page } = await launchApp({ dataDir, settings: { 'appearance.theme': 'dark' } });
try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1440, 900);
    win?.center();
    win?.focus();
  });
  await page.evaluate("window.location.hash = '#/dev/motif'");
  await page.waitForSelector('.motif-dev');
  await page.click('[data-tab="bench"]');
  await page.mouse.move(2, 2);

  await page.click('[data-bench="indicator"]');
  await page.mouse.move(2, 2);
  await page.waitForTimeout(1000);
  const dots = await capture(page, '[data-bench-stage] .motif-ind', 3);
  await strip(page, dots, 6, join(OUT, `${values.tag}-indicator.png`));
  process.stdout.write(
    `indicator: ${dots.length} distinct pictures in ${SECONDS} s, at ${dots.map((f) => f.ms).join(', ')} ms\n`,
  );

  await page.click('[data-bench="shimmer"]');
  await page.mouse.move(2, 2);
  await page.waitForTimeout(1000);
  const label = await capture(page, '[data-bench-stage] .motif-shimmer', 2);
  await strip(page, label, 2, join(OUT, `${values.tag}-shimmer.png`));
  process.stdout.write(
    `shimmer: ${label.length} distinct pictures in ${SECONDS} s, at ${label.map((f) => f.ms).join(', ')} ms\n`,
  );
} finally {
  await app.close().catch(() => undefined);
  removeDir(dataDir);
}
